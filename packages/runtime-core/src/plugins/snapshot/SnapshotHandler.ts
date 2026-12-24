import {
  GlobalModuleInfo,
  Manifest,
  ModuleInfo,
  generateSnapshotFromManifest,
  isManifestProvider,
  isBrowserEnvValue,
} from '@module-federation/sdk';
import {
  RUNTIME_003,
  RUNTIME_007,
  RUNTIME_013,
  runtimeDescMap,
} from '@module-federation/error-codes';
import { Options, Remote, ResourceLoadInitiator } from '../../type';
import {
  isRemoteInfoWithEntry,
  error,
  optionsToMFContext,
  getRemoteInfo,
} from '../../utils';
import {
  getGlobalSnapshot,
  setGlobalSnapshotInfoByModuleInfo,
  Global,
  addGlobalSnapshot,
  getGlobalSnapshotInfoByModuleInfo,
  getInfoWithoutType,
} from '../../global';
import { PluginSystem, AsyncHook, AsyncWaterfallHook } from '../../utils/hooks';
import { ModuleFederation } from '../../core';

export function getGlobalRemoteInfo(
  moduleInfo: Remote,
  origin: ModuleFederation,
): {
  hostGlobalSnapshot: ModuleInfo | undefined;
  globalSnapshot: ReturnType<typeof getGlobalSnapshot>;
  remoteSnapshot: GlobalModuleInfo[string] | undefined;
} {
  const hostGlobalSnapshot = getGlobalSnapshotInfoByModuleInfo({
    name: origin.name,
    version: origin.options.version,
  });

  // get remote detail info from global
  const globalRemoteInfo =
    hostGlobalSnapshot &&
    'remotesInfo' in hostGlobalSnapshot &&
    hostGlobalSnapshot.remotesInfo &&
    getInfoWithoutType(hostGlobalSnapshot.remotesInfo, moduleInfo.name).value;

  if (globalRemoteInfo && globalRemoteInfo.matchedVersion) {
    return {
      hostGlobalSnapshot,
      globalSnapshot: getGlobalSnapshot(),
      remoteSnapshot: getGlobalSnapshotInfoByModuleInfo({
        name: moduleInfo.name,
        version: globalRemoteInfo.matchedVersion,
      }),
    };
  }

  return {
    hostGlobalSnapshot: undefined,
    globalSnapshot: getGlobalSnapshot(),
    remoteSnapshot: getGlobalSnapshotInfoByModuleInfo({
      name: moduleInfo.name,
      version: 'version' in moduleInfo ? moduleInfo.version : undefined,
    }),
  };
}

export class SnapshotHandler {
  loadingHostSnapshot: Promise<GlobalModuleInfo | void> | null = null;
  HostInstance: ModuleFederation;
  manifestCache: Map<string, Manifest> = new Map();
  private manifestResolvedUrls: WeakMap<Manifest, Map<string, string>> =
    new WeakMap();
  hooks = new PluginSystem({
    beforeLoadRemoteSnapshot: new AsyncHook<
      [
        {
          options: Options;
          moduleInfo: Remote;
          origin: ModuleFederation;
        },
      ],
      void
    >('beforeLoadRemoteSnapshot'),
    loadSnapshot: new AsyncWaterfallHook<{
      options: Options;
      moduleInfo: Remote;
      hostGlobalSnapshot: GlobalModuleInfo[string] | undefined;
      globalSnapshot: ReturnType<typeof getGlobalSnapshot>;
      remoteSnapshot?: GlobalModuleInfo[string] | undefined;
    }>('loadGlobalSnapshot'),
    loadRemoteSnapshot: new AsyncWaterfallHook<{
      options: Options;
      moduleInfo: Remote;
      manifestJson?: Manifest;
      manifestUrl?: string;
      remoteSnapshot: ModuleInfo;
      from: 'global' | 'manifest';
    }>('loadRemoteSnapshot'),
    afterLoadSnapshot: new AsyncWaterfallHook<{
      id?: string;
      host: ModuleFederation;
      options: Options;
      moduleInfo: Remote;
      remoteSnapshot: ModuleInfo;
    }>('afterLoadSnapshot'),
    beforeLoadManifest: new AsyncHook<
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
    >('beforeLoadManifest'),
    afterLoadManifest: new AsyncHook<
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
    >('afterLoadManifest'),
  });
  loaderHook: ModuleFederation['loaderHook'];
  manifestLoading: Record<string, Promise<ModuleInfo>> =
    Global.__FEDERATION__.__MANIFEST_LOADING__;

  constructor(HostInstance: ModuleFederation) {
    this.HostInstance = HostInstance;
    this.loaderHook = HostInstance.loaderHook;
  }

  clearManifestCache(manifestUrl: string): void {
    this.manifestCache.delete(manifestUrl);
    delete this.manifestLoading[manifestUrl];
  }

  private clearManifestRequest(
    manifestUrl: string,
    isCurrentRequest: () => boolean,
  ): void {
    if (isCurrentRequest()) {
      delete this.manifestLoading[manifestUrl];
    }
  }

  // eslint-disable-next-line max-lines-per-function
  async loadRemoteSnapshotInfo({
    moduleInfo,
    id,
    initiator = 'loadRemote',
  }: {
    moduleInfo: Remote;
    id?: string;
    initiator?: ResourceLoadInitiator;
  }):
    | Promise<{
        remoteSnapshot: ModuleInfo;
        globalSnapshot: GlobalModuleInfo;
      }>
    | never {
    const { options } = this.HostInstance;

    await this.hooks.lifecycle.beforeLoadRemoteSnapshot.emit({
      options,
      moduleInfo,
      origin: this.HostInstance,
    });

    let hostSnapshot = getGlobalSnapshotInfoByModuleInfo({
      name: this.HostInstance.options.name,
      version: this.HostInstance.options.version,
    });

    if (!hostSnapshot) {
      hostSnapshot = {
        version: this.HostInstance.options.version || '',
        remoteEntry: '',
        remotesInfo: {},
      };
      addGlobalSnapshot({
        [this.HostInstance.options.name]: hostSnapshot,
      });
    }

    // In dynamic loadRemote scenarios, incomplete remotesInfo delivery may occur. In such cases, the remotesInfo in the host needs to be completed in the snapshot at runtime.
    // This ensures the snapshot's integrity and helps the chrome plugin correctly identify all producer modules, ensuring that proxyable producer modules will not be missing.
    if (
      hostSnapshot &&
      'remotesInfo' in hostSnapshot &&
      !getInfoWithoutType(hostSnapshot.remotesInfo, moduleInfo.name).value
    ) {
      if ('version' in moduleInfo || 'entry' in moduleInfo) {
        hostSnapshot.remotesInfo = {
          ...hostSnapshot?.remotesInfo,
          [moduleInfo.name]: {
            matchedVersion:
              'version' in moduleInfo ? moduleInfo.version : moduleInfo.entry,
          },
        };
      }
    }

    const { hostGlobalSnapshot, remoteSnapshot, globalSnapshot } =
      this.getGlobalRemoteInfo(moduleInfo);
    const {
      remoteSnapshot: globalRemoteSnapshot,
      globalSnapshot: globalSnapshotRes,
    } = await this.hooks.lifecycle.loadSnapshot.emit({
      options,
      moduleInfo,
      hostGlobalSnapshot,
      remoteSnapshot,
      globalSnapshot,
    });

    let mSnapshot;
    let gSnapshot;
    // global snapshot includes manifest or module info includes manifest
    if (globalRemoteSnapshot) {
      if (isManifestProvider(globalRemoteSnapshot)) {
        const remoteEntry = isBrowserEnvValue
          ? globalRemoteSnapshot.remoteEntry
          : globalRemoteSnapshot.ssrRemoteEntry ||
            globalRemoteSnapshot.remoteEntry ||
            '';
        const loadingSnapshot = this.loadManifestSnapshot(
          remoteEntry,
          moduleInfo,
          {},
          {
            initiator,
            id: id || moduleInfo.name,
          },
        );
        const moduleSnapshot = await loadingSnapshot;
        // eslint-disable-next-line @typescript-eslint/no-shadow
        const globalSnapshotRes =
          this.manifestLoading[remoteEntry] === loadingSnapshot
            ? setGlobalSnapshotInfoByModuleInfo(
                {
                  ...moduleInfo,
                  // The global remote may be overridden
                  // Therefore, set the snapshot key to the global address of the actual request
                  entry: remoteEntry,
                },
                moduleSnapshot,
              )
            : getGlobalSnapshot();
        mSnapshot = moduleSnapshot;
        gSnapshot = globalSnapshotRes;
      } else {
        const { remoteSnapshot: remoteSnapshotRes } =
          await this.hooks.lifecycle.loadRemoteSnapshot.emit({
            options: this.HostInstance.options,
            moduleInfo,
            remoteSnapshot: globalRemoteSnapshot,
            from: 'global',
          });
        mSnapshot = remoteSnapshotRes;
        gSnapshot = globalSnapshotRes;
      }
    } else {
      if (isRemoteInfoWithEntry(moduleInfo)) {
        // get from manifest.json and merge remote info from remote server
        const loadingSnapshot = this.loadManifestSnapshot(
          moduleInfo.entry,
          moduleInfo,
          {},
          {
            initiator,
            id: id || moduleInfo.name,
          },
        );
        const moduleSnapshot = await loadingSnapshot;
        // eslint-disable-next-line @typescript-eslint/no-shadow
        const globalSnapshotRes =
          this.manifestLoading[moduleInfo.entry] === loadingSnapshot
            ? setGlobalSnapshotInfoByModuleInfo(moduleInfo, moduleSnapshot)
            : getGlobalSnapshot();
        mSnapshot = moduleSnapshot;
        gSnapshot = globalSnapshotRes;
      } else {
        error(
          RUNTIME_007,
          runtimeDescMap,
          {
            remoteName: moduleInfo.name,
            remoteVersion: moduleInfo.version,
            hostName: this.HostInstance.options.name,
            globalSnapshot: JSON.stringify(globalSnapshotRes),
          },
          undefined,
          optionsToMFContext(this.HostInstance.options),
        );
      }
    }

    await this.hooks.lifecycle.afterLoadSnapshot.emit({
      id,
      host: this.HostInstance,
      options,
      moduleInfo,
      remoteSnapshot: mSnapshot,
    });

    return {
      remoteSnapshot: mSnapshot,
      globalSnapshot: gSnapshot,
    };
  }

  getGlobalRemoteInfo(moduleInfo: Remote): {
    hostGlobalSnapshot: ModuleInfo | undefined;
    globalSnapshot: ReturnType<typeof getGlobalSnapshot>;
    remoteSnapshot: GlobalModuleInfo[string] | undefined;
  } {
    return getGlobalRemoteInfo(moduleInfo, this.HostInstance);
  }

  private async getManifestJson(
    manifestUrl: string,
    moduleInfo: Remote,
    extraOptions: Record<string, any>,
    isCurrentRequest: () => boolean,
    resourceOptions?: {
      initiator: ResourceLoadInitiator;
      id: string;
    },
  ): Promise<Manifest> {
    const getManifest = async (): Promise<Manifest> => {
      const remoteInfo = getRemoteInfo(moduleInfo);
      let manifestJson: Manifest | undefined =
        this.manifestCache.get(manifestUrl);
      let resolvedUrl = manifestUrl;
      if (manifestJson) {
        await this.hooks.lifecycle.afterLoadManifest.emit({
          manifestUrl,
          moduleInfo,
          resourceOptions,
          manifestJson,
          cached: true,
          origin: this.HostInstance,
        });
        return manifestJson;
      }

      await this.hooks.lifecycle.beforeLoadManifest.emit({
        manifestUrl,
        moduleInfo,
        resourceOptions,
        origin: this.HostInstance,
      });

      let response: Response | undefined;
      let loadError: unknown;
      let recovered = false;

      try {
        let res = await this.loaderHook.lifecycle.fetch.emit(
          manifestUrl,
          {},
          remoteInfo,
          resourceOptions
            ? {
                ...resourceOptions,
                url: manifestUrl,
                resourceType: 'manifest',
              }
            : undefined,
        );
        if (!res || !(res instanceof Response)) {
          res = await fetch(manifestUrl, {});
        }
        response = res;
        manifestJson = (await res.json()) as Manifest;
        resolvedUrl = res.url || manifestUrl;
      } catch (err) {
        loadError = err;
        manifestJson =
          (await this.HostInstance.remoteHandler.hooks.lifecycle.errorLoadRemote.emit(
            {
              id: manifestUrl,
              error: err,
              from: 'runtime',
              lifecycle: 'afterResolve',
              remote: remoteInfo,
              origin: this.HostInstance,
            },
          )) as Manifest | undefined;

        if (!manifestJson) {
          this.clearManifestRequest(manifestUrl, isCurrentRequest);
          await this.hooks.lifecycle.afterLoadManifest.emit({
            manifestUrl,
            moduleInfo,
            resourceOptions,
            response,
            error: err,
            origin: this.HostInstance,
          });
          error(
            RUNTIME_003,
            runtimeDescMap,
            {
              manifestUrl,
              moduleName: moduleInfo.name,
              hostName: this.HostInstance.options.name,
            },
            `${err}`,
            optionsToMFContext(this.HostInstance.options),
          );
        }
        recovered = true;
      }

      const missingRequiredFields = [
        !manifestJson.metaData && 'metaData',
        !manifestJson.exposes && 'exposes',
        !manifestJson.shared && 'shared',
      ].filter(Boolean);
      const validationError =
        missingRequiredFields.length > 0
          ? new Error(
              `"${manifestUrl}" is not a valid federation manifest for remote "${moduleInfo.name}". Missing required fields: ${missingRequiredFields.join(', ')}.`,
            )
          : undefined;
      if (validationError) {
        await this.HostInstance.remoteHandler.hooks.lifecycle.errorLoadRemote.emit(
          {
            id: manifestUrl,
            error: validationError,
            from: 'runtime',
            lifecycle: 'afterResolve',
            remote: remoteInfo,
            origin: this.HostInstance,
          },
        );
      }

      await this.hooks.lifecycle.afterLoadManifest.emit({
        manifestUrl,
        moduleInfo,
        resourceOptions,
        manifestJson,
        response,
        error: validationError || loadError,
        recovered: validationError ? undefined : recovered || undefined,
        origin: this.HostInstance,
      });

      if (validationError) {
        error(
          RUNTIME_013,
          runtimeDescMap,
          {
            manifestUrl,
            moduleName: moduleInfo.name,
            hostName: this.HostInstance.options.name,
            missingFields: missingRequiredFields.join(','),
          },
          undefined,
          optionsToMFContext(this.HostInstance.options),
        );
      }
      const resolvedUrls =
        this.manifestResolvedUrls.get(manifestJson) ??
        new Map<string, string>();
      resolvedUrls.set(manifestUrl, resolvedUrl);
      this.manifestResolvedUrls.set(manifestJson, resolvedUrls);
      if (isCurrentRequest()) {
        this.manifestCache.set(manifestUrl, manifestJson);
      } else {
        return this.manifestCache.get(manifestUrl) ?? manifestJson;
      }
      return manifestJson;
    };

    return getManifest();
  }

  private loadManifestSnapshot(
    manifestUrl: string,
    moduleInfo: Remote,
    extraOptions: Record<string, any>,
    resourceOptions?: {
      initiator: ResourceLoadInitiator;
      id: string;
    },
  ): Promise<ModuleInfo> {
    // Return the cached promise itself so callers can guard snapshot publication.
    const asyncLoadProcess = async (isCurrentRequest: () => boolean) => {
      const manifestJson = await this.getManifestJson(
        manifestUrl,
        moduleInfo,
        extraOptions,
        isCurrentRequest,
        resourceOptions,
      );
      const remoteSnapshot = generateSnapshotFromManifest(manifestJson, {
        version: manifestUrl,
        resolvedManifestUrl:
          this.manifestResolvedUrls.get(manifestJson)?.get(manifestUrl) ??
          manifestUrl,
      });

      const { remoteSnapshot: remoteSnapshotRes } =
        await this.hooks.lifecycle.loadRemoteSnapshot.emit({
          options: this.HostInstance.options,
          moduleInfo,
          manifestJson,
          remoteSnapshot,
          manifestUrl,
          from: 'manifest',
        });
      return remoteSnapshotRes;
    };

    if (!this.manifestLoading[manifestUrl]) {
      let loadingSnapshot: Promise<ModuleInfo> | undefined;
      // This registry is shared by all hosts; instance-local tokens cannot own it.
      const isCurrentRequest = () =>
        loadingSnapshot !== undefined &&
        this.manifestLoading[manifestUrl] === loadingSnapshot;
      loadingSnapshot = asyncLoadProcess(isCurrentRequest).catch(
        (loadError) => {
          this.clearManifestRequest(manifestUrl, isCurrentRequest);
          throw loadError;
        },
      );
      this.manifestLoading[manifestUrl] = loadingSnapshot;
    }
    return this.manifestLoading[manifestUrl];
  }
}
