import { createNormalizeBridgeSSR } from './ssr-stream/producer.server';
import { edgePlatform } from './ssr-stream/platform.edge';
import { createServerBridgeComponentFactory } from './provider/server-component';

/** Pure WinterTC Edge providers share the React tree without node:* or Buffer. */
export const createBridgeComponent = createServerBridgeComponentFactory(
  createNormalizeBridgeSSR(edgePlatform),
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
} from './types';
export { useBridgeRouter } from './provider/context';
export { createBridgeRouterConnector } from './bridgeRouter';
export type {
  BridgeRouterAdapter,
  BridgeRouterConnector,
  BridgeRouterConnectorOptions,
  BridgeRouterLocation,
  BridgeRouterSnapshot,
} from './bridgeRouter';
