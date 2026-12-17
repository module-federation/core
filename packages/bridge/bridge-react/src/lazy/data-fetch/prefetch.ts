import type { getInstance } from '@module-federation/enhanced/runtime';
import {
  getDataFetchInfo,
  getDataFetchItem,
  getDataFetchMap,
  getDataFetchMapKey,
  initDataFetchMap,
} from '../utils';
import logger from '../logger';
import { helpers } from '@module-federation/enhanced/runtime';
import { MF_DATA_FETCH_STATUS, MF_DATA_FETCH_TYPE } from '../constant';
import type { DataFetchParams } from '../types';

export type PrefetchOptions = {
  id: string;
  instance: ReturnType<typeof getInstance>;
  dataFetchParams?: Partial<DataFetchParams>;
  /**
   * Preload target expose sync JS & CSS assets in parallel.
   * @default true
   */
  preloadComponentResource?: boolean;
  /**
   * Target navigation URL forwarded to `fetchData(params, ctx)` as `ctx.url`.
   * Defaults to `window.location.href` when omitted (e.g. initial-load prefetch).
   */
  url?: string;
  /**
   * Host mount basename prefix (e.g. `'/shop'`) forwarded to `fetchData(params, ctx)`
   * so application-level data loaders can resolve the remote-relative pathname.
   */
  basename?: string;
};

function normalizeExposeKey(expose: string): string {
  if (!expose || expose === '.' || expose === './') return '.';
  return expose.startsWith('./') ? expose : `./${expose.replace(/^\/+/, '')}`;
}

function getCandidateDataExposes(expose: string, isBrowser: boolean): string[] {
  const normalized = normalizeExposeKey(expose);
  const serverExpose = normalized === '.' ? './data' : `${normalized}.data`;
  const clientExpose = `${serverExpose}.client`;
  return isBrowser ? [clientExpose, serverExpose] : [serverExpose];
}

function inspectSnapshotForDataExpose(
  remoteSnapshot: unknown,
  expose: string,
  isBrowser: boolean,
): { hasModuleList: boolean; dataExpose?: string; isBridge: boolean } {
  if (
    !remoteSnapshot ||
    typeof remoteSnapshot !== 'object' ||
    !('modules' in remoteSnapshot) ||
    !Array.isArray((remoteSnapshot as { modules?: unknown }).modules)
  ) {
    return { hasModuleList: false, isBridge: false };
  }
  const modules = (remoteSnapshot as { modules: Array<Record<string, any>> })
    .modules;
  const normalized = normalizeExposeKey(expose);
  const target = modules.find(
    (m) =>
      normalizeExposeKey(String(m?.modulePath || m?.moduleName || '')) ===
      normalized,
  );
  const isBridge = target?.render === 'bridge';
  const candidates = getCandidateDataExposes(expose, isBrowser);
  for (const candidate of candidates) {
    const matched = modules.find(
      (m) =>
        normalizeExposeKey(String(m?.modulePath || m?.moduleName || '')) ===
        candidate,
    );
    if (matched) {
      return { hasModuleList: true, dataExpose: candidate, isBridge };
    }
  }
  return { hasModuleList: true, isBridge };
}

export async function prefetch(options: PrefetchOptions) {
  const { instance, id, dataFetchParams } = options;
  const preloadComponentResource = options.preloadComponentResource !== false;

  if (!id) {
    logger.error('id is required for prefetch!');
    return;
  }
  if (!instance) {
    logger.error('instance is required for prefetch!');
    return;
  }
  const matchedRemoteInfo = helpers.utils.matchRemoteWithNameAndExpose(
    instance.options.remotes,
    id,
  );
  if (!matchedRemoteInfo) {
    logger.error(`Can not found '${id}' in instance.options.remotes!`);
    return;
  }
  const { remote, expose } = matchedRemoteInfo;
  const { remoteSnapshot, globalSnapshot } =
    await instance.snapshotHandler.loadRemoteSnapshotInfo({
      moduleInfo: remote,
      id,
    });

  if (preloadComponentResource) {
    const remoteInfo = helpers.utils.getRemoteInfo(remote);

    Promise.resolve(
      instance.remoteHandler.hooks.lifecycle.generatePreloadAssets.emit({
        origin: instance,
        preloadOptions: {
          remote,
          preloadConfig: {
            nameOrAlias: remote.name,
            exposes: [expose],
          },
        },
        remote,
        remoteInfo,
        globalSnapshot,
        remoteSnapshot,
      }),
    ).then((assets) => {
      if (assets) {
        helpers.utils.preloadAssets(remoteInfo, instance, assets);
      }
    });
  }

  const isBrowser = typeof window !== 'undefined';
  const resolvedUrl =
    options.url ||
    (isBrowser && window.location?.href ? window.location.href : undefined);
  const prefetchContext = {
    isPrefetch: true as const,
    ...(resolvedUrl ? { url: resolvedUrl } : {}),
    ...(options.basename !== undefined ? { basename: options.basename } : {}),
  };

  initDataFetchMap();
  const dataFetchMap = getDataFetchMap();
  const dataFetchInfo = getDataFetchInfo({
    name: remote.name,
    alias: remote.alias,
    id,
    remoteSnapshot,
  });
  const dataFetchMapKey = getDataFetchMapKey(
    dataFetchInfo,
    {
      name: instance.name,
      version: instance.options.version,
    },
    dataFetchParams as DataFetchParams | undefined,
  );

  // Fast path: load remoteEntry via `module.getEntry()` WITHOUT calling `init(shareScope)`
  // and invoke `<expose>.data(.client)` directly so prefetch works before any component renders
  // and works for both Bridge apps (`render: 'bridge'`) and React components.
  const remoteHandler = instance.remoteHandler as unknown as
    | {
        getRemoteModuleAndOptions?: (opts: { id: string }) => Promise<{
          module: {
            getEntry: (expose?: string) => Promise<{
              get?: (expose: string) => unknown;
            }>;
          };
        }>;
      }
    | undefined;

  if (typeof remoteHandler?.getRemoteModuleAndOptions === 'function') {
    const snapshotMatch = inspectSnapshotForDataExpose(
      remoteSnapshot,
      expose,
      isBrowser,
    );
    if (!snapshotMatch.hasModuleList || snapshotMatch.dataExpose) {
      const candidates = snapshotMatch.dataExpose
        ? [snapshotMatch.dataExpose]
        : getCandidateDataExposes(expose, isBrowser);
      try {
        const { module } = await remoteHandler.getRemoteModuleAndOptions({
          id,
        });
        const remoteEntryExports = await module.getEntry(candidates[0]);
        if (
          remoteEntryExports &&
          typeof remoteEntryExports.get === 'function'
        ) {
          for (const dataExpose of candidates) {
            try {
              const factory = await remoteEntryExports.get(dataExpose);
              const mod = (
                typeof factory === 'function' ? await factory() : factory
              ) as { fetchData?: (...args: any[]) => unknown } | undefined;
              if (mod && typeof mod.fetchData === 'function') {
                const callParams =
                  !snapshotMatch.isBridge && dataFetchMapKey
                    ? {
                        ...dataFetchParams,
                        _id: dataFetchMapKey,
                        isDowngrade: false,
                      }
                    : dataFetchParams
                      ? { ...dataFetchParams }
                      : undefined;
                const dataPromise = Promise.resolve().then(() =>
                  mod.fetchData!(callParams, prefetchContext),
                );
                dataPromise.catch(() => {});

                // For non-bridge React components, also seed the in-flight promise slot
                // so mounting `<LazyComponent />` reuses the exact prefetched promise.
                if (
                  !snapshotMatch.isBridge &&
                  dataFetchMap &&
                  dataFetchMapKey &&
                  !dataFetchMap[dataFetchMapKey]?.[1]?.[0]
                ) {
                  const existingItem =
                    dataFetchMap[dataFetchMapKey] ||
                    getDataFetchItem(dataFetchMapKey);
                  const getterTuple = existingItem?.[0] || [
                    async () => mod.fetchData as any,
                    MF_DATA_FETCH_TYPE.FETCH_CLIENT,
                    Promise.resolve(mod.fetchData as any),
                  ];
                  dataFetchMap[dataFetchMapKey] = [
                    getterTuple,
                    [dataPromise],
                    MF_DATA_FETCH_STATUS.LOADING,
                  ];
                  dataPromise.then(
                    () => {
                      if (dataFetchMap[dataFetchMapKey]) {
                        dataFetchMap[dataFetchMapKey][2] =
                          MF_DATA_FETCH_STATUS.LOADED;
                      }
                    },
                    () => {
                      if (dataFetchMap[dataFetchMapKey]) {
                        dataFetchMap[dataFetchMapKey][1] = undefined;
                        dataFetchMap[dataFetchMapKey][2] =
                          MF_DATA_FETCH_STATUS.AWAIT;
                      }
                    },
                  );
                }
                return dataPromise;
              }
            } catch {
              // try next candidate expose
            }
          }
        }
      } catch {
        // fallback to legacy dataFetchMap path below if getEntry isn't mocked/available
      }
    }
  }

  if (!dataFetchMap || !dataFetchMapKey) {
    return;
  }

  const dataFetchItem =
    dataFetchMap[dataFetchMapKey] || getDataFetchItem(dataFetchMapKey);
  if (!dataFetchItem) {
    return;
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const [getDataFetchGetter, _type, getDataFetchPromise] = dataFetchItem[0];

  let _getDataFetchPromise = getDataFetchPromise;
  if (!getDataFetchPromise) {
    if (!getDataFetchGetter) {
      return;
    }
    _getDataFetchPromise = getDataFetchGetter();
  }

  const dataPromise = _getDataFetchPromise!.then((dataFetchFn) => {
    return (dataFetchFn as (...args: any[]) => Promise<unknown>)(
      {
        ...dataFetchParams,
        _id: dataFetchMapKey,
        isDowngrade: false,
      },
      prefetchContext,
    );
  });
  dataPromise.catch(() => {});
  return dataPromise;
}
