import type { ModuleFederation } from '../index';
import type { RemoteHandler } from '../remote';
import type { SharedHandler } from '../shared';
import type { SnapshotHandler } from '../plugins/snapshot/SnapshotHandler';
import type { RemoteEntryExports, RemoteInfo } from './config';
import type { ModuleFederationRuntimePlugin } from './plugin';
import type { ResourceLoadContext } from './preload';

export type RemoteHandlerContract = Pick<
  RemoteHandler,
  | 'hooks'
  | 'formatAndRegisterRemote'
  | 'loadRemote'
  | 'preloadRemote'
  | 'registerRemotes'
  | 'initRawContainer'
  | 'getRemoteModuleAndOptions'
> &
  Partial<Pick<RemoteHandler, 'validateRemotes'>>;

export type SharedHandlerContract = Pick<
  SharedHandler,
  | 'hooks'
  | 'shareScopeMap'
  | 'formatShareInfos'
  | 'registerShared'
  | 'loadShare'
  | 'loadShareSync'
  | 'initializeSharing'
  | 'initShareScopeMap'
>;

/** Snapshot operations used by remote loading, preloading, and removal. */
export type SnapshotHandlerContract = Pick<
  SnapshotHandler,
  'hooks' | 'manifestCache' | 'loadRemoteSnapshotInfo'
>;

export type ScriptInfo = { attrs?: Record<string, any> };

export type LoadEntryOptions = {
  remoteInfo: RemoteInfo;
  remoteEntryExports?: RemoteEntryExports;
  loaderHook: ModuleFederation['loaderHook'];
  getEntryUrl?: (url: string) => string;
  resourceContext?: ResourceLoadContext;
};

export interface Platform {
  /**
   * Evaluators with the same key may reuse evaluated remote entries. Omit this
   * for an isolated custom platform. Change the key when changing its evaluator
   * or realm, including when overriding a built-in platform's loadEntry.
   */
  readonly entryCacheKey?: string;
  isBrowser(): boolean;
  loadScript(url: string, info: ScriptInfo): Promise<void>;
  loadEntry(options: LoadEntryOptions): Promise<RemoteEntryExports | void>;
}

export interface NodePlatform extends Platform {
  loadScriptNode(
    url: string,
    info: ScriptInfo & {
      loaderHook?: {
        createScriptHook?: (
          url: string,
          attrs?: Record<string, any>,
        ) => { url: string } | void;
      };
    },
  ): Promise<void>;
}

interface CapabilityIdentity {
  /** Stable identity for interchangeable implementations across package copies. */
  readonly id?: string;
}

export interface SharedCapability extends CapabilityIdentity {
  create(host: ModuleFederation): SharedHandlerContract;
}

export interface RemoteCapability extends CapabilityIdentity {
  create(host: ModuleFederation): {
    remote: RemoteHandlerContract;
    snapshot: SnapshotHandlerContract;
  };
}

export interface SnapshotCapability extends CapabilityIdentity {
  plugins(): ModuleFederationRuntimePlugin[];
}

export type ResolvedCapabilities = {
  shared: SharedCapability;
  remote: RemoteCapability;
  snapshot?: SnapshotCapability;
  platform: Platform;
};

export type Capabilities =
  | {
      shared?: SharedCapability;
      remote?: never;
      snapshot?: never;
      platform?: Platform;
    }
  | {
      shared?: SharedCapability;
      remote: RemoteCapability;
      snapshot?: SnapshotCapability;
      platform: Platform;
    };
