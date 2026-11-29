import {
  getInstance,
  loadRemote,
  loadShare,
  loadShareSync,
} from '@module-federation/runtime';

const registry = {};
const loading = {};
// shared modules whose async load handed out a placeholder that isn't filled yet
const pendingShared = new Set();

const earlyModuleTest = __EARLY_MODULE_TEST__;

function cloneModule(module, target) {
  for (const key of Object.getOwnPropertyNames(module)) {
    const descriptor = Object.getOwnPropertyDescriptor(module, key);
    Object.defineProperty(target, key, descriptor);
  }
}

function startLoading(id, load) {
  if (loading[id]) {
    return loading[id];
  }

  let resolveLoad;
  let rejectLoad;
  const promise = new Promise((resolve, reject) => {
    resolveLoad = resolve;
    rejectLoad = reject;
  });
  // Runtime hooks can reenter the registry synchronously. Publish the attempt
  // before invoking them, without deferring shared-provider registration.
  loading[id] = promise;
  void (async () => {
    try {
      await load();
      resolveLoad();
    } catch (error) {
      // A synchronous load may already have replaced this attempt with a
      // successful result. Its provider and placeholder must stay registered.
      if (loading[id] === promise) {
        delete loading[id];
        pendingShared.delete(id);
      }
      rejectLoad(error);
    }
  })();
  return promise;
}

export async function loadAndGetShared(id) {
  await loadSharedToRegistry(id);
  return getModuleFromRegistry(id);
}

export async function loadAndGetRemote(id) {
  await loadRemoteToRegistry(id);
  return getModuleFromRegistry(id);
}

export async function loadRemoteToRegistry(id) {
  await startLoading(id, async () => {
    // A previous attempt may have exported this placeholder before it failed.
    // Fill the same object on retry so existing imports and cycles see it.
    const registeredModule = (registry[id] ??= {});
    const remoteModule = await loadRemote(id);
    cloneModule(remoteModule, registeredModule);
  });
}

export function loadSharedToRegistry(id) {
  if (earlyModuleTest.test(id)) {
    return loadSharedToRegistrySync(id);
  }
  return loadSharedToRegistryAsync(id);
}

export async function loadSharedToRegistryAsync(id) {
  await startLoading(id, async () => {
    const registeredModule = (registry[id] ??= {});
    pendingShared.add(id);
    const factory = await loadShare(id);
    // a synchronous require may have loaded it in the meantime
    if (!pendingShared.has(id)) {
      return;
    }
    const module = factory();
    // A require cycle can also finish it while the factory is running.
    if (!pendingShared.has(id)) {
      return;
    }
    cloneModule(module, registeredModule);
    pendingShared.delete(id);
  });
}

export function loadSharedToRegistrySync(id) {
  if (loading[id]) {
    return;
  }
  loading[id] = loadShareSync(id);
  registry[id] = loading[id]();
}

// Whether loading a shared module synchronously gives the provider that its
// async load gives. This container has to provide the module synchronously,
// which it does when it shares it eagerly. And every provider registered for
// it has to be eager, or loaded already: the async load can select one that
// is neither, while a synchronous load can only fall back to this
// container's copy, and a singleton would then have two instances.
function canLoadSharedSync(id) {
  const instance = getInstance();
  const shared = instance?.options.shared[id];
  if (!shared?.some(({ shareConfig }) => shareConfig?.eager)) {
    return false;
  }
  return shared.every(({ scope }) =>
    scope.every((scopeName) =>
      Object.values(instance.shareScopeMap[scopeName]?.[id] ?? {}).every(
        (provider) => provider.lib || provider.shareConfig?.eager,
      ),
    ),
  );
}

// Only react and react-native load synchronously, but the host entry, or
// another shared module, can require any eager shared module before its async
// load finishes. This loads it then, instead of leaving the empty placeholder.
export function loadPendingSharedToRegistrySync(id) {
  if (!pendingShared.has(id) || !canLoadSharedSync(id)) {
    return;
  }
  // the flag is cleared once the module is cloned, so a module that throws
  // while it loads isn't taken as loaded, and its async load fails as well
  const module = loadShareSync(id)();
  if (!pendingShared.has(id)) {
    return;
  }
  cloneModule(module, registry[id]);
  pendingShared.delete(id);
  // Existing waiters still observe their async attempt, including its errors.
  // Later callers can reuse this success even if that older attempt rejects.
  loading[id] = Promise.resolve();
}

export function getModuleFromRegistry(id) {
  const module = registry[id];

  if (!module) {
    throw new Error(`Module ${id} not found in registry`);
  }

  return module;
}
