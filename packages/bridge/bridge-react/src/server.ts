import { createNormalizeBridgeSSR } from './ssr-stream/producer.server';
import { nodePlatform } from './ssr-stream/platform.node';
import { createServerBridgeComponentFactory } from './provider/server-component';

/** Node providers share the React tree, never the browser lifecycle. */
export const createBridgeComponent = createServerBridgeComponentFactory(
  createNormalizeBridgeSSR(nodePlatform),
);

export * from './provider-exports';
