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
import { Options, Remote, RemoteInfo, ResourceLoadInitiator } from '../../type';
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
import { RemoteRegistration } from '../../remote/registration';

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

const loadsInErrorHook = new WeakSet<Promise<ModuleInfo>>();
// Loads whose manifest is an errorLoadRemote fallback.
const recoveredLoads = new WeakSet<Promise<ModuleInfo>>();

export class SnapshotHandler {
  loadingHostSnapshot: Promise<GlobalModuleInfo | void> | null = null;
  HostInstance: ModuleFederation;
  manifestCache: Map<string, Manifest> = new Map();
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

  // eslint-disable-next-line max-lines-per-function
  async loadRemoteSnapshotInfo({
    moduleInfo,
    remoteInfo,
    id,
    initiator = 'loadRemote',
  }: {
    moduleInfo: Remote;
    remoteInfo?: RemoteInfo;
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

    let mSnapshot: ModuleInfo;
    let gSnapshot = globalSnapshotRes;
    if (globalRemoteSnapshot && !isManifestProvider(globalRemoteSnapshot)) {
      const result = await this.hooks.lifecycle.loadRemoteSnapshot.emit({
        options: this.HostInstance.options,
        moduleInfo,
        remoteSnapshot: globalRemoteSnapshot,
        from: 'global',
      });
      mSnapshot = result.remoteSnapshot;
    } else {
      let manifestUrl: string;
      let snapshotKey = moduleInfo;
      if (globalRemoteSnapshot) {
        manifestUrl = isBrowserEnvValue
          ? globalRemoteSnapshot.remoteEntry
          : globalRemoteSnapshot.ssrRemoteEntry ||
            globalRemoteSnapshot.remoteEntry ||
            '';
        snapshotKey = { ...moduleInfo, entry: manifestUrl };
      } else if (isRemoteInfoWithEntry(moduleInfo)) {
        manifestUrl = moduleInfo.entry;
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

      const loading = this.loadManifestSnapshot(manifestUrl, moduleInfo, {
        initiator,
        id: id || moduleInfo.name,
      });
      mSnapshot = await loading;
      if (this.manifestLoading[manifestUrl] === loading) {
        gSnapshot = setGlobalSnapshotInfoByModuleInfo(snapshotKey, mSnapshot);
      } else {
        // A late fallback must not become the module that a retry uses. A fetched
        // manifest only loses its slot when a remote with this URL is registered
        // again, possibly by another host, so this registration keeps its module.
        if (remoteInfo && recoveredLoads.has(loading))
          RemoteRegistration.of(remoteInfo)?.isolateAttempt(
            remoteInfo,
            loading,
          );
        gSnapshot = getGlobalSnapshot();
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
    clearLoading: () => void,
    setInErrorHook: (inErrorHook: boolean) => void,
    setRecovered: () => void,
    resourceOptions?: {
      initiator: ResourceLoadInitiator;
      id: string;
    },
  ): Promise<Manifest> {
    const getManifest = async (): Promise<Manifest> => {
      const remoteInfo = getRemoteInfo(moduleInfo);
      let manifestJson: Manifest | undefined =
        this.manifestCache.get(manifestUrl);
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
      } catch (err) {
        loadError = err;
        setInErrorHook(true);
        try {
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
        } finally {
          setInErrorHook(false);
        }

        if (!manifestJson) {
          clearLoading();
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
        setRecovered();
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
        clearLoading();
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

      return manifestJson;
    };

    return getManifest();
  }

  private loadManifestSnapshot(
    manifestUrl: string,
    moduleInfo: Remote,
    resourceOptions?: {
      initiator: ResourceLoadInitiator;
      id: string;
    },
  ): Promise<ModuleInfo> {
    const cached = this.manifestLoading[manifestUrl];
    if (cached && !loadsInErrorHook.has(cached)) {
      return cached;
    }

    const isCurrent = () => this.manifestLoading[manifestUrl] === loading;
    const clearLoading = () => {
      if (isCurrent()) {
        delete this.manifestLoading[manifestUrl];
      }
    };
    const setInErrorHook = (inErrorHook: boolean) => {
      if (inErrorHook) loadsInErrorHook.add(loading);
      else loadsInErrorHook.delete(loading);
    };
    const setRecovered = () => recoveredLoads.add(loading);

    const asyncLoadProcess = async () => {
      const manifestJson = await this.getManifestJson(
        manifestUrl,
        moduleInfo,
        clearLoading,
        setInErrorHook,
        setRecovered,
        resourceOptions,
      );
      let remoteSnapshot: ModuleInfo;
      try {
        remoteSnapshot = generateSnapshotFromManifest(manifestJson, {
          version: manifestUrl,
        });
      } catch (err) {
        // Drop the invalid manifest so the next load fetches it again.
        if (
          isCurrent() &&
          this.manifestCache.get(manifestUrl) === manifestJson
        ) {
          this.manifestCache.delete(manifestUrl);
        }
        throw err;
      }

      if (isCurrent()) this.manifestCache.set(manifestUrl, manifestJson);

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

    // Install the promise before a manifest hook can start another load.
    const loading: Promise<ModuleInfo> = Promise.resolve()
      .then(asyncLoadProcess)
      .catch((err) => {
        clearLoading();
        throw err;
      });
    this.manifestLoading[manifestUrl] = loading;
    return loading;
  }
}
