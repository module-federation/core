import { getRemoteEntry } from '@module-federation/runtime-core/kernel';
import type { WebpackRequire } from './types';

export function loadSharedEntry(
  webpackRequire: WebpackRequire,
  options: Parameters<typeof getRemoteEntry>[0],
): ReturnType<typeof getRemoteEntry> {
  const { runtime } = webpackRequire.federation;
  // Older external runtimes own their evaluator through the namespace. A
  // composed or modern instance keeps its explicit platform authoritative.
  if (!options.origin?.platform && runtime?.getRemoteEntry) {
    return runtime.getRemoteEntry(options);
  }
  return getRemoteEntry(options);
}
