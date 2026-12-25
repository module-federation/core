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
  getAbortReason,
  throwIfAborted,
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
    hostGlobalSnapshot,
    globalSnapshot: getGlobalSnapshot(),
    remoteSnapshot: getGlobalSnapshotInfoByModuleInfo(moduleInfo),
  };
}

// Store the active load's ownership on the shared promise so hosts (including
// separate copies of the runtime using the same global registry) agree on it.
const manifestLoadState = Symbol.for('module-federation.manifest-load-state');
type ManifestWaiter = (
  result: { snapshot: ModuleInfo } | { error: unknown },
) => void;
type ManifestLoad = Promise<ModuleInfo> & {
  [manifestLoadState]?: {
    controller?: AbortController;
    waiters: Set<ManifestWaiter>;
    retained: boolean;
  };
};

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
    id,
    initiator = 'loadRemote',
    signal,
  }: {
    moduleInfo: Remote;
    id?: string;
    initiator?: ResourceLoadInitiator;
    signal?: AbortSignal;
  }):
    | Promise<{
        remoteSnapshot: ModuleInfo;
        globalSnapshot: GlobalModuleInfo;
      }>
    | never {
    throwIfAborted(signal);
    const { options } = this.HostInstance;

    await this.hooks.lifecycle.beforeLoadRemoteSnapshot.emit({
      options,
      moduleInfo,
      origin: this.HostInstance,
    });

    throwIfAborted(signal);
    let hostSnapshot = getGlobalSnapshotInfoByModuleInfo({
      name: options.name,
      version: options.version,
    });
    if (!hostSnapshot) {
      hostSnapshot = {
        version: options.version || '',
        remoteEntry: '',
        remotesInfo: {},
      } as ModuleInfo;
      addGlobalSnapshot({ [options.name]: hostSnapshot });
    }

    // In dynamic loadRemote scenarios, incomplete remotesInfo delivery may occur. In such cases, the remotesInfo in the host needs to be completed in the snapshot at runtime.
    // This ensures the snapshot's integrity and helps the chrome plugin correctly identify all producer modules, ensuring that proxyable producer modules will not be missing.
    if (
      hostSnapshot &&
      (!('remotesInfo' in hostSnapshot) ||
        !hostSnapshot.remotesInfo ||
        !getInfoWithoutType(hostSnapshot.remotesInfo, moduleInfo.name).value)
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

    throwIfAborted(signal);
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
        const moduleSnapshot = await this.loadManifestSnapshot(
          remoteEntry,
          moduleInfo,
          { initiator, id: id || moduleInfo.name },
          signal,
        );
        throwIfAborted(signal);
        // eslint-disable-next-line @typescript-eslint/no-shadow
        const globalSnapshotRes = setGlobalSnapshotInfoByModuleInfo(
          {
            ...moduleInfo,
            // The global remote may be overridden
            // Therefore, set the snapshot key to the global address of the actual request
            entry: remoteEntry,
          },
          moduleSnapshot,
        );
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
        const moduleSnapshot = await this.loadManifestSnapshot(
          moduleInfo.entry,
          moduleInfo,
          { initiator, id: id || moduleInfo.name },
          signal,
        );
        throwIfAborted(signal);
        // eslint-disable-next-line @typescript-eslint/no-shadow
        const globalSnapshotRes = setGlobalSnapshotInfoByModuleInfo(
          moduleInfo,
          moduleSnapshot,
        );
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
    resourceOptions?: {
      initiator: ResourceLoadInitiator;
      id: string;
    },
    signal?: AbortSignal,
  ): Promise<Manifest> {
    const getManifest = async (): Promise<Manifest> => {
      throwIfAborted(signal);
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
        throwIfAborted(signal);
        const init: RequestInit = signal ? { signal } : {};
        let res = await this.loaderHook.lifecycle.fetch.emit(
          manifestUrl,
          init,
          remoteInfo,
          resourceOptions
            ? {
                ...resourceOptions,
                url: manifestUrl,
                resourceType: 'manifest',
              }
            : undefined,
        );
        throwIfAborted(signal);
        if (!res || !(res instanceof Response)) {
          res = await fetch(manifestUrl, init);
        }
        response = res;
        manifestJson = (await res.json()) as Manifest;
      } catch (err) {
        throwIfAborted(signal);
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

      throwIfAborted(signal);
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

      throwIfAborted(signal);
      this.manifestCache.set(manifestUrl, manifestJson);
      return manifestJson;
    };

    return getManifest();
  }

  private async loadManifestSnapshot(
    manifestUrl: string,
    moduleInfo: Remote,
    resourceOptions?: {
      initiator: ResourceLoadInitiator;
      id: string;
    },
    signal?: AbortSignal,
  ): Promise<ModuleInfo> {
    throwIfAborted(signal);
    const asyncLoadProcess = async (loadSignal?: AbortSignal) => {
      const manifestJson = await this.getManifestJson(
        manifestUrl,
        moduleInfo,
        resourceOptions,
        loadSignal,
      );
      throwIfAborted(loadSignal);
      const remoteSnapshot = generateSnapshotFromManifest(manifestJson, {
        version: manifestUrl,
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
      throwIfAborted(loadSignal);
      return remoteSnapshotRes;
    };

    let load: ManifestLoad = this.manifestLoading[manifestUrl];
    if (!load) {
      const controller = signal ? new AbortController() : undefined;
      const created: ManifestLoad = Promise.resolve().then(() =>
        asyncLoadProcess(controller?.signal),
      );
      const state = {
        controller,
        waiters: new Set<ManifestWaiter>(),
        retained: !signal,
      };
      created[manifestLoadState] = state;
      const settle = (result: Parameters<ManifestWaiter>[0]) => {
        delete created[manifestLoadState];
        for (const finish of state.waiters) finish(result);
        state.waiters.clear();
      };
      void created.then(
        (snapshot) => settle({ snapshot }),
        (error) => {
          // An abandoned load may reject after a replacement has started.
          if (this.manifestLoading[manifestUrl] === created) {
            delete this.manifestLoading[manifestUrl];
          }
          settle({ error });
        },
      );
      this.manifestLoading[manifestUrl] = load = created;
    }
    const state = load[manifestLoadState];
    if (!state) return load;
    if (!signal) {
      // An ordinary loadRemote/preload has no cancellation and must keep the
      // work alive even if every cancellable subscriber leaves.
      state.retained = true;
      return load;
    }
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        state.waiters.delete(finish);
        const reason = getAbortReason(signal);
        if (!state.retained && state.waiters.size === 0) {
          if (this.manifestLoading[manifestUrl] === load) {
            delete this.manifestLoading[manifestUrl];
          }
          state.controller?.abort(reason);
        }
        reject(reason);
      };
      const finish: ManifestWaiter = (result) => {
        signal.removeEventListener('abort', onAbort);
        if ('snapshot' in result) resolve(result.snapshot);
        else reject(result.error);
      };
      state.waiters.add(finish);
      signal.addEventListener('abort', onAbort, { once: true });
    });
  }
}
