export { FederationKernel } from './core';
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
