import { createNormalizeBridgeSSR } from './ssr-stream/producer.server';
import { nodePlatform } from './ssr-stream/platform.node';
import { createServerBridgeComponentFactory } from './provider/server-component';

/** Node providers share the React tree, never the browser lifecycle. */
export const createBridgeComponent = createServerBridgeComponentFactory(
  createNormalizeBridgeSSR(nodePlatform),
);

export type {
  BridgeProvider,
  BridgeProviderInstance,
  BridgeRendererContext,
  ProviderFnParams,
  HydrateParams,
  BridgeSSRRequest,
  BridgeSSRResult,
  BridgeSSRMessage,
  BridgeSSRMessageResult,
  ProviderParams,
  RootType,
  DestroyParams,
  RenderParams,
  CreateRootOptions,
  Root,
  BridgeNavigation,
  BridgeMemoryRoute,
  BridgeMemoryRouteEntry,
  BridgeMemoryRouteOptions,
  NormalizedBridgeMemoryRoute,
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
