import type { ModuleOptions, Module } from '../../module';
import { createHooks } from './createHooks';
import {
  PluginSystem,
  AsyncHook,
  AsyncWaterfallHook,
  SyncHook,
  SyncWaterfallHook,
} from './index';
import type { ModuleFederation } from '../../index';
import type { Federation, getGlobalSnapshot } from '../../global';
import type { LoadRemoteMatch } from '../../remote';
import type {
  ModuleInfo,
  GlobalModuleInfo,
  Manifest,
} from '@module-federation/sdk/core';
import type {
  Options,
  PreloadAssets,
  PreloadOptions,
  PreloadRemoteArgs,
  PreloadRemoteResult,
  Remote,
  RemoteInfo,
  RemoteEntryExports,
  CallFrom,
  ShareScopeMap,
  ResourceLoadContext,
  ShareInfos,
  Shared,
  SharedLoadContext,
  SharedLoadTrigger,
  ResourceLoadInitiator,
} from '../../type';

export function createRemoteHooks() {
  return new PluginSystem(
    createHooks({
      beforeRegisterRemote: SyncWaterfallHook<{
        remote: Remote;
        origin: ModuleFederation;
      }>,
      registerRemote: SyncWaterfallHook<{
        remote: Remote;
        origin: ModuleFederation;
      }>,
      beforeRequest: AsyncWaterfallHook<{
        id: string;
        options: Options;
        origin: ModuleFederation;
      }>,
      afterMatchRemote: AsyncHook<
        [
          {
            id: string;
            options: Options;
            remote?: Remote;
            expose?: string;
            remoteInfo?: RemoteInfo;
            error?: unknown;
            origin: ModuleFederation;
          },
        ],
        void
      >,
      onLoad: AsyncHook<
        [
          {
            id: string;
            expose: string;
            pkgNameOrAlias: string;
            remote: Remote;
            options: ModuleOptions;
            origin: ModuleFederation;
            exposeModule: any;
            exposeModuleFactory: any;
            moduleInstance: Module;
          },
        ],
        unknown
      >,
      afterLoadRemote: AsyncHook<
        [
          {
            id: string;
            expose?: string;
            remote?: RemoteInfo;
            options?: {
              loadFactory?: boolean;
              from?: CallFrom;
            };
            error?: unknown;
            recovered?: boolean;
            origin: ModuleFederation;
          },
        ],
        void
      >,
      handlePreloadModule: SyncHook<
        [
          {
            id: string;
            name: string;
            remote: Remote;
            remoteSnapshot: ModuleInfo;
            preloadConfig: PreloadRemoteArgs;
            origin: ModuleFederation;
          },
        ],
        void
      >,
      errorLoadRemote: AsyncHook<
        [
          {
            id: string;
            error: unknown;
            options?: any;
            from: CallFrom;
            lifecycle:
              | 'beforeRequest'
              | 'beforeLoadShare'
              | 'afterResolve'
              | 'onLoad';
            remote?: RemoteInfo;
            expose?: string;
            origin: ModuleFederation;
          },
        ],
        void | unknown
      >,
      beforePreloadRemote: AsyncHook<
        [
          {
            preloadOps: Array<PreloadRemoteArgs>;
            options: Options;
            origin: ModuleFederation;
          },
        ]
      >,
      generatePreloadAssets: AsyncHook<
        [
          {
            origin: ModuleFederation;
            preloadOptions: PreloadOptions[number];
            remote: Remote;
            remoteInfo: RemoteInfo;
            remoteSnapshot: ModuleInfo;
            globalSnapshot: GlobalModuleInfo;
          },
        ],
        Promise<PreloadAssets>
      >,
      afterPreloadRemote: AsyncHook<
        [
          {
            preloadOps: Array<PreloadRemoteArgs>;
            options: Options;
            origin: ModuleFederation;
            results: PreloadRemoteResult[];
            error?: unknown;
          },
        ]
      >,
      loadEntry: [
        AsyncHook<
          [
            {
              origin: ModuleFederation;
              loaderHook: ModuleFederation['loaderHook'];
              remoteInfo: RemoteInfo;
              remoteEntryExports?: RemoteEntryExports;
              resourceContext?: ResourceLoadContext;
            },
          ],
          Promise<RemoteEntryExports | void> | RemoteEntryExports | void
        >,
      ],
    }),
  );
}

export function createSharedHooks() {
  return new PluginSystem(
    createHooks({
      beforeRegisterShare: SyncWaterfallHook<{
        pkgName: string;
        shared: Shared;
        origin: ModuleFederation;
      }>,
      afterRegisterShare: SyncHook<
        [
          {
            pkgName: string;
            scope: string;
            shared: Shared;
            previousShared?: Shared;
            registeredShared?: Shared;
            shareScopeMap: ShareScopeMap;
            trigger: SharedLoadTrigger;
            origin: ModuleFederation;
          },
        ],
        void
      >,
      afterResolve: AsyncWaterfallHook<LoadRemoteMatch>,
      beforeLoadShare: AsyncWaterfallHook<{
        pkgName: string;
        shareInfo?: Shared;
        shared: Options['shared'];
        origin: ModuleFederation;
        loadContext?: SharedLoadContext;
      }>,
      loadShare: [AsyncHook<[ModuleFederation, string, ShareInfos]>],
      afterLoadShare: SyncHook<
        [
          {
            pkgName: string;
            shareInfo?: Partial<Shared>;
            selectedShared?: Partial<Shared>;
            shared: Options['shared'];
            shareScopeMap: ShareScopeMap;
            lifecycle: 'loadShare' | 'loadShareSync';
            loadContext?: SharedLoadContext;
            origin: ModuleFederation;
          },
        ],
        void
      >,
      errorLoadShare: SyncHook<
        [
          {
            pkgName: string;
            shareInfo?: Partial<Shared>;
            shared: Options['shared'];
            shareScopeMap: ShareScopeMap;
            lifecycle: 'loadShare' | 'loadShareSync';
            origin: ModuleFederation;
            error?: unknown;
            recovered?: boolean;
            loadContext?: SharedLoadContext;
          },
        ],
        void
      >,
      resolveShare: SyncWaterfallHook<{
        shareScopeMap: ShareScopeMap;
        scope: string;
        pkgName: string;
        version: string;
        shareInfo: Shared;
        GlobalFederation: Federation;
        resolver: () =>
          | { shared: Shared; useTreesShaking: boolean }
          | undefined;
        loadContext?: SharedLoadContext;
      }>,
      initContainerShareScopeMap: SyncWaterfallHook<{
        shareScope: ShareScopeMap[string];
        options: Options;
        origin: ModuleFederation;
        scopeName: string;
        hostShareScopeMap?: ShareScopeMap;
      }>,
    }),
  );
}

export function createSnapshotHooks() {
  return new PluginSystem(
    createHooks({
      beforeLoadRemoteSnapshot: AsyncHook<
        [
          {
            options: Options;
            moduleInfo: Remote;
            origin: ModuleFederation;
          },
        ],
        void
      >,
      loadSnapshot: [
        AsyncWaterfallHook<{
          options: Options;
          moduleInfo: Remote;
          hostGlobalSnapshot: GlobalModuleInfo[string] | undefined;
          globalSnapshot: ReturnType<typeof getGlobalSnapshot>;
          remoteSnapshot?: GlobalModuleInfo[string] | undefined;
        }>,
        'loadGlobalSnapshot',
      ],
      loadRemoteSnapshot: AsyncWaterfallHook<{
        options: Options;
        moduleInfo: Remote;
        manifestJson?: Manifest;
        manifestUrl?: string;
        remoteSnapshot: ModuleInfo;
        from: 'global' | 'manifest';
      }>,
      afterLoadSnapshot: AsyncWaterfallHook<{
        id?: string;
        host: ModuleFederation;
        options: Options;
        moduleInfo: Remote;
        remoteSnapshot: ModuleInfo;
      }>,
      beforeLoadManifest: AsyncHook<
        [
          {
            manifestUrl: string;
            moduleInfo: Remote;
            resourceOptions?: {
              initiator: ResourceLoadInitiator;
              id: string;
            };
            origin: ModuleFederation;
          },
        ],
        void
      >,
      afterLoadManifest: AsyncHook<
        [
          {
            manifestUrl: string;
            moduleInfo: Remote;
            resourceOptions?: {
              initiator: ResourceLoadInitiator;
              id: string;
            };
            manifestJson?: Manifest;
            response?: Response;
            error?: unknown;
            cached?: boolean;
            recovered?: boolean;
            origin: ModuleFederation;
          },
        ],
        void
      >,
    }),
  );
}
