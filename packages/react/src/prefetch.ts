import type {
  ModuleFederation,
  ModuleFederationRuntimePlugin,
} from '@module-federation/enhanced/runtime';
import { prefetch, type PrefetchOptions } from './lazy/data-fetch/prefetch';

export { prefetch, type PrefetchOptions };

declare module '@module-federation/enhanced/runtime' {
  interface ModuleFederation {
    prefetch(
      options: Omit<PrefetchOptions, 'instance'>,
    ): ReturnType<typeof prefetch>;
  }
}

/**
 * Lightweight, React-free runtime plugin that attaches `instance.prefetch()`
 * without pulling in `createLazyComponent` or React runtime dependencies.
 * Suitable for early-runtime initialization (e.g. `EarlyRuntimePlugin`).
 */
export function prefetchPlugin(): ModuleFederationRuntimePlugin {
  return {
    name: 'prefetch-plugin',
    apply(instance: ModuleFederation) {
      instance.prefetch = (options) =>
        prefetch({
          instance,
          ...options,
        });
    },
  };
}

export default prefetchPlugin;
