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
import { assert, error } from './logger';
import { platformIdentity } from './composition';
import {
  RUNTIME_001,
  RUNTIME_008,
  runtimeDescMap,
} from '@module-federation/error-codes';

const remoteEntryLoadingOrigins = new WeakMap<
  Promise<RemoteEntryExports | void>,
  ModuleFederation
>();

const ENTRY_CACHE_STATE = Symbol.for('module-federation.entry-cache/1');
type EntryPromise = Promise<RemoteEntryExports | void>;
type EntryCacheState = {
  owners: WeakMap<EntryPromise, string | Platform>;
  platforms: WeakMap<Platform, number>;
  nextPlatform: number;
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
  return cache[ENTRY_CACHE_STATE]!;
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
): string {
  const { entry, name } = remoteInfo;
  const key = composeKeyWithSeparator(name, entry);
  if (!platform) return key;

  const state = entryCacheState();
  const identity = platformIdentity(platform);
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

export async function getRemoteEntry(params: {
  origin: ModuleFederation;
  remoteInfo: RemoteInfo;
  remoteEntryExports?: RemoteEntryExports | undefined;
  getEntryUrl?: (url: string) => string;
  _inErrorHandling?: boolean; // Add flag to prevent recursion
  resourceContext?: ResourceLoadContext;
}): Promise<RemoteEntryExports | false | void> {
  const {
    origin,
    remoteEntryExports,
    remoteInfo,
    getEntryUrl,
    resourceContext,
    _inErrorHandling = false,
  } = params;
  if (!origin.platform) {
    throw new Error('Remote entry loading requires an instance platform.');
  }
  const uniqueKey = getRemoteEntryUniqueKey(remoteInfo, origin.platform);

  if (remoteEntryExports) {
    await origin.loaderHook.lifecycle.afterLoadEntry.emit({
      origin,
      remoteInfo,
      remoteEntryExports,
      resourceContext,
      cached: true,
    });
    return remoteEntryExports;
  }

  if (!globalLoading[uniqueKey]) {
    const loadEntryHook = origin.remoteHandler.hooks.lifecycle.loadEntry;
    const loaderHook = origin.loaderHook;
    const loading = loadEntryHook
      .emit({
        origin,
        loaderHook,
        remoteInfo,
        remoteEntryExports,
        resourceContext,
      })
      .then((res) => {
        if (res) {
          return res;
        }
        return origin.platform.loadEntry({
          remoteInfo,
          remoteEntryExports,
          loaderHook,
          getEntryUrl,
          resourceContext,
        });
      })
      .then(async (res) => {
        await origin.loaderHook.lifecycle.afterLoadEntry.emit({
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
            return getRemoteEntry({ ...params, _inErrorHandling: true });
          };

          const recoveredRemoteEntryExports =
            await origin.loaderHook.lifecycle.loadEntryError.emit({
              getRemoteEntry: wrappedGetRemoteEntry,
              origin,
              remoteInfo,
              remoteEntryExports,
              globalLoading,
              uniqueKey,
            });

          if (recoveredRemoteEntryExports) {
            await origin.loaderHook.lifecycle.afterLoadEntry.emit({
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

        await origin.loaderHook.lifecycle.afterLoadEntry.emit({
          origin,
          remoteInfo,
          resourceContext,
          error: loadError,
        });
        throw loadError;
      });

    globalLoading[uniqueKey] = loading;
    entryCacheState().owners.set(loading, platformIdentity(origin.platform));
    // Clear rejected entries so a later call can retry. Keep the original
    // promise identity in the cache (do not replace with a cleanup thenable).
    // Identity check: an older rejection must not delete a newer in-flight request.
    loading.then(undefined, () => {
      if (globalLoading[uniqueKey] === loading) {
        delete globalLoading[uniqueKey];
      }
    });
    remoteEntryLoadingOrigins.set(loading, origin);
  }

  const remoteEntryLoading = globalLoading[uniqueKey];
  if (remoteEntryLoadingOrigins.get(remoteEntryLoading) !== origin) {
    try {
      const result = await remoteEntryLoading;
      await origin.loaderHook.lifecycle.afterLoadEntry.emit({
        origin,
        remoteInfo,
        remoteEntryExports: result,
        resourceContext,
      });
      return result;
    } catch (loadError) {
      await origin.loaderHook.lifecycle.afterLoadEntry.emit({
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
