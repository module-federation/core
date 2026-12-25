import { TreeShakingStatus } from '../constant';
import { RemoteEntryType, StatsAssets, ExposeRenderMetadata } from './stats';

export interface SlimStatsAssets {
  js?: {
    sync?: string[];
    async?: string[];
  };
  css?: {
    sync?: string[];
    async?: string[];
  };
}

export type SnapshotModuleAssets = StatsAssets | SlimStatsAssets;

interface BasicModuleInfo {
  dev?: {
    version?: string;
    remotes?: { [nameWithType: string]: string };
  };
  version: string;
  buildVersion: string;
  remoteTypes: string;
  remoteTypesZip: string;
  remoteTypesAPI?: string;
  remotesInfo: Record<string, { matchedVersion: string }>;
  shared: Array<{
    sharedName: string;
    layer?: string;
    shareScope?: string | string[];
    fallback?: string;
    fallbackName?: string;
    fallbackType?: RemoteEntryType;
    version?: string;
    assets: StatsAssets;
    treeShakingStatus?: TreeShakingStatus;
    secondarySharedTreeShakingEntry?: string;
    secondarySharedTreeShakingName?: string;
  }>;
}

export interface BasicProviderModuleInfo extends BasicModuleInfo {
  /** Absolute HTTP service base copied from the selected manifest/deployment. */
  serviceBaseUrl?: string;
  /** Incoming headers requested by the producer for Service renders. */
  serviceForwardHeaders?: string[];
  remoteEntry: string;
  remoteEntryType: RemoteEntryType;
  // ssrRemoteEntry/ssrRemoteEntryType only appear while manifest has serveSideRemoteEntry field
  ssrRemoteEntry?: string;
  ssrRemoteEntryType?: RemoteEntryType;
  globalName: string;
  modules: Array<
    ExposeRenderMetadata & {
      moduleName: string;
      modulePath?: string;
      assets: StatsAssets;
    }
  >;
}

interface BasicProviderModuleInfoWithPublicPath extends BasicProviderModuleInfo {
  publicPath: string;
  ssrPublicPath?: string;
}

interface BasicProviderModuleInfoWithGetPublicPath extends BasicProviderModuleInfo {
  getPublicPath: string;
}

export interface ManifestProvider {
  remoteEntry: string;
  ssrRemoteEntry?: string;
  version?: string;
}

export interface PureEntryProvider extends ManifestProvider {
  globalName: string;
}

interface BasicConsumerModuleInfo extends BasicModuleInfo {
  consumerList: Array<string>;
}

export interface ConsumerModuleInfoWithPublicPath
  extends BasicConsumerModuleInfo, BasicProviderModuleInfo {
  publicPath: string;
  ssrPublicPath?: string;
}

interface ConsumerModuleInfoWithGetPublicPath
  extends BasicConsumerModuleInfo, BasicProviderModuleInfo {
  getPublicPath: string;
}

export type PureConsumerModuleInfo = Omit<
  BasicConsumerModuleInfo,
  'remoteTypes'
>;

export type ConsumerModuleInfo =
  | ConsumerModuleInfoWithPublicPath
  | ConsumerModuleInfoWithGetPublicPath;

export type ProviderModuleInfo =
  | BasicProviderModuleInfoWithPublicPath
  | BasicProviderModuleInfoWithGetPublicPath;

export type ModuleInfo =
  | ConsumerModuleInfo
  | PureConsumerModuleInfo
  | ProviderModuleInfo;

export type GlobalModuleInfo = {
  [key: string]: ModuleInfo | ManifestProvider | PureEntryProvider | undefined;
};

export interface SlimBasicModuleInfo {
  dev?: {
    version?: string;
    remotes?: { [nameWithType: string]: string };
  };
  version?: string;
  buildVersion?: string;
  remoteTypes?: string;
  remoteTypesZip?: string;
  remoteTypesAPI?: string;
  remotesInfo?: Record<string, { matchedVersion: string }>;
  shared?: Array<{
    sharedName: string;
    layer?: string;
    shareScope?: string | string[];
    fallback?: string;
    fallbackName?: string;
    fallbackType?: RemoteEntryType;
    version?: string;
    assets?: SnapshotModuleAssets;
    treeShakingStatus?: TreeShakingStatus;
    secondarySharedTreeShakingEntry?: string;
    secondarySharedTreeShakingName?: string;
  }>;
}

export interface SlimProviderModuleInfo extends SlimBasicModuleInfo {
  serviceBaseUrl?: string;
  /** Incoming headers requested by the producer for Service renders. */
  serviceForwardHeaders?: string[];
  remoteEntry: string;
  remoteEntryType?: RemoteEntryType;
  ssrRemoteEntry?: string;
  ssrRemoteEntryType?: RemoteEntryType;
  globalName?: string;
  publicPath?: string;
  ssrPublicPath?: string;
  getPublicPath?: string;
  modules?: Array<
    ExposeRenderMetadata & {
      moduleName: string;
      modulePath?: string;
      assets?: SnapshotModuleAssets;
    }
  >;
}

export interface SlimConsumerModuleInfo extends SlimBasicModuleInfo {
  consumerList?: Array<string>;
  publicPath?: string;
  ssrPublicPath?: string;
  getPublicPath?: string;
}

export type SlimModuleInfo = SlimProviderModuleInfo | SlimConsumerModuleInfo;

export type SlimGlobalModuleInfo = {
  [key: string]:
    | ModuleInfo
    | SlimModuleInfo
    | ManifestProvider
    | PureEntryProvider
    | undefined;
};
