import { composeKeyWithSeparator } from '@module-federation/sdk/core';
import { DEFAULT_REMOTE_TYPE, DEFAULT_SCOPE } from '../constant';
import type { ModuleFederation } from '../index';
import { globalLoading, getRemoteEntryExports } from '../global';
import {
  Remote,
  RemoteEntryExports,
  RemoteInfo,
  ResourceLoadContext,
  Platform,
} from '../type';
import { error } from './logger';
import { platformIdentity } from './composition';
import {
  RUNTIME_001,
  RUNTIME_008,
  runtimeDescMap,
} from '@module-federation/error-codes';

const ENTRY_CACHE_STATE = Symbol.for('module-federation.entry-cache/1');
type EntryPromise = Promise<RemoteEntryExports | void>;
type EvaluatorIdentity = string | object;
type HookEvaluator = {
  platform: string | Platform;
  hooks: unknown[][];
};
type EntryCacheState = {
  owners: WeakMap<EntryPromise, EvaluatorIdentity>;
  platforms: WeakMap<object, number>;
  nextPlatform: number;
  evaluators: WeakMap<ModuleFederation, HookEvaluator>;
  loads: WeakMap<EntryPromise, { origin: ModuleFederation; remoteKey: string }>;
};

function entryCacheState(): EntryCacheState {
  const cache = globalLoading as typeof globalLoading & {
    [ENTRY_CACHE_STATE]?: EntryCacheState;
  };
  if (!cache[ENTRY_CACHE_STATE]) {
    Object.defineProperty(cache, ENTRY_CACHE_STATE, {
      value: {
        owners: new WeakMap(),
        platforms: new WeakMap(),
        nextPlatform: 0,
      },
    });
  }
  const state = cache[ENTRY_CACHE_STATE]!;
  // Other installed copies may have created the original platform-only state.
  state.evaluators ||= new WeakMap();
  state.loads ||= new WeakMap();
  return state;
}

function evaluatorIdentity(
  platform: Platform,
  origin?: ModuleFederation,
): EvaluatorIdentity {
  const identity = platformIdentity(platform);
  if (!origin) return identity;
  const hooks = [
    origin.remoteHandler?.hooks.lifecycle.loadEntry,
    origin.loaderHook.lifecycle.createScript,
    origin.loaderHook.lifecycle.fetch,
    origin.loaderHook.lifecycle.loadEntryError,
  ].map((hook) => Array.from<unknown>(hook?.listeners || []));
  if (hooks.every((listeners) => !listeners.length)) return identity;

  const evaluators = entryCacheState().evaluators;
  const previous = evaluators.get(origin);
  if (
    previous?.platform === identity &&
    hooks.every(
      (listeners, index) =>
        listeners.length === previous.hooks[index].length &&
        listeners.every((listener, i) => listener === previous.hooks[index][i]),
    )
  ) {
    return previous;
  }
  // Hooks receive the host, so even the same callback can evaluate differently
  // for two hosts. Only an unchanged pipeline on this host may reuse its result.
  const evaluator = { platform: identity, hooks };
  evaluators.set(origin, evaluator);
  return evaluator;
}

function snapshotHook<T extends { listeners: Set<unknown> }>(hook: T): T {
  return hook?.listeners
    ? Object.assign(Object.create(hook), { listeners: new Set(hook.listeners) })
    : hook;
}

function snapshotLoaderHook(loaderHook: ModuleFederation['loaderHook']) {
  return Object.assign(Object.create(loaderHook), {
    lifecycle: {
      ...loaderHook.lifecycle,
      createScript: snapshotHook(loaderHook.lifecycle.createScript),
      fetch: snapshotHook(loaderHook.lifecycle.fetch),
      loadEntryError: snapshotHook(loaderHook.lifecycle.loadEntryError),
    },
  }) as ModuleFederation['loaderHook'];
}

export function isEsmRemoteType(type: RemoteInfo['type']): boolean {
  return type === 'esm' || type === 'module';
}

export function handleRemoteEntryLoaded(
  name: string,
  globalName: string,
  entry: string,
): RemoteEntryExports {
  const { remoteEntryKey, entryExports } = getRemoteEntryExports(
    name,
    globalName,
  );

  if (!entryExports) {
    error(RUNTIME_001, runtimeDescMap, {
      remoteName: name,
      remoteEntryUrl: entry,
      remoteEntryKey,
    });
  }

  return entryExports;
}

export function getRemoteEntryUniqueKey(
  remoteInfo: RemoteInfo,
  platform?: Platform,
  origin?: ModuleFederation,
): string {
  return entryKey(remoteInfo, platform && evaluatorIdentity(platform, origin));
}

function entryKey(
  remoteInfo: RemoteInfo,
  identity?: EvaluatorIdentity,
): string {
  const { entry, name } = remoteInfo;
  const key = composeKeyWithSeparator(name, entry);
  if (identity === undefined) return key;

  const state = entryCacheState();
  let namespace: string;
  if (typeof identity === 'string') {
    namespace = `key:${identity}`;
  } else {
    let id = state.platforms.get(identity);
    if (id === undefined) {
      id = state.nextPlatform++;
      state.platforms.set(identity, id);
    }
    namespace = `platform:${id}`;
  }
  const scopedKey = `__FEDERATION_EVALUATOR__${JSON.stringify([namespace, key])}`;
  if (globalLoading[scopedKey]) return scopedKey;

  const loading = globalLoading[key];
  // Keep the established key for the first evaluator. A differently evaluated
  // entry, including an older unlabelled cache entry, is never silently reused.
  return !loading || state.owners.get(loading) === identity ? key : scopedKey;
}

export function removeRemoteEntry(
  origin: ModuleFederation,
  remoteInfo: RemoteInfo,
): void {
  const selectedKey = getRemoteEntryUniqueKey(
    remoteInfo,
    origin.platform,
    origin,
  );
  const remoteKey = entryKey(remoteInfo);
  const loads = entryCacheState().loads;
  for (const [key, promise] of Object.entries(globalLoading)) {
    const load = promise && loads.get(promise);
    // Include older pipelines owned by this host after dynamic plugin changes.
    // Promise metadata prevents removing another evaluator that reused a key.
    if (
      key === selectedKey ||
      (load?.origin === origin && load.remoteKey === remoteKey)
    ) {
      delete globalLoading[key];
    }
  }
}

export async function getRemoteEntry(params: {
  origin: ModuleFederation;
  remoteInfo: RemoteInfo;
  remoteEntryExports?: RemoteEntryExports | undefined;
  fallbackPlatform?: Platform;
  getEntryUrl?: (url: string) => string;
  _inErrorHandling?: boolean; // Add flag to prevent recursion
  resourceContext?: ResourceLoadContext;
}): Promise<RemoteEntryExports | false | void> {
  const {
    origin,
    remoteEntryExports,
    remoteInfo,
    fallbackPlatform,
    getEntryUrl,
    resourceContext,
    _inErrorHandling = false,
  } = params;
  const platform = origin.platform ?? fallbackPlatform;
  if (!platform) {
    throw new Error('Remote entry loading requires an instance platform.');
  }
  const identity = evaluatorIdentity(platform, origin);
  const uniqueKey = entryKey(remoteInfo, identity);

  if (remoteEntryExports) {
    await origin.loaderHook.lifecycle.afterLoadEntry?.emit({
      origin,
      remoteInfo,
      remoteEntryExports,
      resourceContext,
      cached: true,
    });
    return remoteEntryExports;
  }

  if (!globalLoading[uniqueKey]) {
    const loadEntryHook = origin.remoteHandler?.hooks.lifecycle.loadEntry;
    // Keep the selected evaluation pipeline stable while the entry is in
    // flight. Later registrations affect future loads; observers remain live.
    const loaderHook = snapshotLoaderHook(origin.loaderHook);
    const loading = (
      loadEntryHook?.emit({
        origin,
        loaderHook,
        remoteInfo,
        remoteEntryExports,
        resourceContext,
      }) || Promise.resolve()
    )
      .then((res) => {
        if (res) {
          return res;
        }
        return platform.loadEntry({
          remoteInfo,
          remoteEntryExports,
          loaderHook,
          getEntryUrl,
          resourceContext,
        });
      })
      .then(async (res) => {
        await origin.loaderHook.lifecycle.afterLoadEntry?.emit({
          origin,
          remoteInfo,
          remoteEntryExports: res,
          resourceContext,
        });
        return res;
      })
      .catch(async (loadError) => {
        const isScriptExecutionError =
          loadError instanceof Error &&
          loadError.message.includes('ScriptExecutionError');
        const isScriptLoadError =
          loadError instanceof Error &&
          loadError.message.includes(RUNTIME_008) &&
          !isScriptExecutionError;

        if (isScriptLoadError && !_inErrorHandling) {
          const wrappedGetRemoteEntry = (
            params: Parameters<typeof getRemoteEntry>[0],
          ) => {
            return getRemoteEntry({
              ...params,
              fallbackPlatform,
              _inErrorHandling: true,
            });
          };

          const recoveredRemoteEntryExports =
            await loaderHook.lifecycle.loadEntryError?.emit({
              getRemoteEntry: wrappedGetRemoteEntry,
              origin,
              remoteInfo,
              remoteEntryExports,
              globalLoading,
              uniqueKey,
            });

          if (recoveredRemoteEntryExports) {
            await origin.loaderHook.lifecycle.afterLoadEntry?.emit({
              origin,
              remoteInfo,
              remoteEntryExports: recoveredRemoteEntryExports,
              resourceContext,
              error: loadError,
              recovered: true,
            });
            return recoveredRemoteEntryExports;
          }
        }

        await origin.loaderHook.lifecycle.afterLoadEntry?.emit({
          origin,
          remoteInfo,
          resourceContext,
          error: loadError,
        });
        throw loadError;
      });

    globalLoading[uniqueKey] = loading;
    const state = entryCacheState();
    state.owners.set(loading, identity);
    state.loads.set(loading, { origin, remoteKey: entryKey(remoteInfo) });
    // Clear rejected entries so a later call can retry. Keep the original
    // promise identity in the cache (do not replace with a cleanup thenable).
    // Identity check: an older rejection must not delete a newer in-flight request.
    loading.then(undefined, () => {
      if (globalLoading[uniqueKey] === loading) {
        delete globalLoading[uniqueKey];
      }
    });
  }

  const remoteEntryLoading = globalLoading[uniqueKey];
  if (entryCacheState().loads.get(remoteEntryLoading)?.origin !== origin) {
    try {
      const result = await remoteEntryLoading;
      await origin.loaderHook.lifecycle.afterLoadEntry?.emit({
        origin,
        remoteInfo,
        remoteEntryExports: result,
        resourceContext,
      });
      return result;
    } catch (loadError) {
      await origin.loaderHook.lifecycle.afterLoadEntry?.emit({
        origin,
        remoteInfo,
        resourceContext,
        error: loadError,
      });
      throw loadError;
    }
  }

  return remoteEntryLoading;
}

export function getRemoteInfo(remote: Remote): RemoteInfo {
  return {
    ...remote,
    entry: 'entry' in remote ? remote.entry : '',
    type: remote.type || DEFAULT_REMOTE_TYPE,
    entryGlobalName: remote.entryGlobalName || remote.name,
    shareScope: remote.shareScope || DEFAULT_SCOPE,
  };
}
