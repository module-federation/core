import { getRemoteEntry } from '@module-federation/runtime-core/kernel';
import type { RuntimeRequire } from './types';

export function loadSharedEntry(
  webpackRequire: RuntimeRequire,
  options: Parameters<typeof getRemoteEntry>[0],
): ReturnType<typeof getRemoteEntry> {
  const { runtime } = webpackRequire.federation;
  // Older external runtimes own their evaluator through the namespace. A
  // composed or modern instance keeps its explicit platform authoritative.
  if (
    !options.origin?.platform &&
    runtime &&
    'getRemoteEntry' in runtime &&
    runtime.getRemoteEntry
  ) {
    return runtime.getRemoteEntry(options);
  }
  return getRemoteEntry(options);
}
