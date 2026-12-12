import * as runtime from '@module-federation/runtime';
import type { Federation, WebpackRequire } from './types';
import { attachShareScopeMap } from './attachShareScopeMap';
import { remotes } from './remotes';
import { consumes } from './consumes';
import { initializeSharing } from './initializeSharing';
import { installInitialConsumes } from './installInitialConsumes';
import { initContainerEntry } from './initContainerEntry';
import { getSharedFallbackGetter } from './getSharedFallbackGetter';
import { createTreeShakingSharePlugin } from './treeShakingSharePlugin';

export * from './types';

const bundlerRuntime = {
  supportsSharedIdentity: true,
  supportsDeclaredShareScopes: true,
  remotes,
  consumes,
  I: initializeSharing,
  S: {},
  installInitialConsumes,
  initContainerEntry,
  init({ webpackRequire }: { webpackRequire: WebpackRequire }) {
    const { initOptions, runtime: ownerRuntime } = webpackRequire.federation;
    if (!initOptions) {
      throw new Error('initOptions is required!');
    }
    initOptions.plugins ||= [];
    initOptions.plugins.push(createTreeShakingSharePlugin(webpackRequire));
    return ownerRuntime!.init(initOptions);
  },
  getSharedFallbackGetter,
} as NonNullable<Federation['bundlerRuntime']>;

const federation: Federation = {
  instance: undefined,
  initOptions: undefined,
  bundlerRuntime,
  attachShareScopeMap,
  bundlerRuntimeOptions: {},
  // Keep the full namespace for existing bundlers and runtime integrations.
  // Composed bootstraps use the separate /compose entry.
  runtime,
};

// Keep CJS interop stable for consumers that iterate required keys directly.
export { runtime, attachShareScopeMap };
export const instance: Federation['instance'] = federation.instance;
export const initOptions: Federation['initOptions'] = federation.initOptions;
export { bundlerRuntime };
export const bundlerRuntimeOptions: Federation['bundlerRuntimeOptions'] =
  federation.bundlerRuntimeOptions;

export default federation;
