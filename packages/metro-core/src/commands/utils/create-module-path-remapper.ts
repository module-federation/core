import path from 'node:path';
import type { Resolution } from 'metro-resolver';
import { getBundleSourcePath } from '../../plugin/helpers';

export function createModulePathRemapper(serverRoot: string) {
  const mappings = new Map<string, string>();
  const reverseMappings = new Map<string, string>();

  return {
    addMapping(originalPath: string, overridePath: string) {
      // Metro uses the raw path for module IDs but normalizes it relative to
      // the server root for URLs. Keep "." to distinguish a real file at that URL.
      const absoluteOverridePath = [
        path.resolve(serverRoot),
        '.',
        path.normalize(getBundleSourcePath(overridePath)),
      ].join(path.sep);
      mappings.set(originalPath, absoluteOverridePath);
      reverseMappings.set(absoluteOverridePath, originalPath);
    },
    removeMapping(originalPath: string) {
      const overridePath = mappings.get(originalPath);
      if (!overridePath) return;
      mappings.delete(originalPath);
      reverseMappings.delete(overridePath);
    },
    remap(resolved: Resolution): Resolution {
      if (!('filePath' in resolved)) return resolved;
      if (!mappings.has(resolved.filePath)) return resolved;
      const overridePath = mappings.get(resolved.filePath)!;
      return { filePath: overridePath, type: resolved.type };
    },
    reverse(overridePath: string) {
      if (!reverseMappings.has(overridePath)) return overridePath;
      return reverseMappings.get(overridePath)!;
    },
  };
}
