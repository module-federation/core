import type {
  BridgeServicePrefetchHandle,
  BridgeServicePrefetchOptions,
  BridgeServicePrefetchRequest,
  EarlyBridgeServicePrefetchRecord,
} from './browser';

export type {
  BridgeServicePrefetchHandle,
  BridgeServicePrefetchOptions,
  BridgeServicePrefetchRequest,
  EarlyBridgeServicePrefetchRecord,
};

/**
 * Server-side safe no-op for isomorphic imports from `@module-federation/react/service`.
 * Browser Service prefetching only runs in DOM environments.
 */
export function prefetchBridgeService(
  _options: BridgeServicePrefetchOptions,
): Promise<false> {
  return Promise.resolve(false);
}

/** Server-side safe no-op for isomorphic imports from `@module-federation/react/service`. */
export function clearPrefetchedBridgeServices(_reason?: unknown): void {}

/** Server-side safe no-op for isomorphic imports from `@module-federation/react/service`. */
export function adoptEarlyBridgeServicePrefetches(): void {}
