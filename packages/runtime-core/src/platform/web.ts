import { WEB_ENTRY_CACHE_KEY } from '../constant';
import { createScript, loadScript } from '@module-federation/sdk/core';
import { RUNTIME_008, runtimeDescMap } from '@module-federation/error-codes';
import type { Platform, RemoteEntryExports, LoadEntryOptions } from '../type';
import { error } from '../utils/logger';
import { loadGlobalEntry, isEsmRemoteType } from '../utils/load';

const importCallback = '.then(callbacks[0]).catch(callbacks[1])';

const esmRemoteEntryLoadErrorMessages = [
  'Failed to fetch dynamically imported module',
  'Importing a module script failed',
  'error loading dynamically imported module',
];

function isEsmRemoteEntryLoadError(err: unknown): boolean {
  if (!(err instanceof TypeError)) {
    return false;
  }

  return esmRemoteEntryLoadErrorMessages.some((loadErrorMessage) =>
    err.message.includes(loadErrorMessage),
  );
}

async function loadModuleEntry({
  entry,
  remoteEntryExports,
  name,
  getEntryUrl,
  system,
}: {
  entry: string;
  remoteEntryExports: RemoteEntryExports | undefined;
  name: string;
  getEntryUrl?: (url: string) => string;
  system: boolean;
}): Promise<RemoteEntryExports> {
  return new Promise<RemoteEntryExports>((resolve, reject) => {
    const rejectEntry = (loadError: unknown) => {
      if (!system && isEsmRemoteEntryLoadError(loadError)) {
        const originalMsg =
          loadError instanceof Error ? loadError.message : String(loadError);
        try {
          error(
            RUNTIME_008,
            runtimeDescMap,
            { remoteName: name, resourceUrl: url },
            originalMsg,
          );
        } catch (runtimeError) {
          reject(runtimeError);
          return;
        }
      }
      reject(loadError);
    };

    const url = !system && getEntryUrl ? getEntryUrl(entry) : entry;
    try {
      if (remoteEntryExports) {
        resolve(remoteEntryExports);
      } else if (system) {
        //@ts-ignore
        if (typeof __system_context__ === 'undefined') {
          //@ts-ignore
          System.import(url).then(resolve).catch(reject);
        } else {
          new Function('callbacks', `System.import("${url}")${importCallback}`)(
            [resolve, reject],
          );
        }
      } else if (typeof FEDERATION_ALLOW_NEW_FUNCTION !== 'undefined') {
        new Function('callbacks', `import("${url}")${importCallback}`)([
          resolve,
          rejectEntry,
        ]);
      } else {
        import(/* webpackIgnore: true */ /* @vite-ignore */ url)
          .then(resolve)
          .catch(rejectEntry);
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      error(
        `Failed to load ${system ? 'SystemJS' : 'ESM'} entry from "${url}". ${msg}`,
      );
    }
  });
}

async function loadEntryScript({
  remoteInfo,
  loaderHook,
  getEntryUrl,
  resourceContext,
}: LoadEntryOptions): Promise<RemoteEntryExports> {
  const { name, entry } = remoteInfo;
  const url = getEntryUrl ? getEntryUrl(entry) : entry;
  return loadGlobalEntry(remoteInfo, (capture, concurrent) =>
    new Promise<void>((resolve, reject) => {
      const { script, needAttach } = createScript({
        url,
        attrs: { fetchpriority: 'high' },
        reuse: !concurrent,
        cb: () => {
          capture();
          resolve();
        },
        onErrorCallback: reject,
        createScriptHook: (url, attrs) => {
          const res = loaderHook.lifecycle.createScript.emit({
            url,
            attrs,
            remoteInfo,
            resourceContext: resourceContext
              ? {
                  ...resourceContext,
                  url,
                }
              : undefined,
          });

          if (!res) return;

          if (res instanceof HTMLScriptElement) {
            return res;
          }

          if ('script' in res || 'timeout' in res) {
            return res;
          }

          return;
        },
      });
      if (needAttach) document.head.appendChild(script);
    }).catch((loadError: unknown) => {
      const originalMsg =
        loadError instanceof Error ? loadError.message : String(loadError);
      error(
        RUNTIME_008,
        runtimeDescMap,
        {
          remoteName: name,
          resourceUrl: url,
        },
        originalMsg,
      );
    }),
  );
}
export async function loadEntryDom(options: LoadEntryOptions) {
  const { remoteInfo, remoteEntryExports, getEntryUrl } = options;
  const { entry, name, type } = remoteInfo;
  if (isEsmRemoteType(type) || type === 'system') {
    return loadModuleEntry({
      entry,
      remoteEntryExports,
      name,
      getEntryUrl,
      system: type === 'system',
    });
  }

  return loadEntryScript(options);
}

export const web: Platform = {
  entryCacheKey: WEB_ENTRY_CACHE_KEY,
  isBrowser: () => true,
  loadScript,
  loadEntry: loadEntryDom,
};
