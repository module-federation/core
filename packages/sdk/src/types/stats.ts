import type { RemoteWithEntry, RemoteWithVersion } from './common';

export type RemoteEntryType =
  | 'var'
  | 'module'
  | 'assign'
  | 'assign-properties'
  | 'this'
  | 'window'
  | 'self'
  | 'global'
  | 'commonjs'
  | 'commonjs2'
  | 'commonjs-module'
  | 'commonjs-static'
  | 'amd'
  | 'amd-require'
  | 'umd'
  | 'umd2'
  | 'jsonp'
  | 'system'
  | string;

export interface ResourceInfo {
  path: string;
  name: string;
  type: RemoteEntryType;
}

export interface StatsBuildInfo {
  buildVersion: string;
  buildName: string;
  hash?: string;

  // only appear when enable treeshaking
  target?: string[];
  plugins?: string[];
  excludePlugins?: string[];
}

export interface MetaDataTypes {
  path: string;
  name: string;
  api: string;
  zip: string;
}

export interface BasicStatsMetaData {
  name: string;
  globalName: string;
  buildInfo: StatsBuildInfo;
  remoteEntry: ResourceInfo;
  ssrRemoteEntry?: ResourceInfo;
  /** Absolute HTTP service base, independent of the static asset publicPath. */
  serviceBaseUrl?: string;
  /** Incoming headers requested by the producer for Service renders. */
  serviceForwardHeaders?: string[];
  types?: MetaDataTypes;
  type: string;
  pluginVersion?: string;
}

export type StatsMetaDataWithGetPublicPath<T = BasicStatsMetaData> = T & {
  getPublicPath: string;
};

export type StatsMetaDataWithPublicPath<T = BasicStatsMetaData> = T & {
  publicPath: string;
  ssrPublicPath?: string;
};

export type StatsMetaData<T = BasicStatsMetaData> =
  | StatsMetaDataWithGetPublicPath<T>
  | StatsMetaDataWithPublicPath<T>;

export interface StatsAssets {
  js: StatsAssetsInfo;
  css: StatsAssetsInfo;
}

interface StatsAssetsInfo {
  sync: string[];
  async: string[];
}

export interface StatsSharedRequirement {
  name: string;
  layer?: string;
  shareScope?: string | string[];
}

export interface StatsShared {
  id: string;
  layer?: string;
  shareScope?: string | string[];
  name: string;
  version: string;
  singleton: boolean;
  requiredVersion: string | false | null;
  hash: string;
  assets: StatsAssets;
  deps: string[];
  usedIn: string[];
  usedExports: string[];
  fallback: string;
  fallbackName: string;
  fallbackType: RemoteEntryType;
}
// extends Omit<RemoteEntryInfo, 'name'>
export interface StatsRemoteVal {
  moduleName: string;
  federationContainerName: string;
  consumingFederationContainerName: string;
  alias: string;
  usedIn: string[];
}

export type StatsRemoteWithEntry<T = StatsRemoteVal> = T &
  Omit<RemoteWithEntry, 'name'>;
export type StatsRemoteWithVersion<T = StatsRemoteVal> = T &
  Omit<RemoteWithVersion, 'name'>;

export type StatsRemote<T = StatsRemoteVal> =
  | StatsRemoteWithEntry<T>
  | StatsRemoteWithVersion<T>;

export interface StatsModuleInfo {
  name: string;
  file: string[];
}

export interface ManifestModuleInfos {
  [exposeModuleName: string]: StatsModuleInfo;
}

/** Rendering protocol of an exposed module, independent of its container format. */
export interface ExposeRenderMetadata {
  render?: 'component' | 'bridge';
  /** A relative HTTP render path. Its presence identifies a Service App. */
  servicePath?: string;
}

export interface StatsExpose extends ExposeRenderMetadata {
  /** Build analysis only. Published manifests identify services by servicePath. */
  isService?: boolean;
  id: string;
  layer?: string;
  requiredShared?: StatsSharedRequirement[];
  name: string;
  path?: string;
  file: string;
  requires: string[];
  assets: StatsAssets;
  hash?: string;
}

export interface Stats<T = BasicStatsMetaData, K = StatsRemoteVal> {
  id: string;
  name: string;
  metaData: StatsMetaData<T>;
  shared: StatsShared[];
  remotes: StatsRemote<K>[];
  exposes: StatsExpose[];
}
