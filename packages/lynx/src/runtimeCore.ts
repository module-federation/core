import type { RemoteEntryExports } from '@module-federation/runtime-core/types';

export const LYNX_BUNDLE_REGISTRY = Symbol.for(
  'module-federation:lynx:bundle-registry',
);

export const LYNX_ENTRY_EVALUATION = Symbol.for(
  'module-federation:lynx:entry-evaluation',
);

const FAILED_BUNDLE_REGISTRATIONS = Symbol.for(
  'module-federation:lynx:failed-bundle-registrations',
);

export const LYNX_REMOTE_ORIGIN_SUFFIX = ':remote-origin';

export type LynxRealm = 'background' | 'main-thread';

export interface LynxBundleIdentity {
  readonly bundleName: string;
  readonly entry: string;
}

type LynxBundleRegistry = Map<string, string | LynxBundleIdentity>;

export interface LynxRuntimePluginOptions {
  /** Resolved DSL layer names injected by the build adapter. */
  realmLayers?: Record<LynxRealm, string>;
  timeout?: number;
}

export interface LynxRuntime {
  QueryComponent?(source: string, callback: (result: unknown) => void): void;
  fetchBundle?(bundleUrl: string): PromiseLike<unknown>;
  loadScript?(sectionPath: string, options: { bundleName: string }): unknown;
  loadLazyBundle?(
    bundleUrl: string,
    mode?: 'sync' | 'async',
    host?: string,
  ): PromiseLike<unknown>;
  getNativeApp?(): unknown;
  getNativeLynx?(): Pick<LynxRuntime, 'QueryComponent' | 'loadLazyBundle'>;
  requireModuleAsync?(
    moduleUrl: string,
    callback: (error: unknown, value: unknown) => void,
  ): void;
}

export interface LynxGlobal {
  __QueryComponent?(
    source: string,
    callback: (result: {
      code: number;
      data?: { evalResult?: unknown; url?: string };
    }) => void,
  ): { evalResult: unknown } | null | undefined;
  lynx?: LynxRuntime;
  lynxCoreInject?: {
    tt?: {
      getDynamicComponentExports?(schema: string): unknown;
    };
  };
  [LYNX_BUNDLE_REGISTRY]?: LynxBundleRegistry;
  [LYNX_ENTRY_EVALUATION]?: LynxBundleIdentity;
  [name: string]: unknown;
}

declare const lynx: LynxRuntime | undefined;
declare const __MAIN_THREAD__: boolean | undefined;

export const getLynxRuntime = (
  globalObject: LynxGlobal,
): LynxRuntime | undefined =>
  globalObject.lynx ?? (typeof lynx === 'undefined' ? undefined : lynx);

export const MAIN_THREAD_EXPOSE_SUFFIX = '__main_thread';

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const isRemoteEntryExports = (value: unknown): value is RemoteEntryExports =>
  isRecord(value) &&
  typeof value.get === 'function' &&
  typeof value.init === 'function';

const getDefaultExport = (value: unknown): unknown =>
  isRecord(value) ? value.default : undefined;

export const unwrapRemoteEntryExport = (
  value: unknown,
  entryGlobalName: string,
): unknown => {
  if (isRemoteEntryExports(value)) {
    return value;
  }
  const defaultValue = getDefaultExport(value);
  if (isRemoteEntryExports(defaultValue)) {
    return defaultValue;
  }
  return (
    (isRecord(value) ? value[entryGlobalName] : undefined) ??
    (isRecord(defaultValue) ? defaultValue[entryGlobalName] : undefined) ??
    value
  );
};

const getRemoteEntryGlobalCandidates = (
  entryGlobalName: string,
  globalObject: LynxGlobal,
  alternateGlobalName?: string,
): unknown[] => {
  const globalValue = globalObject[entryGlobalName];
  const alternateGlobalValue = alternateGlobalName
    ? globalObject[alternateGlobalName]
    : undefined;

  return [
    globalValue,
    getDefaultExport(globalValue),
    alternateGlobalValue,
    getDefaultExport(alternateGlobalValue),
  ];
};

export const snapshotRemoteEntryGlobals = (
  entryGlobalName: string,
  globalObject: LynxGlobal,
  alternateGlobalName?: string,
): ReadonlySet<RemoteEntryExports> =>
  new Set(
    getRemoteEntryGlobalCandidates(
      entryGlobalName,
      globalObject,
      alternateGlobalName,
    ).filter(isRemoteEntryExports),
  );

export const findRemoteEntryExports = (
  value: unknown,
  entryGlobalName: string,
  globalObject: LynxGlobal,
  alternateGlobalName?: string,
  previousGlobalExports: ReadonlySet<RemoteEntryExports> = new Set(),
): RemoteEntryExports | undefined => {
  const loadedExports = unwrapRemoteEntryExport(value, entryGlobalName);
  if (isRemoteEntryExports(loadedExports)) {
    return loadedExports;
  }

  return getRemoteEntryGlobalCandidates(
    entryGlobalName,
    globalObject,
    alternateGlobalName,
  ).find(
    (candidate): candidate is RemoteEntryExports =>
      isRemoteEntryExports(candidate) && !previousGlobalExports.has(candidate),
  );
};

export const getLynxRealm = (lynx: LynxRuntime): LynxRealm =>
  typeof __MAIN_THREAD__ !== 'undefined'
    ? __MAIN_THREAD__
      ? 'main-thread'
      : 'background'
    : typeof lynx.requireModuleAsync === 'function' ||
        typeof lynx.getNativeApp === 'function'
      ? 'background'
      : 'main-thread';

export const getRegistryKey = (
  entryGlobalName: string,
  realm: LynxRealm,
): string =>
  realm === 'background' ? entryGlobalName : `${entryGlobalName}__main_thread`;

export const getRemoteOriginKey = (entryGlobalName: string): string =>
  `${entryGlobalName}${LYNX_REMOTE_ORIGIN_SUFFIX}`;

export const getBundleRegistry = (
  globalObject: LynxGlobal,
): LynxBundleRegistry => {
  let registry = globalObject[LYNX_BUNDLE_REGISTRY];
  if (!registry) {
    registry = new Map();
    globalObject[LYNX_BUNDLE_REGISTRY] = registry;
  }
  return registry;
};

export const registerBundleIdentity = (
  globalObject: LynxGlobal,
  entryGlobalName: string,
  identity: LynxBundleIdentity,
): (() => void) => {
  const registry = getBundleRegistry(globalObject);
  const previous = registry.get(entryGlobalName);
  registry.set(entryGlobalName, identity);
  return () => {
    type Failures = WeakMap<
      LynxBundleIdentity,
      string | LynxBundleIdentity | undefined
    >;
    const registryWithFailures = registry as LynxBundleRegistry & {
      [FAILED_BUNDLE_REGISTRATIONS]?: Failures;
    };
    let failures = registryWithFailures[FAILED_BUNDLE_REGISTRATIONS];
    if (!failures) {
      failures = new WeakMap();
      Object.defineProperty(registry, FAILED_BUNDLE_REGISTRATIONS, {
        value: failures,
      });
    }
    failures.set(identity, previous);
    if (registry.get(entryGlobalName) !== identity) {
      return;
    }
    // An older load can fail while a newer one owns the key. Do not revive
    // that failed registration if the newer load also fails later.
    let restored = previous;
    while (
      restored !== undefined &&
      typeof restored !== 'string' &&
      failures.has(restored)
    ) {
      restored = failures.get(restored);
    }
    if (restored === undefined) {
      registry.delete(entryGlobalName);
    } else {
      registry.set(entryGlobalName, restored);
    }
  };
};

export const getBundleIdentity = (
  globalObject: LynxGlobal,
  entryGlobalName: string,
  realm: LynxRealm,
): Partial<LynxBundleIdentity> => {
  const registry = globalObject[LYNX_BUNDLE_REGISTRY];
  const exact = registry?.get(entryGlobalName);
  if (exact !== undefined && typeof exact !== 'string') {
    return exact;
  }
  // Older adapters used string aliases and metadata keys in the same map.
  // Read those seeds, but never treat another exact entry record as an alias.
  const legacyValue = (key: string): string | undefined => {
    const value = registry?.get(key);
    return typeof value === 'string' ? value : undefined;
  };
  return {
    bundleName: exact ?? legacyValue(getRegistryKey(entryGlobalName, realm)),
    entry:
      legacyValue(getRemoteOriginKey(entryGlobalName)) ??
      legacyValue(
        getRemoteOriginKey(entryGlobalName.replace(/__main_thread$/, '')),
      ),
  };
};

export const toErrorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);
