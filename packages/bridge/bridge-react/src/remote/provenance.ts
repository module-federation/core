import {
  helpers,
  registerGlobalPlugins,
  type ModuleFederation,
  type ModuleFederationRuntimePlugin,
} from '@module-federation/enhanced/runtime';

export type BridgeRemoteMatch = Awaited<
  ReturnType<ModuleFederation['remoteHandler']['getRemoteModuleAndOptions']>
>['remoteMatchInfo'];

/** The resolved source of an object returned by a completed remote factory. */
export interface BridgeLoadedRemoteInfo {
  remoteMatchInfo?: BridgeRemoteMatch;
  id: string;
  /** A runtime recovery result has no normal expose protocol or data assets. */
  recovered: boolean;
  /** False when the value is an individual export rather than its namespace. */
  isModule: boolean;
}

interface StoredRemoteRecord {
  info: BridgeLoadedRemoteInfo;
  remoteName?: string;
  epoch?: number;
}

interface InstanceProvenance {
  records: WeakMap<object, Map<string, StoredRemoteRecord>>;
  epochs: Map<string, number>;
  disposed: boolean;
  legacy: boolean;
}

const BRIDGE_PROVENANCE_PLUGIN_NAME = 'bridge-provenance';
// ESM and CJS entries (or multiple peer-resolved copies of bridge-react) can
// coexist in one compilation. Share the WeakMap across all module instances so
// provenance recorded by service-runtime-plugin is visible to ReactRemote.
const PROVENANCE_STORE_KEY = Symbol.for(
  'module-federation/bridge-provenance-store',
);

function getProvenanceStore(): WeakMap<ModuleFederation, InstanceProvenance> {
  const globalStore = globalThis as Record<PropertyKey, unknown>;
  let store = globalStore[PROVENANCE_STORE_KEY] as
    | WeakMap<ModuleFederation, InstanceProvenance>
    | undefined;
  if (!store) {
    store = new WeakMap<ModuleFederation, InstanceProvenance>();
    globalStore[PROVENANCE_STORE_KEY] = store;
  }
  return store;
}

function getOrCreateProvenance(instance: ModuleFederation): InstanceProvenance {
  const provenanceStore = getProvenanceStore();
  let state = provenanceStore.get(instance);
  if (!state) {
    state = {
      records: new WeakMap(),
      epochs: new Map(),
      disposed: false,
      legacy: false,
    };
    provenanceStore.set(instance, state);
  }
  return state;
}

function isLiveRecord(
  state: InstanceProvenance,
  entry: StoredRemoteRecord,
): boolean {
  if (state.disposed) return false;
  if (entry.remoteName === undefined) return true;
  return (state.epochs.get(entry.remoteName) ?? 0) === entry.epoch;
}

function pruneStaleEntries(
  state: InstanceProvenance,
  matches: Map<string, StoredRemoteRecord>,
): void {
  for (const [key, entry] of matches) {
    if (!isLiveRecord(state, entry)) {
      matches.delete(key);
    }
  }
}

function rememberLoadedRemote(
  state: InstanceProvenance,
  value: unknown,
  match?: BridgeRemoteMatch,
  recoveredId?: string,
  expectedEpoch?: number,
): void {
  if (
    state.disposed ||
    !value ||
    (typeof value !== 'object' && typeof value !== 'function')
  ) {
    return;
  }
  const remoteName = match?.remote.name;
  const currentEpoch =
    remoteName !== undefined ? (state.epochs.get(remoteName) ?? 0) : undefined;
  if (expectedEpoch !== undefined && currentEpoch !== expectedEpoch) {
    return;
  }

  const snapshot = match?.remoteSnapshot;
  const metadata =
    match &&
    snapshot &&
    'modules' in snapshot &&
    Array.isArray(snapshot.modules)
      ? snapshot.modules.find(
          (item) =>
            item.modulePath === match.expose ||
            item.moduleName === match.expose.replace(/^\.\//, ''),
        )
      : undefined;

  // Alias requests for the same source coalesce. Reusing one value across
  // active exposes or deployments must not silently choose the last load.
  const key = JSON.stringify(
    match
      ? [
          match.remote.name,
          match.expose,
          match.remoteInfo.entry,
          match.remoteInfo.version,
          match.remoteInfo.buildVersion,
          snapshot?.version,
          snapshot?.buildVersion,
          snapshot && 'remoteEntry' in snapshot
            ? snapshot.remoteEntry
            : undefined,
          snapshot && 'ssrRemoteEntry' in snapshot
            ? snapshot.ssrRemoteEntry
            : undefined,
          snapshot && 'publicPath' in snapshot
            ? snapshot.publicPath
            : undefined,
          metadata?.render,
          metadata?.servicePath,
          snapshot && 'serviceBaseUrl' in snapshot
            ? snapshot.serviceBaseUrl
            : undefined,
        ]
      : ['recovered', recoveredId],
  );

  const remember = (item: unknown, isModule: boolean) => {
    if (!item || (typeof item !== 'object' && typeof item !== 'function'))
      return;
    let matches = state.records.get(item);
    if (!matches) {
      matches = new Map();
      state.records.set(item, matches);
    } else {
      pruneStaleEntries(state, matches);
    }
    const previous = matches.get(key);
    if (!previous || isModule) {
      matches.set(key, {
        info: {
          remoteMatchInfo: match,
          id: match?.id || recoveredId!,
          recovered: !match,
          isModule,
        },
        remoteName,
        epoch: currentEpoch,
      });
    }
  };

  remember(value, true);
  let descriptors: ReturnType<typeof Object.getOwnPropertyDescriptors>;
  try {
    descriptors = Object.getOwnPropertyDescriptors(value);
  } catch {
    // Provenance collection must not turn a successfully loaded Proxy into
    // a runtime failure. Its namespace is still associated with this load.
    return;
  }
  // Inspect data exports without evaluating arbitrary namespace getters.
  // The default getter is the standard ESM interop boundary and is needed
  // for preloaded default imports. A throwing getter must not break loading.
  for (const [name, descriptor] of Object.entries(descriptors)) {
    if ('value' in descriptor) remember(descriptor.value, false);
    else if (name === 'default' && descriptor.get) {
      try {
        remember(descriptor.get.call(value), false);
      } catch {
        /* Leave the getter's error to its actual consumer. */
      }
    }
  }
}

function observeModuleFactory(
  state: InstanceProvenance,
  factory: (...args: any[]) => unknown,
  match?: BridgeRemoteMatch,
  recoveredId?: string,
) {
  const remoteName = match?.remote.name;
  const capturedEpoch =
    remoteName !== undefined ? (state.epochs.get(remoteName) ?? 0) : undefined;
  const remember = (result: unknown) => {
    rememberLoadedRemote(state, result, match, recoveredId, capturedEpoch);
    return result;
  };
  return function (this: unknown, ...args: unknown[]) {
    const value = factory.apply(this, args);
    // The native Promise method checks internal slots across realms. Do not
    // read value.then: a synchronous namespace can export that business name.
    if (value && (typeof value === 'object' || typeof value === 'function')) {
      try {
        return Promise.prototype.then.call(value, remember);
      } catch {
        // Ordinary values (including custom thenables) stay synchronous.
      }
    }
    return remember(value);
  };
}

export function bridgeProvenancePlugin(): ModuleFederationRuntimePlugin {
  return {
    name: BRIDGE_PROVENANCE_PLUGIN_NAME,
    apply(instance) {
      const state = getOrCreateProvenance(instance);
      state.disposed = false;
      if (
        typeof instance.remoteHandler?.hooks?.lifecycle?.afterLoadRemote?.on !==
        'function'
      ) {
        state.legacy = true;
        return {};
      }
      return {
        afterLoadRemote(args) {
          const payload = args as typeof args & {
            result?: unknown;
            remoteMatchInfo?: BridgeRemoteMatch;
          };
          if (payload.error && !payload.recovered) return;
          if (!('result' in payload)) {
            state.legacy = true;
            return;
          }
          const match = payload.recovered ? undefined : payload.remoteMatchInfo;
          const recoveredId = payload.recovered ? payload.id : undefined;
          if (
            payload.options?.loadFactory === false &&
            typeof payload.result === 'function'
          ) {
            return observeModuleFactory(
              state,
              payload.result as (...fnArgs: any[]) => unknown,
              match,
              recoveredId,
            );
          }
          rememberLoadedRemote(state, payload.result, match, recoveredId);
        },
        removeRemote({ remote }) {
          state.epochs.set(
            remote.name,
            (state.epochs.get(remote.name) ?? 0) + 1,
          );
        },
        dispose() {
          state.disposed = true;
          state.records = new WeakMap();
          state.epochs.clear();
        },
      };
    },
  };
}

export function installBridgeProvenance(
  instance: ModuleFederation | null | undefined,
): void {
  if (!instance) return;
  if (
    typeof instance.registerPlugins !== 'function' ||
    typeof instance.remoteHandler?.hooks?.lifecycle?.afterLoadRemote?.on !==
      'function'
  ) {
    return;
  }
  if (instance.hooks?.registerPlugins?.[BRIDGE_PROVENANCE_PLUGIN_NAME]) {
    return;
  }
  instance.registerPlugins([bridgeProvenancePlugin()]);
}

export function ensureGlobalBridgeProvenance(): void {
  const existing = helpers?.global?.getGlobalHostPlugins?.();
  if (existing?.some((item) => item.name === BRIDGE_PROVENANCE_PLUGIN_NAME)) {
    return;
  }
  registerGlobalPlugins?.([bridgeProvenancePlugin()]);
}

export function hasBridgeProvenance(
  instance: ModuleFederation | null | undefined,
): boolean {
  if (!instance) return false;
  const mockGetter = (
    instance.remoteHandler as {
      getLoadedRemoteInfo?: (
        value: unknown,
      ) => BridgeLoadedRemoteInfo | undefined;
    }
  )?.getLoadedRemoteInfo;
  if (typeof mockGetter === 'function') return true;
  const state = getProvenanceStore().get(instance);
  return Boolean(state && !state.legacy);
}

export function getBridgeLoadedRemoteInfo(
  instance: ModuleFederation | null | undefined,
  value: unknown,
): BridgeLoadedRemoteInfo | undefined {
  if (
    !instance ||
    !value ||
    (typeof value !== 'object' && typeof value !== 'function')
  ) {
    return undefined;
  }
  const mockGetter = (
    instance.remoteHandler as {
      getLoadedRemoteInfo?: (
        value: unknown,
      ) => BridgeLoadedRemoteInfo | undefined;
    }
  )?.getLoadedRemoteInfo;
  if (typeof mockGetter === 'function') {
    const mocked = mockGetter.call(instance.remoteHandler, value);
    if (mocked) return mocked;
  }
  const state = getProvenanceStore().get(instance);
  if (!state || state.disposed) return undefined;
  const matches = state.records.get(value);
  if (!matches?.size) return undefined;
  pruneStaleEntries(state, matches);
  if (!matches.size) return undefined;
  if (matches.size !== 1) {
    throw new Error(
      'The preloaded remote value has multiple expose or version identities. Return an unambiguous MF module namespace instead.',
    );
  }
  return matches.values().next().value?.info;
}
