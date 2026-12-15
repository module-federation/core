import { composeKeyWithSeparator } from '@module-federation/sdk/core';
import { DEFAULT_REMOTE_TYPE, DEFAULT_SCOPE } from '../constant';
import type { ModuleFederation } from '../index';
import {
  ENTRY_CACHE_STATE,
  globalLoading,
  getRemoteEntryExports,
} from '../global';
import {
  Remote,
  RemoteEntryExports,
  RemoteInfo,
  ResourceLoadContext,
  Platform,
} from '../type';
import { error } from './logger';
import { isRemoteInfoWithEntry } from './tool';
import { platformIdentity } from './composition';
import {
  RUNTIME_001,
  RUNTIME_008,
  runtimeDescMap,
} from '@module-federation/error-codes';

export function needsSnapshot(remote: Remote): boolean {
  return (
    !isRemoteInfoWithEntry(remote) ||
    !remote.entry ||
    /^[^?#]*\.json(?:$|[?#])/i.test(remote.entry)
  );
}

export function missingSnapshot(remote: Remote): never {
  throw new Error(
    `Remote "${remote.name}" requires the snapshot capability. Use a script entry or a resolver.`,
  );
}

type EntryPromise = Promise<RemoteEntryExports | void>;
type EntryLoadResult = Parameters<
  ModuleFederation['loaderHook']['lifecycle']['afterLoadEntry']['emit']
>[0];
type EvaluatorIdentity = string | object;
type HookEvaluator = {
  platform: string | Platform;
  hooks: unknown[][];
};
export type EntryCacheState = {
  privateCaches: WeakMap<object, typeof globalLoading>;
  claimedEntries: WeakSet<RemoteEntryExports>;
  publishing: Map<string, EntryPromise>;
  evaluators: WeakMap<ModuleFederation, HookEvaluator>;
  loads: WeakMap<
    EntryPromise,
    { identity: EvaluatorIdentity; owner: WeakSet<ModuleFederation> }
  >;
};

function entryCacheState(): EntryCacheState {
  return (globalLoading[ENTRY_CACHE_STATE] ??= {
    privateCaches: new WeakMap(),
    claimedEntries: new WeakSet(),
    publishing: new Map(),
    evaluators: new WeakMap(),
    loads: new WeakMap(),
  });
}

function evaluatorIdentity(
  platform: Platform,
  origin: ModuleFederation,
): EvaluatorIdentity {
  const identity = platformIdentity(platform);
  const { lifecycle } = origin.loaderHook;
  const hooks = [
    origin.remoteHandler?.hooks.lifecycle.loadEntry,
    lifecycle.createScript,
    lifecycle.fetch,
    lifecycle.loadEntryError,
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

export async function loadGlobalEntry(
  { name, entryGlobalName, entry }: RemoteInfo,
  load: () => Promise<void>,
): Promise<RemoteEntryExports> {
  const { claimedEntries, publishing } = entryCacheState();
  const read = () => getRemoteEntryExports(name, entryGlobalName);
  const { remoteEntryKey } = read();
  for (;;) {
    const pending = publishing.get(remoteEntryKey);
    if (!pending) break;
    await pending.catch(() => undefined);
  }
  const previous = read().entryExports;
  if (previous && !claimedEntries.has(previous)) return previous;

  const loading = load().then(() => {
    const result = read().entryExports;
    if (!result || result === previous) {
      error(RUNTIME_001, runtimeDescMap, {
        remoteName: name,
        remoteEntryUrl: entry,
        remoteEntryKey,
      });
    }
    claimedEntries.add(result);
    return result;
  });
  publishing.set(remoteEntryKey, loading);
  try {
    return await loading;
  } finally {
    publishing.delete(remoteEntryKey);
  }
}

export function getRemoteEntryUniqueKey(remoteInfo: RemoteInfo): string {
  return composeKeyWithSeparator(remoteInfo.name, remoteInfo.entry);
}

function entrySlot(remoteInfo: RemoteInfo, identity: EvaluatorIdentity) {
  const state = entryCacheState();
  const key = getRemoteEntryUniqueKey(remoteInfo);
  if (typeof identity !== 'string') {
    let cache = state.privateCaches.get(identity);
    if (!cache) {
      cache = Object.create(null) as typeof globalLoading;
      state.privateCaches.set(identity, cache);
    }
    return { cache, key };
  }

  const scopedKey = `__FEDERATION_EVALUATOR__${JSON.stringify([identity, key])}`;
  const loading = globalLoading[key];
  const scoped =
    globalLoading[scopedKey] ||
    (loading && state.loads.get(loading)?.identity !== identity);
  return { cache: globalLoading, key: scoped ? scopedKey : key };
}

export function removeRemoteEntry(
  origin: ModuleFederation,
  remoteInfo: RemoteInfo,
): void {
  const state = entryCacheState();
  const hooks = state.evaluators.get(origin);
  if (hooks) {
    const entries = state.privateCaches.get(hooks);
    if (entries) delete entries[getRemoteEntryUniqueKey(remoteInfo)];
  }
  const platform = platformIdentity(origin.platform);
  const { cache, key } = entrySlot(remoteInfo, platform);
  const loading = cache[key];
  if (
    loading &&
    (state.loads.get(loading)?.owner.has(origin) ||
      evaluatorIdentity(origin.platform, origin) === platform)
  ) {
    delete cache[key];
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
  const { cache, key: uniqueKey } = entrySlot(remoteInfo, identity);
  // Completion observers remain live even when the evaluation hooks are frozen.
  const notify = (
    details: Omit<EntryLoadResult, 'origin' | 'remoteInfo' | 'resourceContext'>,
  ) =>
    origin.loaderHook.lifecycle.afterLoadEntry?.emit({
      origin,
      remoteInfo,
      resourceContext,
      ...details,
    });

  if (remoteEntryExports) {
    await notify({
      remoteEntryExports,
      cached: true,
    });
    return remoteEntryExports;
  }

  if (!cache[uniqueKey]) {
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
        if (
          origin.capabilities?.remote &&
          !origin.capabilities.snapshot &&
          needsSnapshot(remoteInfo)
        )
          missingSnapshot(remoteInfo);
        return platform.loadEntry({
          remoteInfo,
          remoteEntryExports,
          loaderHook,
          getEntryUrl,
          resourceContext,
        });
      })
      .then(async (res) => {
        await notify({ remoteEntryExports: res });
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
              globalLoading: cache,
              uniqueKey,
            });

          if (recoveredRemoteEntryExports) {
            await notify({
              remoteEntryExports: recoveredRemoteEntryExports,
              error: loadError,
              recovered: true,
            });
            return recoveredRemoteEntryExports;
          }
        }

        await notify({ error: loadError });
        throw loadError;
      });

    cache[uniqueKey] = loading;
    entryCacheState().loads.set(loading, {
      identity,
      owner: new WeakSet([origin]),
    });
    // Clear rejected entries so a later call can retry. Keep the original
    // promise identity in the cache (do not replace with a cleanup thenable).
    // Identity check: an older rejection must not delete a newer in-flight request.
    loading.then(undefined, () => {
      if (cache[uniqueKey] === loading) {
        delete cache[uniqueKey];
      }
    });
  }

  const remoteEntryLoading = cache[uniqueKey];
  if (!entryCacheState().loads.get(remoteEntryLoading)?.owner.has(origin)) {
    try {
      const result = await remoteEntryLoading;
      await notify({ remoteEntryExports: result });
      return result;
    } catch (loadError) {
      await notify({ error: loadError });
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
