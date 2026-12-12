import helpersDefault, { type IGlobalUtils, type IShareUtils } from './helpers';
import {
  moduleWithLegacyPlatform,
  type Module as RemoteModule,
} from './module';
import { UnavailableRemoteModule, disabledRemote } from './remote/disabled';
import { disabledShared } from './shared/disabled';
import { FederationCore, unavailablePlatform } from './core';

export { FederationKernel } from './kernel';
// The CommonJS kernel subpath intentionally resolves to the public root.
export { assertCompatibleCapabilities } from './utils/composition';
import { shared } from './shared';
import { remote } from './remote';
import {
  snapshot,
  snapshotPlugin,
  SNAPSHOT_CAPABILITY_ID,
} from './plugins/snapshot';
import { universal } from './platform/universal';
import { getRemoteEntry as getRemoteEntryWithPlatform } from './utils/load';
import type { ResolvedCapabilities, UserOptions } from './type';

declare const FEDERATION_OPTIMIZE_NO_REMOTE: boolean;
declare const FEDERATION_OPTIMIZE_NO_SHARED: boolean;
declare const FEDERATION_OPTIMIZE_NO_SNAPSHOT_PLUGIN: boolean;
declare const ENV_TARGET: 'web' | 'node';

const helpers = helpersDefault;
const Module = (
  typeof FEDERATION_OPTIMIZE_NO_REMOTE === 'boolean' &&
  FEDERATION_OPTIMIZE_NO_REMOTE
    ? UnavailableRemoteModule
    : moduleWithLegacyPlatform(universal)
) as typeof RemoteModule;

// The full root selects its built-in platform through ENV_TARGET. Keep its
// Node preload hook empty without pulling browser asset generation into that
// build; explicit kernel platforms still use the platform-aware capability.
const fullSnapshot =
  typeof ENV_TARGET !== 'undefined' && ENV_TARGET === 'node'
    ? {
        id: SNAPSHOT_CAPABILITY_ID,
        plugins: () => [
          snapshotPlugin(),
          {
            name: 'generate-preload-assets-plugin',
            async generatePreloadAssets() {
              return {
                cssAssets: [],
                jsAssetsWithoutEntry: [],
                entryAssets: [],
              };
            },
          },
        ],
      }
    : snapshot;

// Deprecated migration bridge for integrations such as Vite that still emit
// capability defines. Keep these readers at the public root only; the composed
// kernel selects capabilities explicitly and never reads these defines.
// Inline checks also preserve parse-time folding for those older integrations.
const legacyCapabilities = (): ResolvedCapabilities => ({
  shared:
    typeof FEDERATION_OPTIMIZE_NO_SHARED === 'boolean' &&
    FEDERATION_OPTIMIZE_NO_SHARED
      ? disabledShared
      : shared,
  remote:
    typeof FEDERATION_OPTIMIZE_NO_REMOTE === 'boolean' &&
    FEDERATION_OPTIMIZE_NO_REMOTE
      ? disabledRemote
      : remote,
  snapshot:
    (typeof FEDERATION_OPTIMIZE_NO_REMOTE === 'boolean' &&
      FEDERATION_OPTIMIZE_NO_REMOTE) ||
    (typeof FEDERATION_OPTIMIZE_NO_SNAPSHOT_PLUGIN === 'boolean' &&
      FEDERATION_OPTIMIZE_NO_SNAPSHOT_PLUGIN)
      ? undefined
      : fullSnapshot,
  platform:
    typeof FEDERATION_OPTIMIZE_NO_REMOTE === 'boolean' &&
    FEDERATION_OPTIMIZE_NO_REMOTE &&
    typeof FEDERATION_OPTIMIZE_NO_SHARED === 'boolean' &&
    FEDERATION_OPTIMIZE_NO_SHARED
      ? unavailablePlatform
      : universal,
});

export class ModuleFederation extends FederationCore {
  constructor(userOptions: UserOptions) {
    const capabilities = legacyCapabilities();
    const available: Partial<ResolvedCapabilities> = { ...capabilities };
    // Keep disabled-handler identity out of the shared base. These inline
    // legacy checks can disappear from full-runtime consumer builds.
    if (
      typeof FEDERATION_OPTIMIZE_NO_SHARED === 'boolean' &&
      FEDERATION_OPTIMIZE_NO_SHARED
    ) {
      available.shared = undefined;
    }
    if (
      typeof FEDERATION_OPTIMIZE_NO_REMOTE === 'boolean' &&
      FEDERATION_OPTIMIZE_NO_REMOTE
    ) {
      available.remote = undefined;
      if (
        typeof FEDERATION_OPTIMIZE_NO_SHARED === 'boolean' &&
        FEDERATION_OPTIMIZE_NO_SHARED
      ) {
        available.platform = undefined;
      }
    }
    super(userOptions, capabilities, available);
  }
}

// Public callers can reuse instances created by an older runtime. Keep the
// legacy universal evaluator at this full root; the ESM kernel stays explicit.
export const getRemoteEntry = (
  options: Parameters<typeof getRemoteEntryWithPlatform>[0],
): ReturnType<typeof getRemoteEntryWithPlatform> =>
  getRemoteEntryWithPlatform({ ...options, fallbackPlatform: universal });

export {
  type Federation,
  CurrentGlobal,
  Global,
  getGlobalFederationConstructor,
  setGlobalFederationInstance,
  setGlobalFederationConstructor,
  resetFederationGlobalInfo,
  getGlobalSnapshotInfoByModuleInfo,
  addGlobalSnapshot,
  getGlobalSnapshot,
  getInfoWithoutType,
} from './global';
export type {
  UserOptions,
  ModuleFederationRuntimePlugin,
  RuntimePluginHooks,
} from './type';
export { assert, error } from './utils/logger';
export { registerGlobalPlugins } from './global';
export {
  getRemoteInfo,
  isStaticResourcesEqual,
  matchRemoteWithNameAndExpose,
  safeWrapper,
} from './utils';
export { getRegisteredShare } from '../src/utils/share';
export { loadScript } from '@module-federation/sdk/core';
export { loadScriptNode } from '@module-federation/sdk/node';
export { Module };
export * as types from './type';
export { helpers };
export { satisfy } from '../src/utils/semver';
export type { IGlobalUtils, IShareUtils };
