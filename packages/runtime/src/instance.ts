import {
  CurrentGlobal,
  setGlobalFederationInstance,
  type ModuleFederation,
  type UserOptions,
} from '@module-federation/runtime-core/kernel';

// injected by bundler, so it can not use runtime-core stuff
export function getBuilderId(): string {
  //@ts-ignore
  return typeof FEDERATION_BUILD_IDENTIFIER !== 'undefined'
    ? //@ts-ignore
      FEDERATION_BUILD_IDENTIFIER
    : '';
}

export function getGlobalFederationInstance(
  name: string,
  version: string | undefined,
  preferred?: ModuleFederation | null,
): ModuleFederation | undefined {
  const buildId = getBuilderId();
  return [preferred, ...CurrentGlobal.__FEDERATION__.__INSTANCES__].find(
    (GMInstance): GMInstance is ModuleFederation => {
      if (!GMInstance) {
        return false;
      }
      if (buildId && GMInstance.options.id === buildId) {
        return true;
      }
      return (
        GMInstance.options.name === name &&
        (GMInstance.options.version || '') === (version || '')
      );
    },
  );
}

let bundleInstance: ModuleFederation | null = null;

export function getBundleInstance() {
  if (
    bundleInstance &&
    !CurrentGlobal.__FEDERATION__.__INSTANCES__.includes(bundleInstance)
  ) {
    bundleInstance = null;
  }
  return bundleInstance;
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
    return (bundleInstance = createInstance(normalizedOptions, construct));
  }
  validate?.(instance);
  instance.initOptions(normalizedOptions);
  // A public lookup must not redirect an already initialized bundle.
  if (selectOnReuse || !bundleInstance) bundleInstance = instance;
  return instance as T;
}
