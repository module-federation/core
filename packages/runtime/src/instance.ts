import {
  CurrentGlobal,
  setGlobalFederationInstance,
  type ModuleFederation,
  type UserOptions,
} from '@module-federation/runtime-core/kernel';

export function getGlobalFederationInstance(
  name: string,
  version: string | undefined,
  preferred?: ModuleFederation | null,
): ModuleFederation | undefined {
  return [preferred, ...CurrentGlobal.__FEDERATION__.__INSTANCES__].find(
    (GMInstance): GMInstance is ModuleFederation => {
      if (!GMInstance) {
        return false;
      }
      return (
        GMInstance.options.name === name &&
        (GMInstance.options.version || '') === (version || '')
      );
    },
  );
}

// A reset replaces the registry. Retiring one remote only mutates it.
const selections = new WeakMap<ModuleFederation[], ModuleFederation>();

export function getBundleInstance() {
  return selections.get(CurrentGlobal.__FEDERATION__.__INSTANCES__) ?? null;
}

export function createInstance<T extends ModuleFederation>(
  options: UserOptions,
  construct: (options: UserOptions) => T,
): T {
  const instance = construct({
    id: `${options.name}@${options.version || Date.now()}`,
    ...options,
  });
  setGlobalFederationInstance(instance);
  return instance;
}

export function initInstance<T extends ModuleFederation>(
  options: UserOptions,
  construct: (options: UserOptions) => T,
  validate?: (instance: ModuleFederation) => void,
  selectOnReuse = false,
): T {
  const instance = getGlobalFederationInstance(
    options.name,
    options.version,
    getBundleInstance(),
  );
  const normalizedOptions = { ...options, id: options.id || '' };
  if (!instance) {
    const created = createInstance(normalizedOptions, construct);
    selections.set(CurrentGlobal.__FEDERATION__.__INSTANCES__, created);
    return created;
  }
  validate?.(instance);
  instance.initOptions(normalizedOptions);
  // A public lookup must not redirect an already initialized bundle.
  if (selectOnReuse || !getBundleInstance()) {
    selections.set(CurrentGlobal.__FEDERATION__.__INSTANCES__, instance);
  }
  return instance as T;
}
