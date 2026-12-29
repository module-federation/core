import type { BridgeOperationContext } from '@module-federation/bridge-shared';
import type {
  ProviderFnParams,
  BridgeProvider,
  BridgeSSRRequest,
  BridgeSSRResult,
  BridgeSSRMessageResult,
} from '../types';
import { createBridgeElement } from './create-element';
import { federationRuntime } from './plugin';
import { BRIDGE_PROVIDER_SYMBOL } from '../remote/plugin-types';

/** Shared server-side Bridge provider factory parameterized by platform stream normalizer. */
export function createServerBridgeComponentFactory(
  normalizeBridgeSSR: (
    result: BridgeSSRResult | BridgeSSRMessageResult,
    info: BridgeSSRRequest,
  ) => Promise<BridgeSSRMessageResult>,
) {
  return function createBridgeComponent<T = any>({
    rootComponent,
    renderStream,
  }: ProviderFnParams<T>): BridgeProvider<T, Promise<void>> {
    const provider: BridgeProvider<T, Promise<void>> = () => {
      const instance = federationRuntime.instance;
      const createElement = createBridgeElement(rootComponent, instance);
      return {
        // Keep the existing provider interface without importing DOM implementations.
        async render() {
          throw new Error('A server Bridge provider cannot mount into a DOM.');
        },
        destroy() {
          throw new Error(
            'A server Bridge provider cannot destroy a DOM root.',
          );
        },
        ...(renderStream && {
          async renderStream(info: BridgeSSRRequest) {
            if (info.signal.aborted) throw info.signal.reason;
            const operationContext: BridgeOperationContext = {
              side: 'producer',
              framework: 'react',
              operation: 'render',
              reason: 'direct',
            };
            const app = createElement(
              info,
              info.props,
              info,
              operationContext,
              { isSSR: true, ssrUrl: info.url },
            );
            const raw = await renderStream(app, { ...info, rootComponent });
            instance?.bridgeHook?.lifecycle?.afterBridgeRender?.emit(info, {
              context: operationContext,
            });
            return normalizeBridgeSSR(raw, info);
          },
        }),
      };
    };
    Object.defineProperty(provider, BRIDGE_PROVIDER_SYMBOL, {
      value: true,
      enumerable: false,
    });
    return provider;
  };
}
