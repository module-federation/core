import {
  ModuleFederation,
  type UserOptions,
  getGlobalFederationConstructor,
  setGlobalFederationConstructor,
} from '@module-federation/runtime-core';
import { createInstance as createInstanceWith, initInstance } from './instance';
import { getInstance as getComposedInstance } from './api';
import {
  assertRuntimeCapabilities,
  constructWithExternalRuntimeValidation,
} from './external-runtime';

export {
  loadRemote,
  loadShare,
  loadShareSync,
  preloadRemote,
  registerRemotes,
  registerPlugins,
  registerShared,
} from './api';

export {
  loadScript,
  loadScriptNode,
  Module,
  getRemoteEntry,
  getRemoteInfo,
  satisfy,
  registerGlobalPlugins,
  type ModuleFederationRuntimePlugin,
  type RuntimePluginHooks,
  type Federation,
} from '@module-federation/runtime-core';

export { ModuleFederation };

const constructWithDebugOverride = (options: UserOptions): ModuleFederation => {
  return constructWithExternalRuntimeValidation(
    () => new (getGlobalFederationConstructor() || ModuleFederation)(options),
  );
};

export function createInstance(options: UserOptions): ModuleFederation {
  return createInstanceWith(options, constructWithDebugOverride);
}

export function init(options: UserOptions): ModuleFederation {
  return initInstance(options, constructWithDebugOverride, (instance) =>
    assertRuntimeCapabilities(instance, options),
  );
}

export function getInstance(): ModuleFederation | null;
export function getInstance(
  finder: (instance: ModuleFederation) => boolean,
): ModuleFederation | null;
export function getInstance(finder?: (instance: ModuleFederation) => boolean) {
  return (
    finder
      ? getComposedInstance((instance) => finder(instance as ModuleFederation))
      : getComposedInstance()
  ) as ModuleFederation | null;
}

// Inject for debug
setGlobalFederationConstructor(ModuleFederation);
