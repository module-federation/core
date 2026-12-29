import { DEFAULT_SCOPE } from '../constant';
import { TreeShakingStatus } from '@module-federation/sdk';
import { Global, Federation } from '../global';
import {
  GlobalShareScopeMap,
  Shared,
  ShareArgs,
  ShareInfos,
  ShareScopeMap,
  LoadShareExtraOptions,
  UserOptions,
  Options,
  ShareStrategy,
  TreeShakingArgs,
  SharedGetter,
  SharedLoadContext,
} from '../type';
import { warn, error } from './logger';
import { satisfy } from './semver';
import { SyncWaterfallHook } from './hooks';
import { addUniqueItem, arrayOptions } from './tool';

type SharedVersions = ShareScopeMap[string][string];
const LAYERED_SHARES = Symbol.for('module-federation.share-scope.layers');
type LayeredShareScope = ShareScopeMap[string] & {
  [LAYERED_SHARES]?: Map<string, Map<string, SharedVersions>>;
};

export function getOwnEntry<T>(entries: Record<string, T>, key: string) {
  return Object.prototype.hasOwnProperty.call(entries, key)
    ? entries[key]
    : undefined;
}

export function defineEntry<T>(
  entries: Record<string, T>,
  key: string,
  value: T,
) {
  Object.defineProperty(entries, key, {
    value,
    enumerable: true,
    configurable: true,
    writable: true,
  });
  return value;
}

// Share scopes are exchanged by reference. Keep ordinary version entries
// unchanged for older runtimes; layered-only packages must not create empty
// enumerable package entries that those runtimes mistake for a provider.
export function getSharedVersions(
  scope: ShareScopeMap[string] | undefined,
  pkgName: string,
  layer?: string | null,
  create = false,
): SharedVersions | undefined {
  if (!scope) return;
  if (layer == null) {
    return (
      getOwnEntry(scope, pkgName) ??
      (create ? defineEntry(scope, pkgName, {}) : undefined)
    );
  }
  const layeredScope = scope as LayeredShareScope;
  let packages = layeredScope[LAYERED_SHARES];
  if (!packages && create) {
    packages = new Map();
    Object.defineProperty(scope, LAYERED_SHARES, {
      value: packages,
      configurable: true,
    });
  }
  let layers = packages?.get(pkgName);
  if (!layers && create) {
    layers = new Map();
    packages!.set(pkgName, layers);
  }
  let versions = layers?.get(layer);
  if (!versions && create) {
    versions = {};
    layers!.set(layer, versions);
  }
  return versions;
}

export function getAllSharedVersions(scope: ShareScopeMap[string]) {
  const entries = Object.entries(scope).map(([pkgName, versions]) => ({
    pkgName,
    layer: undefined as string | undefined,
    versions,
  }));
  for (const [pkgName, layers] of (scope as LayeredShareScope)[
    LAYERED_SHARES
  ] || []) {
    for (const [layer, versions] of layers)
      entries.push({ pkgName, layer, versions });
  }
  return entries;
}

export function removeSharedVersion(
  scope: ShareScopeMap[string],
  pkgName: string,
  layer: string | undefined,
  version: string,
) {
  const versions = getSharedVersions(scope, pkgName, layer);
  if (!versions) return;
  delete versions[version];
  if (Object.keys(versions).length) return;
  if (layer === undefined) {
    delete scope[pkgName];
    return;
  }
  const layeredScope = scope as LayeredShareScope;
  const packages = layeredScope[LAYERED_SHARES];
  const layers = packages?.get(pkgName);
  layers?.delete(layer);
  if (!layers?.size) packages?.delete(pkgName);
  if (!packages?.size) delete layeredScope[LAYERED_SHARES];
}

function formatShare(
  shareArgs: ShareArgs,
  from: string,
  name: string,
  shareStrategy?: ShareStrategy,
): Shared {
  let get: Shared['get'];
  if ('get' in shareArgs) {
    // eslint-disable-next-line prefer-destructuring
    get = shareArgs.get;
  } else if ('lib' in shareArgs) {
    get = () => Promise.resolve(shareArgs.lib);
  } else {
    get = () =>
      Promise.resolve(() => {
        error(
          `Cannot get shared "${name}" from "${from}": neither "get" nor "lib" is provided in the share config.`,
        );
      });
  }

  if (shareArgs.shareConfig?.eager && shareArgs.treeShaking?.mode) {
    error(
      `Invalid shared config for "${name}" from "${from}": cannot use both "eager: true" and "treeShaking.mode" simultaneously. Choose one strategy.`,
    );
  }

  return {
    deps: [],
    useIn: [],
    from,
    loading: null,
    ...shareArgs,
    shareConfig: {
      requiredVersion: `^${shareArgs.version}`,
      singleton: false,
      eager: false,
      strictVersion: false,
      ...shareArgs.shareConfig,
    },
    get,
    loaded: shareArgs?.loaded || 'lib' in shareArgs ? true : undefined,
    version: shareArgs.version ?? '0',
    scope: Array.isArray(shareArgs.scope)
      ? shareArgs.scope
      : [shareArgs.scope ?? 'default'],
    strategy: (shareArgs.strategy ?? shareStrategy) || 'version-first',
    treeShaking: shareArgs.treeShaking
      ? {
          ...shareArgs.treeShaking,
          mode: shareArgs.treeShaking.mode ?? 'server-calc',
          status: shareArgs.treeShaking.status ?? TreeShakingStatus.UNKNOWN,
          useIn: [],
        }
      : undefined,
  };
}

export function formatShareConfigs(
  prevOptions: Options,
  newOptions: UserOptions,
) {
  const shareArgs = newOptions.shared || {};
  const from = newOptions.name;

  const newShareInfos: ShareInfos = {};
  for (const [pkgName, args] of Object.entries(shareArgs)) {
    defineEntry(
      newShareInfos,
      pkgName,
      arrayOptions(args).map((shareConfig) =>
        formatShare(shareConfig, from, pkgName, newOptions.shareStrategy),
      ),
    );
  }

  const allShareInfos = {
    ...prevOptions.shared,
  };

  Object.keys(newShareInfos).forEach((shareKey) => {
    if (!getOwnEntry(allShareInfos, shareKey)) {
      defineEntry(allShareInfos, shareKey, newShareInfos[shareKey]);
    } else {
      newShareInfos[shareKey].forEach((newUserSharedOptions) => {
        const isSameVersion = allShareInfos[shareKey].find(
          (sharedVal) =>
            sharedVal.version === newUserSharedOptions.version &&
            (sharedVal.shareConfig.layer ?? undefined) ===
              (newUserSharedOptions.shareConfig.layer ?? undefined),
        );
        if (!isSameVersion) {
          allShareInfos[shareKey].push(newUserSharedOptions);
        }
      });
    }
  });
  return { allShareInfos, newShareInfos };
}

export function shouldUseTreeShaking(
  treeShaking?: TreeShakingArgs,
  usedExports?: string[],
) {
  if (!treeShaking) {
    return false;
  }
  const { status, mode } = treeShaking;
  if (status === TreeShakingStatus.NO_USE) {
    return false;
  }

  if (status === TreeShakingStatus.CALCULATED) {
    return true;
  }

  if (mode === 'runtime-infer') {
    if (!usedExports) {
      return true;
    }
    return isMatchUsedExports(treeShaking, usedExports);
  }

  return false;
}

/**
 * compare version a and b, return true if a is less than b
 */
export function versionLt(a: string, b: string): boolean {
  const transformInvalidVersion = (version: string) => {
    const isNumberVersion = !Number.isNaN(Number(version));
    if (isNumberVersion) {
      const splitArr = version.split('.');
      let validVersion = version;
      for (let i = 0; i < 3 - splitArr.length; i++) {
        validVersion += '.0';
      }
      return validVersion;
    }
    return version;
  };
  if (satisfy(transformInvalidVersion(a), `<=${transformInvalidVersion(b)}`)) {
    return true;
  } else {
    return false;
  }
}

export const findVersion = (
  shareVersionMap: ShareScopeMap[string][string],
  cb?: (prev: string, cur: string) => boolean,
): string => {
  const callback =
    cb ||
    function (prev: string, cur: string): boolean {
      return versionLt(prev, cur);
    };

  return Object.keys(shareVersionMap).reduce((prev: number | string, cur) => {
    if (!prev) {
      return cur;
    }
    if (callback(prev as string, cur)) {
      return cur;
    }

    // default version is '0' https://github.com/webpack/webpack/blob/main/lib/sharing/ProvideSharedModule.js#L136
    if (prev === '0') {
      return cur;
    }

    return prev;
  }, 0) as string;
};

export const isLoaded = (shared: {
  loading?: null | Promise<any>;
  loaded?: boolean;
  lib?: () => unknown;
}) => {
  return Boolean(shared.loaded) || typeof shared.lib === 'function';
};

const isLoading = (shared: {
  loading?: null | Promise<any>;
  loaded?: boolean;
  lib?: () => unknown;
}) => {
  return Boolean(shared.loading);
};

const isMatchUsedExports = (
  treeShaking?: TreeShakingArgs,
  usedExports?: string[],
) => {
  if (!treeShaking || !usedExports) {
    return false;
  }

  const { usedExports: treeShakingUsedExports } = treeShaking;

  if (!treeShakingUsedExports) {
    return false;
  }

  if (usedExports.every((e) => treeShakingUsedExports.includes(e))) {
    return true;
  }

  return false;
};

function findSingletonVersionOrderByVersion(
  versions: SharedVersions,
  treeShaking?: TreeShakingArgs,
): {
  version: string;
  useTreesShaking: boolean;
} {
  let version = '';
  let useTreesShaking = shouldUseTreeShaking(treeShaking);
  // return false means use prev version
  const callback = function (prev: string, cur: string): boolean {
    if (useTreesShaking) {
      if (!versions[prev].treeShaking) {
        return true;
      }
      if (!versions[cur].treeShaking) {
        return false;
      }
      if (isLoaded(versions[prev].treeShaking)) {
        return false;
      }
      if (isLoaded(versions[cur].treeShaking)) {
        return true;
      }
      return versionLt(prev, cur);
    }
    if (isLoaded(versions[prev])) {
      return false;
    }
    if (isLoaded(versions[cur])) {
      return true;
    }
    return versionLt(prev, cur);
  };

  if (useTreesShaking) {
    version = findVersion(versions, callback);
    if (version) {
      return {
        version,
        useTreesShaking,
      };
    }
    useTreesShaking = false;
  }

  return {
    version: findVersion(versions, callback),
    useTreesShaking,
  };
}

const isLoadingOrLoaded = (shared: {
  loading?: null | Promise<any>;
  loaded?: boolean;
  lib?: () => unknown;
}) => {
  return isLoaded(shared) || isLoading(shared);
};

function findSingletonVersionOrderByLoaded(
  versions: SharedVersions,
  treeShaking?: TreeShakingArgs,
): {
  version: string;
  useTreesShaking: boolean;
} {
  let version = '';
  let useTreesShaking = shouldUseTreeShaking(treeShaking);

  // return false means use prev version
  const callback = function (prev: string, cur: string): boolean {
    if (useTreesShaking) {
      if (!versions[prev].treeShaking) {
        return true;
      }
      if (!versions[cur].treeShaking) {
        return false;
      }
      if (isLoadingOrLoaded(versions[cur].treeShaking)) {
        if (isLoadingOrLoaded(versions[prev].treeShaking)) {
          return Boolean(versionLt(prev, cur));
        } else {
          return true;
        }
      }
      if (isLoadingOrLoaded(versions[prev].treeShaking)) {
        return false;
      }
    }

    if (isLoadingOrLoaded(versions[cur])) {
      if (isLoadingOrLoaded(versions[prev])) {
        return Boolean(versionLt(prev, cur));
      } else {
        return true;
      }
    }
    if (isLoadingOrLoaded(versions[prev])) {
      return false;
    }
    return versionLt(prev, cur);
  };

  if (useTreesShaking) {
    version = findVersion(versions, callback);
    if (version) {
      return {
        version,
        useTreesShaking,
      };
    }
    useTreesShaking = false;
  }

  return {
    version: findVersion(versions, callback),
    useTreesShaking,
  };
}

function getFindShareFunction(strategy: Shared['strategy']) {
  if (strategy === 'loaded-first') {
    return findSingletonVersionOrderByLoaded;
  }
  return findSingletonVersionOrderByVersion;
}

export function getRegisteredShare(
  localShareScopeMap: ShareScopeMap,
  pkgName: string,
  shareInfo: Shared,
  resolveShare: SyncWaterfallHook<{
    shareScopeMap: ShareScopeMap;
    scope: string;
    pkgName: string;
    version: string;
    shareInfo: Shared;
    GlobalFederation: Federation;
    resolver: () => { shared: Shared; useTreesShaking: boolean } | undefined;
    loadContext?: SharedLoadContext;
  }>,
  loadContext?: SharedLoadContext,
): { shared: Shared; useTreesShaking: boolean } | void {
  if (!localShareScopeMap) {
    return;
  }
  const {
    shareConfig,
    scope = DEFAULT_SCOPE,
    strategy,
    treeShaking,
  } = shareInfo;
  const scopes = Array.isArray(scope) ? scope : [scope];

  for (const sc of scopes) {
    const layer = shareConfig?.layer;
    const scope = getOwnEntry(localShareScopeMap, sc);
    const exactVersions = getSharedVersions(scope, pkgName, layer);
    const versions =
      exactVersions && Object.keys(exactVersions).length
        ? exactVersions
        : layer != null
          ? getSharedVersions(scope, pkgName)
          : exactVersions;
    if (shareConfig && versions && Object.keys(versions).length) {
      const { requiredVersion } = shareConfig;
      const findShareFunction = getFindShareFunction(strategy);
      const { version: maxOrSingletonVersion, useTreesShaking } =
        findShareFunction(versions, treeShaking);

      const defaultResolver = () => {
        const versions = params.shareScopeMap[sc][pkgName];
        const shared = versions[maxOrSingletonVersion];
        if (shareConfig.singleton) {
          if (
            typeof requiredVersion === 'string' &&
            !satisfy(maxOrSingletonVersion, requiredVersion)
          ) {
            const msg = `Version ${maxOrSingletonVersion} from ${
              maxOrSingletonVersion && shared.from
            } of shared singleton module ${pkgName} does not satisfy the requirement of ${
              shareInfo.from
            } which needs ${requiredVersion})`;

            if (shareConfig.strictVersion) {
              error(msg);
            } else {
              warn(msg);
            }
          }
          return {
            shared,
            useTreesShaking,
          };
        } else {
          if (requiredVersion === false || requiredVersion === '*') {
            return {
              shared,
              useTreesShaking,
            };
          }
          if (satisfy(maxOrSingletonVersion, requiredVersion)) {
            return {
              shared,
              useTreesShaking,
            };
          }

          const _usedTreeShaking = shouldUseTreeShaking(treeShaking);
          if (_usedTreeShaking) {
            const matchingTreeShakingVersions: SharedVersions = {};
            for (const [versionKey, versionValue] of Object.entries(versions)) {
              if (
                !shouldUseTreeShaking(
                  versionValue.treeShaking,
                  treeShaking?.usedExports,
                )
              ) {
                continue;
              }

              if (satisfy(versionKey, requiredVersion)) {
                matchingTreeShakingVersions[versionKey] = versionValue;
              }
            }
            if (Object.keys(matchingTreeShakingVersions).length) {
              const { version: bestVersion } = findShareFunction(
                matchingTreeShakingVersions,
                treeShaking,
              );
              return {
                shared: matchingTreeShakingVersions[bestVersion],
                useTreesShaking: _usedTreeShaking,
              };
            }
          }
          const matchingVersions: SharedVersions = {};
          for (const [versionKey, versionValue] of Object.entries(versions)) {
            if (satisfy(versionKey, requiredVersion)) {
              matchingVersions[versionKey] = versionValue;
            }
          }
          if (Object.keys(matchingVersions).length) {
            const { version: bestVersion } =
              findShareFunction(matchingVersions);
            return {
              shared: matchingVersions[bestVersion],
              useTreesShaking: false,
            };
          }
        }
        return;
      };
      const params = {
        shareScopeMap:
          layer == null
            ? localShareScopeMap
            : {
                ...localShareScopeMap,
                [sc]: { ...localShareScopeMap[sc], [pkgName]: versions },
              },
        scope: sc,
        pkgName,
        version: maxOrSingletonVersion,
        GlobalFederation: Global.__FEDERATION__,
        shareInfo,
        resolver: defaultResolver,
        loadContext,
      };
      const resolveShared = resolveShare.emit(params) || params;
      const resolved = resolveShared.resolver();
      if (resolved || resolveShared.resolver !== defaultResolver) {
        return resolved;
      }
    }
  }
}

export function getGlobalShareScope(): GlobalShareScopeMap {
  return Global.__FEDERATION__.__SHARE__;
}

export function getTargetSharedOptions(options: {
  pkgName: string;
  extraOptions?: LoadShareExtraOptions;
  shareInfos: ShareInfos;
}) {
  const { pkgName, extraOptions, shareInfos } = options;
  const defaultResolver = (sharedOptions: ShareInfos[string]) => {
    if (!sharedOptions) {
      return undefined;
    }
    const shareVersionMap: ShareScopeMap[string][string] = Object.create(null);
    sharedOptions.forEach((shared) => {
      shareVersionMap[shared.version] = shared;
    });
    const callback = function (prev: string, cur: string): boolean {
      // TODO: consider multiple treeShaking shared scenes
      if (isLoaded(shareVersionMap[prev])) {
        return false;
      }
      if (isLoaded(shareVersionMap[cur])) {
        return true;
      }
      return versionLt(prev, cur);
    };

    const maxVersion = findVersion(shareVersionMap, callback);
    return shareVersionMap[maxVersion];
  };

  const resolver = extraOptions?.resolver ?? defaultResolver;
  const isPlainObject = (val: unknown): val is Record<string, any> => {
    return val !== null && typeof val === 'object' && !Array.isArray(val);
  };

  const merge = <T extends Record<string, any>>(
    ...sources: Array<Partial<T> | undefined>
  ): T => {
    const out = {} as T;
    for (const src of sources) {
      if (!src) continue;
      for (const [key, value] of Object.entries(src)) {
        const prev = (out as any)[key];
        if (isPlainObject(prev) && isPlainObject(value)) {
          (out as any)[key] = merge(prev, value);
        } else if (value !== undefined) {
          (out as any)[key] = value;
        }
      }
    }
    return out;
  };

  const layer = extraOptions?.customShareInfo?.shareConfig?.layer;
  const candidates = shareInfos[pkgName];
  const exact = candidates?.filter(
    (shared) =>
      (shared.shareConfig.layer ?? undefined) === (layer ?? undefined),
  );
  const matching =
    exact?.length || layer == null
      ? exact
      : candidates?.filter((shared) => shared.shareConfig.layer == null);
  return merge(resolver(matching), extraOptions?.customShareInfo);
}

export const addUseIn = (
  shared: { useIn?: Array<string> },
  from: string,
): void => {
  if (!shared.useIn) {
    shared.useIn = [];
  }
  addUniqueItem(shared.useIn, from);
};

export function directShare(
  shared: Shared,
  useTreesShaking?: boolean,
): Shared | TreeShakingArgs {
  if (useTreesShaking && shared.treeShaking) {
    return shared.treeShaking;
  }

  return shared;
}
