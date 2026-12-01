import { FederationCore, unavailablePlatform } from './core';
import { disabledRemote } from './remote/disabled';
import { disabledShared } from './shared/disabled';
import type {
  Capabilities,
  RemoteHandlerContract,
  SharedHandlerContract,
  SnapshotHandlerContract,
  UserOptions,
} from './type';

class Kernel extends FederationCore {
  constructor(userOptions: UserOptions, capabilities: Capabilities = {}) {
    const resolved = {
      shared: capabilities.shared || disabledShared,
      remote: capabilities.remote || disabledRemote,
      snapshot: capabilities.remote && capabilities.snapshot,
      platform: capabilities.platform || unavailablePlatform,
    };
    super(userOptions, resolved, {
      shared: resolved.shared === disabledShared ? undefined : resolved.shared,
      remote: resolved.remote === disabledRemote ? undefined : resolved.remote,
      snapshot: resolved.snapshot,
      platform:
        resolved.platform === unavailablePlatform
          ? undefined
          : resolved.platform,
    });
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
