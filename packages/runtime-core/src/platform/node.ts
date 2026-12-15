import { loadScriptNode } from '@module-federation/sdk/node';
import type { NodePlatform, LoadEntryOptions } from '../type';
import { error } from '../utils/logger';
import { loadGlobalEntry } from '../utils/load';

export async function loadEntryNode({
  remoteInfo,
  loaderHook,
  resourceContext,
}: LoadEntryOptions) {
  const { entry, entryGlobalName: globalName, name, type } = remoteInfo;
  return loadGlobalEntry(remoteInfo, () =>
    loadScriptNode(entry, {
      attrs: { name, globalName, type },
      loaderHook: {
        createScriptHook: (url: string, attrs: Record<string, any> = {}) => {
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

          if ('url' in res) {
            return res;
          }

          return;
        },
      },
    }),
  ).catch((e) => {
    const msg = e instanceof Error ? e.message : String(e);
    error(
      `Failed to load Node.js entry for remote "${name}" from "${entry}". ${msg}`,
    );
  });
}

export const node: NodePlatform = {
  entryCacheKey: '@module-federation/platform/node/1',
  isBrowser: () => false,
  loadScript: loadScriptNode,
  loadScriptNode,
  loadEntry: loadEntryNode,
};
