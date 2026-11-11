import {
  StatsMetaData,
  StatsAssets,
  StatsExpose,
  BasicStatsMetaData,
  RemoteEntryType,
} from './stats';
import { RemoteWithEntry, RemoteWithVersion } from './common';

export interface ManifestShared {
  id: string;
  layer?: string;
  shareScope?: string | string[];
  name: string;
  version: string;
  singleton: boolean;
  requiredVersion: string | false | null;
  hash: string;
  assets: StatsAssets;
  fallback?: string;
  fallbackName?: string;
  fallbackType?: RemoteEntryType;
}

export interface ManifestRemoteCommonInfo {
  federationContainerName: string;
  moduleName: string;
  alias: string;
}

export type ManifestRemote<T = ManifestRemoteCommonInfo> =
  | (Omit<RemoteWithEntry, 'name'> & T)
  | (Omit<RemoteWithVersion, 'name'> & T);

export type ManifestExpose = Pick<
  StatsExpose,
  | 'assets'
  | 'id'
  | 'name'
  | 'path'
  | 'layer'
  | 'requiredShared'
  | 'render'
  | 'servicePath'
>;

export interface Manifest<
  T = BasicStatsMetaData,
  K = ManifestRemoteCommonInfo,
> {
  id: string;
  name: string;
  metaData: StatsMetaData<T>;
  shared: ManifestShared[];
  remotes: ManifestRemote<K>[];
  exposes: ManifestExpose[];
}
