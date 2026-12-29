import { FederationCore, unavailablePlatform } from './core';
import { disabledRemote } from './remote/disabled';
import { disabledShared, SHARED_DISABLED_MESSAGE } from './shared/disabled';
import { assertCapabilityMethods } from './utils/composition';
import type {
  Capabilities,
  RemoteHandlerContract,
  ResolvedCapabilities,
  SharedHandlerContract,
  SnapshotHandlerContract,
  UserOptions,
} from './type';

// Only the kernel accepts user-supplied factories. Validate their results at
// the creation boundary, before subsequent services or plugins can use them.
const validateHandlers = {
  remote(handlers: ReturnType<ResolvedCapabilities['remote']['create']>) {
    assertCapabilityMethods('remote', handlers?.remote, [
      'formatAndRegisterRemote',
      'loadRemote',
      'preloadRemote',
      'registerRemotes',
      'initRawContainer',
      'getRemoteModuleAndOptions',
    ]);
    assertCapabilityMethods('remote snapshot', handlers?.snapshot, [
      'loadRemoteSnapshotInfo',
    ]);
    assertCapabilityMethods(
      'remote snapshot manifestCache',
      handlers.snapshot.manifestCache,
      ['delete'],
    );
  },
  shared(handler: ReturnType<ResolvedCapabilities['shared']['create']>) {
    assertCapabilityMethods('shared', handler, [
      'formatShareInfos',
      'registerShared',
      'loadShare',
      'loadShareSync',
      'initializeSharing',
      'initShareScopeMap',
    ]);
  },
};

class Kernel extends FederationCore {
  override registerShared(shared: UserOptions['shared']) {
    if (!this.capabilities.shared && shared && Object.keys(shared).length) {
      throw new Error(SHARED_DISABLED_MESSAGE);
    }
    super.registerShared(shared);
  }

  constructor(userOptions: UserOptions, capabilities: Capabilities = {}) {
    const resolved = {
      shared: capabilities.shared || disabledShared,
      remote: capabilities.remote || disabledRemote,
      snapshot: capabilities.remote && capabilities.snapshot,
      platform: capabilities.platform || unavailablePlatform,
    };
    assertCapabilityMethods('platform', resolved.platform, [
      'isBrowser',
      'loadScript',
      'loadEntry',
    ]);
    assertCapabilityMethods('remote', resolved.remote, ['create']);
    assertCapabilityMethods('shared', resolved.shared, ['create']);
    if (resolved.snapshot)
      assertCapabilityMethods('snapshot', resolved.snapshot, ['plugins']);
    super(
      userOptions,
      resolved,
      {
        shared:
          resolved.shared === disabledShared ? undefined : resolved.shared,
        remote:
          resolved.remote === disabledRemote ? undefined : resolved.remote,
        snapshot: resolved.snapshot,
        platform:
          resolved.platform === unavailablePlatform
            ? undefined
            : resolved.platform,
      },
      validateHandlers,
    );
  }
}

// Handlers of capabilities the caller left out are disabled, so a kernel
// promises only the handler contracts.
export type FederationKernel = Omit<
  Kernel,
  'remoteHandler' | 'sharedHandler' | 'snapshotHandler'
> & {
  remoteHandler: RemoteHandlerContract;
  sharedHandler: SharedHandlerContract;
  snapshotHandler: SnapshotHandlerContract;
};
export const FederationKernel = Kernel as new (
  userOptions: UserOptions,
  capabilities?: Capabilities,
) => FederationKernel;

export type { ModuleFederation } from './index';
export {
  CurrentGlobal,
  getGlobalSnapshotInfoByModuleInfo,
  setGlobalFederationInstance,
} from './global';
export { getRemoteEntry } from './utils/load';
export { assert } from './utils/logger';
export { assertCompatibleCapabilities } from './utils/composition';
export type {
  Capabilities,
  LoadEntryOptions,
  NodePlatform,
  Platform,
  RemoteCapability,
  RemoteHandlerContract,
  ScriptInfo,
  SharedCapability,
  SharedHandlerContract,
  SnapshotCapability,
  SnapshotHandlerContract,
  UserOptions,
} from './type';
