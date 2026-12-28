import type { ModuleFederationRuntimePlugin } from '@module-federation/enhanced/runtime';
import type {
  BridgeServicePluginOptions,
  BridgeServices,
  BrowserBridgeServiceOptions,
} from './service/config';

export {
  serviceApp,
  type ServiceAppPluginOptions,
} from './service/service-app';
export { createBridgeServiceHandler } from './service/http.server';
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

export declare function bridgeServicePlugin(
  options?:
    | BrowserBridgeServiceOptions
    | BridgeServices
    | (() => BridgeServices)
    | BridgeServicePluginOptions,
): ModuleFederationRuntimePlugin;
