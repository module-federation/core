import { createNormalizeBridgeSSR } from './ssr-stream/producer.server';
import { nodePlatform } from './ssr-stream/platform.node';

export { createBridgeSSRController } from './ssr-stream/compositor.node';
export type { BridgeSSRControllerOptions } from './ssr-stream/compositor.node';
export const normalizeBridgeSSR = createNormalizeBridgeSSR(nodePlatform);
export { BridgeSSRContext } from './ssr';
export type * from './ssr';
