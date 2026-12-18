import type { ModuleFederation } from './index';
import type { EntryCacheState } from './utils/load';
import {
  RemoteEntryExports,
  GlobalShareScopeMap,
  Remote,
  Optional,
} from './type';
import { getFMId } from './utils/tool';
import {
  GlobalModuleInfo,
  ModuleInfo,
  isDebugMode,
} from '@module-federation/sdk/core';
import { warn, error } from './utils/logger';
import { ModuleFederationRuntimePlugin } from './type/plugin';

export interface Federation {
  __GLOBAL_PLUGIN__: Array<ModuleFederationRuntimePlugin>;
  __DEBUG_CONSTRUCTOR_VERSION__?: string;
  moduleInfo: GlobalModuleInfo;
  __DEBUG_CONSTRUCTOR__?: typeof ModuleFederation;
  __INSTANCES__: Array<ModuleFederation>;
  __SHARE__: GlobalShareScopeMap;
  __MANIFEST_LOADING__: Record<string, Promise<ModuleInfo>>;
  __PRELOADED_MAP__: Map<string, boolean>;
  __PRELOADED_ASSETS__: Set<string>;
}

const MAX_PRELOADED_ASSETS = 2000;
export const CurrentGlobal =
  typeof globalThis === 'object' ? globalThis : window;
export const nativeGlobal: typeof global = (() => {
  try {
    // get real window (incase of sandbox)
    return document.defaultView;
  } catch {
    // node env
    return CurrentGlobal;
  }
})() as typeof global;

export const Global = nativeGlobal;

declare global {
  // eslint-disable-next-line no-var
  var __FEDERATION__: Federation,
    __VMOK__: Federation,
    // eslint-disable-next-line no-var
    __GLOBAL_LOADING_REMOTE_ENTRY__: Record<
      string,
      undefined | Promise<RemoteEntryExports | void>
    >;
}

function definePropertyGlobalVal(
  target: typeof CurrentGlobal,
  key: string,
  val: any,
) {
  Object.defineProperty(target, key, {
    value: val,
    configurable: false,
    writable: true,
  });
}

function includeOwnProperty(target: typeof CurrentGlobal, key: string) {
  return Object.hasOwnProperty.call(target, key);
}

// This section is to prevent encapsulation by certain microfrontend frameworks. Due to reuse policies, sandbox escapes.
// The sandbox in the microfrontend does not replicate the value of 'configurable'.
// If there is no loading content on the global object, this section defines the loading object.
if (!includeOwnProperty(CurrentGlobal, '__GLOBAL_LOADING_REMOTE_ENTRY__')) {
  definePropertyGlobalVal(CurrentGlobal, '__GLOBAL_LOADING_REMOTE_ENTRY__', {});
}

export const ENTRY_CACHE_STATE = Symbol.for('module-federation.entry-cache/3');
export const globalLoading: typeof CurrentGlobal.__GLOBAL_LOADING_REMOTE_ENTRY__ & {
  [ENTRY_CACHE_STATE]?: EntryCacheState;
} = CurrentGlobal.__GLOBAL_LOADING_REMOTE_ENTRY__;

function getFederation(target: typeof CurrentGlobal): Federation {
  return target.__FEDERATION__;
}

function setGlobalDefaultVal(target: typeof CurrentGlobal) {
  if (
    includeOwnProperty(target, '__VMOK__') &&
    !includeOwnProperty(target, '__FEDERATION__')
  ) {
    definePropertyGlobalVal(target, '__FEDERATION__', target.__VMOK__);
  }

  if (!includeOwnProperty(target, '__FEDERATION__')) {
    definePropertyGlobalVal(target, '__FEDERATION__', {
      __GLOBAL_PLUGIN__: [],
      __INSTANCES__: [],
      moduleInfo: {},
      __SHARE__: {},
      __MANIFEST_LOADING__: {},
      __PRELOADED_MAP__: new Map(),
      __PRELOADED_ASSETS__: new Set(),
    });

    definePropertyGlobalVal(target, '__VMOK__', getFederation(target));
  }

  getFederation(target).__GLOBAL_PLUGIN__ ??= [];
  getFederation(target).__INSTANCES__ ??= [];
  getFederation(target).moduleInfo ??= {};
  getFederation(target).__SHARE__ ??= {};
  getFederation(target).__MANIFEST_LOADING__ ??= {};
  getFederation(target).__PRELOADED_MAP__ ??= new Map();
  getFederation(target).__PRELOADED_ASSETS__ ??= new Set();
}

setGlobalDefaultVal(CurrentGlobal);
setGlobalDefaultVal(nativeGlobal);

export function resetFederationGlobalInfo(): void {
  getFederation(CurrentGlobal).__GLOBAL_PLUGIN__ = [];
  getFederation(CurrentGlobal).__INSTANCES__ = [];
  getFederation(CurrentGlobal).moduleInfo = {};
  getFederation(CurrentGlobal).__SHARE__ = {};
  getFederation(CurrentGlobal).__MANIFEST_LOADING__ = {};
  getFederation(CurrentGlobal).__PRELOADED_ASSETS__.clear();

  const entryCache = globalLoading[ENTRY_CACHE_STATE];
  if (entryCache) {
    entryCache.privateCaches = new WeakMap();
    entryCache.evaluators = new WeakMap();
  }
  Object.keys(globalLoading).forEach((key) => {
    delete globalLoading[key];
  });
}

export function setGlobalFederationInstance(
  FederationInstance: ModuleFederation,
): void {
  getFederation(CurrentGlobal).__INSTANCES__.push(FederationInstance);
}

export function getGlobalFederationConstructor():
  | typeof ModuleFederation
  | undefined {
  return getFederation(CurrentGlobal).__DEBUG_CONSTRUCTOR__;
}

export function setGlobalFederationConstructor(
  FederationConstructor: typeof ModuleFederation | undefined,
  isDebug = isDebugMode(),
): void {
  if (isDebug) {
    getFederation(CurrentGlobal).__DEBUG_CONSTRUCTOR__ = FederationConstructor;
    getFederation(CurrentGlobal).__DEBUG_CONSTRUCTOR_VERSION__ = __VERSION__;
  }
}

export function getInfoWithoutType<T extends object>(
  target: T,
  key: keyof T,
): { value: T[keyof T] | undefined; key: string } {
  if (typeof key === 'string') {
    const keyRes = target[key];
    if (keyRes) {
      return {
        value: target[key],
        key: key as string,
      };
    } else {
      const targetKeys = Object.keys(target);
      for (const targetKey of targetKeys) {
        const [targetTypeOrName, _] = targetKey.split(':');
        const nKey = `${targetTypeOrName}:${key}` as unknown as keyof T;
        const typeWithKeyRes = target[nKey];
        if (typeWithKeyRes) {
          return {
            value: typeWithKeyRes,
            key: nKey as string,
          };
        }
      }
      return {
        value: undefined,
        key: key as string,
      };
    }
  } else {
    error(
      `getInfoWithoutType: "key" must be a string, got ${typeof key} (${JSON.stringify(key)}).`,
    );
  }
}

export const getGlobalSnapshot = (): GlobalModuleInfo =>
  getFederation(nativeGlobal).moduleInfo;

export const getTargetSnapshotInfoByModuleInfo = (
  moduleInfo: Optional<Remote, 'alias'>,
  snapshot: GlobalModuleInfo,
): GlobalModuleInfo[string] | undefined => {
  // Check if the remote is included in the hostSnapshot
  const moduleKey = getFMId(moduleInfo);
  const getModuleInfo = getInfoWithoutType(snapshot, moduleKey).value;

  // The remoteSnapshot might not include a version
  if (
    getModuleInfo &&
    !getModuleInfo.version &&
    'version' in moduleInfo &&
    moduleInfo['version']
  ) {
    getModuleInfo.version = moduleInfo['version'];
  }

  if (getModuleInfo) {
    return getModuleInfo;
  }

  // If the remote is not included in the hostSnapshot, deploy a micro app snapshot
  if ('version' in moduleInfo && moduleInfo['version']) {
    const { version, ...resModuleInfo } = moduleInfo;
    const moduleKeyWithoutVersion = getFMId(resModuleInfo);
    const getModuleInfoWithoutVersion = getInfoWithoutType(
      getFederation(nativeGlobal).moduleInfo,
      moduleKeyWithoutVersion,
    ).value;

    if (getModuleInfoWithoutVersion?.version === version) {
      return getModuleInfoWithoutVersion;
    }
  }

  return;
};

export const getGlobalSnapshotInfoByModuleInfo = (
  moduleInfo: Optional<Remote, 'alias'>,
): GlobalModuleInfo[string] | undefined =>
  getTargetSnapshotInfoByModuleInfo(
    moduleInfo,
    getFederation(nativeGlobal).moduleInfo,
  );

export const setGlobalSnapshotInfoByModuleInfo = (
  remoteInfo: Remote,
  moduleDetailInfo: GlobalModuleInfo[string],
): GlobalModuleInfo => {
  const moduleKey = getFMId(remoteInfo);
  getFederation(nativeGlobal).moduleInfo[moduleKey] = moduleDetailInfo;
  return getFederation(nativeGlobal).moduleInfo;
};

export const addGlobalSnapshot = (
  moduleInfos: GlobalModuleInfo,
): (() => void) => {
  getFederation(nativeGlobal).moduleInfo = {
    ...getFederation(nativeGlobal).moduleInfo,
    ...moduleInfos,
  };
  return () => {
    const keys = Object.keys(moduleInfos);
    for (const key of keys) {
      delete getFederation(nativeGlobal).moduleInfo[key];
    }
  };
};

export const getRemoteEntryExports = (
  name: string,
  globalName: string | undefined,
): {
  remoteEntryKey: string;
  entryExports: RemoteEntryExports | undefined;
} => {
  const remoteEntryKey = globalName || `__FEDERATION_${name}:custom__`;
  const entryExports = (CurrentGlobal as any)[remoteEntryKey];
  return {
    remoteEntryKey,
    entryExports,
  };
};

// This function is used to register global plugins.
// It iterates over the provided plugins and checks if they are already registered.
// If a plugin is not registered, it is added to the global plugins.
// If a plugin is already registered, a warning message is logged.
export const registerGlobalPlugins = (
  plugins: Array<ModuleFederationRuntimePlugin>,
): void => {
  const { __GLOBAL_PLUGIN__ } = getFederation(nativeGlobal);

  plugins.forEach((plugin) => {
    if (__GLOBAL_PLUGIN__.findIndex((p) => p.name === plugin.name) === -1) {
      __GLOBAL_PLUGIN__.push(plugin);
    } else {
      warn(`The plugin ${plugin.name} has been registered.`);
    }
  });
};

export const getGlobalHostPlugins = (): Array<ModuleFederationRuntimePlugin> =>
  getFederation(nativeGlobal).__GLOBAL_PLUGIN__;

export const getPreloaded = (id: string) =>
  getFederation(CurrentGlobal).__PRELOADED_MAP__.get(id);

export const setPreloaded = (id: string) =>
  getFederation(CurrentGlobal).__PRELOADED_MAP__.set(id, true);

export const getPreloadedAsset = (url: string) =>
  getFederation(CurrentGlobal).__PRELOADED_ASSETS__.has(url);

export const setPreloadedAsset = (url: string): void => {
  const preloadedAssets = getFederation(CurrentGlobal).__PRELOADED_ASSETS__;
  preloadedAssets.add(url);

  if (preloadedAssets.size > MAX_PRELOADED_ASSETS) {
    const oldestUrl = preloadedAssets.values().next().value;
    if (oldestUrl !== undefined) {
      preloadedAssets.delete(oldestUrl);
    }
  }
};

export function getGlobalShareScope(): GlobalShareScopeMap {
  return getFederation(Global).__SHARE__;
}
