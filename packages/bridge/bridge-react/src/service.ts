export { default as bridgeServicePlugin } from './service/runtime-plugin';
export {
  prefetchBridgeService,
  clearPrefetchedBridgeServices,
  adoptEarlyBridgeServicePrefetches,
  type BridgeServicePrefetchRequest,
  type BridgeServicePrefetchOptions,
  type BridgeServicePrefetchHandle,
  type EarlyBridgeServicePrefetchRecord,
} from './service/browser';
export type {
  BrowserBridgeServicePolicy,
  BrowserBridgeServices,
  BrowserBridgeServiceOptions,
} from './service/config';

export {
  createBridgeServiceProxyHandler,
  type BridgeServiceProxyOptions,
} from './service/proxy';
