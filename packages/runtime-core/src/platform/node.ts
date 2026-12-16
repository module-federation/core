import { NODE_ENTRY_CACHE_KEY } from '../constant';
import { createScriptNode, loadScriptNode } from '@module-federation/sdk/node';
import type { NodePlatform, LoadEntryOptions } from '../type';
import { error } from '../utils/logger';
import { loadGlobalEntry } from '../utils/load';

export async function loadEntryNode({
  remoteInfo,
  loaderHook,
  resourceContext,
}: LoadEntryOptions) {
  const { entry, entryGlobalName: globalName, name, type } = remoteInfo;
  const createScriptHook = (
    url: string,
    attrs: Record<string, unknown> = {},
  ) => {
    const result = loaderHook.lifecycle.createScript.emit({
      url,
      attrs,
      remoteInfo,
      resourceContext: resourceContext
        ? { ...resourceContext, url }
        : undefined,
    });
    if (result && 'url' in result) return result;
    return;
  };

  // Receive the evaluated exports before publication. loadScriptNode would
  // unconditionally write the global, including for a retired request.
  return loadGlobalEntry(
    remoteInfo,
    (capture) =>
      new Promise<void>((resolve, reject) => {
        createScriptNode(
          entry,
          (err, exports) => {
            if (err) return reject(err);
            capture(exports);
            resolve();
          },
          { name, globalName, type },
          { createScriptHook },
        );
      }),
  ).catch((e) => {
    const msg = e instanceof Error ? e.message : String(e);
    error(
      `Failed to load Node.js entry for remote "${name}" from "${entry}". ${msg}`,
    );
  });
}

export const node: NodePlatform = {
  entryCacheKey: NODE_ENTRY_CACHE_KEY,
  isBrowser: () => false,
  loadScript: loadScriptNode,
  loadScriptNode,
  loadEntry: loadEntryNode,
};
