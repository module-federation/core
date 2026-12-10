import { createNormalizeBridgeSSR } from './ssr-stream/producer.server';
import { edgePlatform } from './ssr-stream/platform.edge';
import { createServerBridgeComponentFactory } from './provider/server-component';

/** Pure WinterTC Edge providers share the React tree without node:* or Buffer. */
export const createBridgeComponent = createServerBridgeComponentFactory(
  createNormalizeBridgeSSR(edgePlatform),
);

export * from './provider-exports';
