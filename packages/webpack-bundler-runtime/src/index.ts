import * as runtime from '@module-federation/runtime';
import { getGlobalSnapshotInfoByModuleInfo } from '@module-federation/runtime-core/kernel';
import type { Federation, WebpackRequire } from './types';
import { attachShareScopeMap } from './attachShareScopeMap';
import { remotes } from './remotes';
import { consumes } from './consumes';
import { initializeSharing } from './initializeSharing';
import { installInitialConsumes } from './installInitialConsumes';
import { initContainerEntry } from './initContainerEntry';
import { getSharedFallbackGetter } from './getSharedFallbackGetter';
import { createTreeShakingSharePlugin } from './treeShakingSharePlugin';

declare const FEDERATION_OPTIMIZE_NO_REMOTE: boolean;
declare const FEDERATION_OPTIMIZE_NO_SHARED: boolean;
declare const FEDERATION_HAS_EXPOSES: boolean;
declare const _FEDERATION_RUNTIME_CORE: typeof import('@module-federation/runtime-core');

export * from './types';

const USE_REMOTE =
  typeof FEDERATION_OPTIMIZE_NO_REMOTE === 'boolean'
    ? !FEDERATION_OPTIMIZE_NO_REMOTE
    : true;
const USE_SHARED =
  typeof FEDERATION_OPTIMIZE_NO_SHARED === 'boolean'
    ? !FEDERATION_OPTIMIZE_NO_SHARED
    : true;
const USE_EXPOSES =
  typeof FEDERATION_HAS_EXPOSES === 'boolean' ? FEDERATION_HAS_EXPOSES : true;

const bundlerRuntime = {
  supportsSharedIdentity: USE_SHARED,
  supportsDeclaredShareScopes: USE_SHARED,
  remotes: USE_REMOTE ? remotes : undefined,
  consumes: USE_SHARED ? consumes : undefined,
  I: USE_SHARED ? initializeSharing : undefined,
  S: {},
  installInitialConsumes: USE_SHARED ? installInitialConsumes : undefined,
  initContainerEntry: USE_EXPOSES ? initContainerEntry : undefined,
  init({ webpackRequire }: { webpackRequire: WebpackRequire }) {
    const { initOptions, runtime: ownerRuntime } = webpackRequire.federation;
    if (!initOptions) {
      throw new Error('initOptions is required!');
    }
    if (USE_SHARED) {
      initOptions.plugins ||= [];
      initOptions.plugins.push(
        createTreeShakingSharePlugin(
          webpackRequire,
          // External providers predating the kernel expose this only on helpers.global.
          getGlobalSnapshotInfoByModuleInfo ??
            ((info) =>
              _FEDERATION_RUNTIME_CORE.helpers.global.getGlobalSnapshotInfoByModuleInfo(
                info,
              )),
        ),
      );
    }
    return ownerRuntime!.init(initOptions);
  },
  getSharedFallbackGetter: USE_SHARED ? getSharedFallbackGetter : undefined,
} as NonNullable<Federation['bundlerRuntime']>;

const federation: Federation = {
  instance: undefined,
  initOptions: undefined,
  bundlerRuntime,
  attachShareScopeMap,
  bundlerRuntimeOptions: {},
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
