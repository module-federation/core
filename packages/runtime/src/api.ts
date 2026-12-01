import {
  assert,
  CurrentGlobal,
  type FederationKernel,
} from '@module-federation/runtime-core/kernel';
import { runtimeDescMap, RUNTIME_009 } from '@module-federation/error-codes';
import { bundleInstance } from './instance';

/** Access the initialized instance without importing the full runtime constructor. */
export function getInstance(): FederationKernel | null;
export function getInstance(
  finder: (instance: FederationKernel) => boolean,
): FederationKernel | null;
export function getInstance(finder?: (instance: FederationKernel) => boolean) {
  return finder
    ? CurrentGlobal.__FEDERATION__.__INSTANCES__.find(finder) || null
    : bundleInstance;
}

export function loadRemote<T>(
  ...args: Parameters<FederationKernel['loadRemote']>
): Promise<T | null> {
  assert(bundleInstance, RUNTIME_009, runtimeDescMap);
  return bundleInstance.loadRemote<T>(...args);
}

export function loadShare<T>(
  ...args: Parameters<FederationKernel['loadShare']>
): Promise<false | (() => T | undefined)> {
  assert(bundleInstance, RUNTIME_009, runtimeDescMap);
  return bundleInstance.loadShare<T>(...args);
}

export function loadShareSync<T>(
  ...args: Parameters<FederationKernel['loadShareSync']>
): () => T | never {
  assert(bundleInstance, RUNTIME_009, runtimeDescMap);
  return bundleInstance.loadShareSync<T>(...args);
}

export function preloadRemote(
  ...args: Parameters<FederationKernel['preloadRemote']>
): ReturnType<FederationKernel['preloadRemote']> {
  assert(bundleInstance, RUNTIME_009, runtimeDescMap);
  return bundleInstance.preloadRemote(...args);
}

export function registerRemotes(
  ...args: Parameters<FederationKernel['registerRemotes']>
): ReturnType<FederationKernel['registerRemotes']> {
  assert(bundleInstance, RUNTIME_009, runtimeDescMap);
  return bundleInstance.registerRemotes(...args);
}

export function registerPlugins(
  ...args: Parameters<FederationKernel['registerPlugins']>
): ReturnType<FederationKernel['registerPlugins']> {
  assert(bundleInstance, RUNTIME_009, runtimeDescMap);
  return bundleInstance.registerPlugins(...args);
}

export function registerShared(
  ...args: Parameters<FederationKernel['registerShared']>
): ReturnType<FederationKernel['registerShared']> {
  assert(bundleInstance, RUNTIME_009, runtimeDescMap);
  return bundleInstance.registerShared(...args);
}
