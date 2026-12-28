import { createBridgeServiceHandlerForPlatform } from './service/http.server';
import { nodePlatform } from './ssr-stream/platform.node';

export {
  serviceApp,
  type ServiceAppPluginOptions,
} from './service/service-app.server';
export const createBridgeServiceHandler =
  /* @__PURE__ */ createBridgeServiceHandlerForPlatform(nodePlatform);
export type {
  BridgeServiceAuthorizeOutcome,
  BridgeServiceAuthorizeResult,
  BridgeServiceHandlerOptions,
  BridgeServiceCorsOptions,
  BridgeServiceCacheOptions,
  BridgeServiceRequestContext,
} from './service/http.server';
export { fetchBridgeService } from './service/fetch';
export type { BridgeServiceFetchOptions } from './service/fetch';
export {
  createBridgeServiceProxyHandler,
  type BridgeServiceProxyOptions,
} from './service/proxy';
export { default as bridgeServicePlugin } from './service/runtime-plugin.node';
export {
  prefetchBridgeService,
  clearPrefetchedBridgeServices,
  adoptEarlyBridgeServicePrefetches,
  type BridgeServicePrefetchRequest,
  type BridgeServicePrefetchOptions,
  type BridgeServicePrefetchHandle,
  type EarlyBridgeServicePrefetchRecord,
} from './service/prefetch.server';
export type {
  BridgeServiceBinding,
  BridgeServiceFetchContext,
  BridgeServiceFetchResolver,
  BridgeServicePluginOptions,
  BridgeServicePolicy,
  BridgeServices,
  BrowserBridgeServicePolicy,
  BrowserBridgeServices,
  BrowserBridgeServiceOptions,
} from './service/config';
export type { BridgeServiceClient } from './service/protocol';
