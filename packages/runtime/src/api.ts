import {
  assert,
  CurrentGlobal,
  type FederationKernel,
} from '@module-federation/runtime-core/kernel';
import { runtimeDescMap, RUNTIME_009 } from '@module-federation/error-codes';
import { getBundleInstance } from './instance';

function requireInstance(): FederationKernel {
  const bundleInstance = getBundleInstance();
  assert(bundleInstance, RUNTIME_009, runtimeDescMap);
  return bundleInstance;
}

/** Access the initialized instance without importing the full runtime constructor. */
export function getInstance(): FederationKernel | null;
export function getInstance(
  finder: (instance: FederationKernel) => boolean,
): FederationKernel | null;
export function getInstance(finder?: (instance: FederationKernel) => boolean) {
  return finder
    ? CurrentGlobal.__FEDERATION__.__INSTANCES__.find(finder) || null
    : getBundleInstance();
}

export function loadRemote<T>(
  ...args: Parameters<FederationKernel['loadRemote']>
): Promise<T | null> {
  return requireInstance().loadRemote<T>(...args);
}

export function loadShare<T>(
  ...args: Parameters<FederationKernel['loadShare']>
): Promise<false | (() => T | undefined)> {
  return requireInstance().loadShare<T>(...args);
}

export function loadShareSync<T>(
  ...args: Parameters<FederationKernel['loadShareSync']>
): () => T | never {
  return requireInstance().loadShareSync<T>(...args);
}

export function preloadRemote(
  ...args: Parameters<FederationKernel['preloadRemote']>
): ReturnType<FederationKernel['preloadRemote']> {
  return requireInstance().preloadRemote(...args);
}

export function registerRemotes(
  ...args: Parameters<FederationKernel['registerRemotes']>
): ReturnType<FederationKernel['registerRemotes']> {
  return requireInstance().registerRemotes(...args);
}

export function registerPlugins(
  ...args: Parameters<FederationKernel['registerPlugins']>
): ReturnType<FederationKernel['registerPlugins']> {
  return requireInstance().registerPlugins(...args);
}

export function registerShared(
  ...args: Parameters<FederationKernel['registerShared']>
): ReturnType<FederationKernel['registerShared']> {
  return requireInstance().registerShared(...args);
}
