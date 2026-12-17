export type {
  CreateRootOptions,
  Root,
  ProviderParams,
  ProviderFnParams,
  RootType,
  DestroyParams,
  RenderParams,
  BridgeNavigation,
  BridgeMemoryRoute,
  BridgeMemoryRouteEntry,
  BridgeMemoryRouteOptions,
  NormalizedBridgeMemoryRoute,
  BridgeProvider,
  BridgeProviderInstance,
  BridgeRendererContext,
  HydrateParams,
  BridgeSSRRequest,
  BridgeSSRResult,
  BridgeSSRMessage,
  BridgeSSRMessageResult,
} from './types';

export { useBridgeRouter } from './provider/context';
export {
  normalizeBridgeMemoryRoute,
  bridgeMemoryEntryToPath,
} from './memoryRoute';
export { createBridgeRouterConnector } from './bridgeRouter';
export type {
  BridgeRouterAdapter,
  BridgeRouterConnector,
  BridgeRouterConnectorOptions,
  BridgeRouterLocation,
  BridgeRouterSnapshot,
} from './bridgeRouter';
