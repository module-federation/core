import { injectDataFetch } from './inject-data-fetch';
import {
  getDataFetchInfo,
  initDataFetchMap,
  getDataFetchItem,
  getDataFetchMap,
  isCSROnly,
  getDataFetchMapKey,
  isDataLoaderExpose,
  loadDataFetchModule,
  isServerEnv,
} from '../utils';
import logger from '../logger';
import {
  MF_DATA_FETCH_TYPE,
  MF_DATA_FETCH_STATUS,
  DATA_FETCH_CLIENT_SUFFIX,
} from '../constant';

import type { MF_DATA_FETCH_MAP_VALUE } from '../types';
import type { ModuleFederationRuntimePlugin } from '@module-federation/enhanced/runtime';

/** Initialize a completed load without replaying runtime lifecycle hooks. */
export function initializeRemoteDataFetch(args: {
  id: string;
  moduleInfo: { name: string; alias?: string };
  remoteSnapshot?: import('@module-federation/sdk').ModuleInfo;
  host: import('@module-federation/enhanced/runtime').ModuleFederation;
}) {
  initDataFetchMap();
  const { id, moduleInfo, remoteSnapshot, host } = args;
  if (typeof id === 'string' && isDataLoaderExpose(id)) {
    return;
  }
  if (
    !remoteSnapshot ||
    !id ||
    !('modules' in remoteSnapshot) ||
    !Array.isArray(remoteSnapshot.modules)
  ) {
    return;
  }

  const { name, alias } = moduleInfo;
  // Bridge application exposes (`render === 'bridge'`) do not inject top-level
  // `props.mfData` on mount; their sibling `.data(.client)` is triggered explicitly
  // via `prefetch()` / EarlyRuntime rather than `autoFetchDataPlugin`.
  const normalizedTargetExpose = (() => {
    const regex = new RegExp(`^${name}(/[^/].*|)$`);
    const nameOrAlias = regex.test(id) ? name : alias || name;
    const suffix = id.replace(nameOrAlias, '');
    return suffix.startsWith('/') ? `./${suffix.slice(1)}` : '.';
  })();
  const targetModule = remoteSnapshot.modules.find((mod: any) => {
    const modPath =
      typeof mod?.modulePath === 'string'
        ? mod.modulePath
        : mod?.moduleName
          ? `./${String(mod.moduleName).replace(/^\.\//, '')}`
          : '';
    return modPath === normalizedTargetExpose;
  });
  if ((targetModule as { render?: string } | undefined)?.render === 'bridge') {
    return;
  }

  const dataFetchInfo = getDataFetchInfo({
    name,
    alias,
    id,
    remoteSnapshot,
  });
  if (!dataFetchInfo) {
    return;
  }
  const { dataFetchId, dataFetchName } = dataFetchInfo;

  const dataFetchMapKey = getDataFetchMapKey(dataFetchInfo, {
    name: host.name,
    version: host.options.version,
  });
  logger.debug('======= auto fetch plugin dataFetchMapKey: ', dataFetchMapKey);

  if (!dataFetchMapKey) {
    return;
  }

  const dataFetchItem = getDataFetchItem(dataFetchMapKey);
  if (dataFetchItem) {
    return;
  }

  const dataFetchMap = getDataFetchMap();
  const hasSSRAsset = Boolean(remoteSnapshot.ssrRemoteEntry);
  const hasDataFetchClient = Boolean(
    remoteSnapshot.modules.find(
      (module: any) =>
        module.moduleName === `${dataFetchName}${DATA_FETCH_CLIENT_SUFFIX}`,
    ),
  );
  const hasDataFetchServer = Boolean(
    remoteSnapshot.modules.find(
      (module: any) => module.moduleName === dataFetchName,
    ),
  );
  const downgradeType = hasDataFetchClient
    ? MF_DATA_FETCH_TYPE.FETCH_CLIENT
    : hasSSRAsset
      ? MF_DATA_FETCH_TYPE.FETCH_SERVER
      : MF_DATA_FETCH_TYPE.FETCH_CLIENT;
  let finalDataFetchId = dataFetchId;

  if (!isServerEnv()) {
    finalDataFetchId =
      downgradeType === MF_DATA_FETCH_TYPE.FETCH_CLIENT
        ? hasDataFetchClient
          ? `${dataFetchId}${DATA_FETCH_CLIENT_SUFFIX}`
          : dataFetchId
        : dataFetchId;
  } else if (hasDataFetchClient && !hasDataFetchServer) {
    // Client-only `.data.client` must never be loaded on the SSR server.
    return;
  }

  const getDataFetchGetter = () => loadDataFetchModule(host, finalDataFetchId);

  const dataFetchFnItem: MF_DATA_FETCH_MAP_VALUE[0] = [
    getDataFetchGetter,
    downgradeType,
  ];

  // server client must execute
  if (typeof window === 'undefined' || isCSROnly()) {
    dataFetchFnItem.push(getDataFetchGetter());
  }

  dataFetchMap[dataFetchMapKey] = [
    dataFetchFnItem,
    undefined,
    MF_DATA_FETCH_STATUS.AWAIT,
  ];

  return;
}

const autoFetchData: () => ModuleFederationRuntimePlugin = () => {
  initDataFetchMap();
  injectDataFetch();
  return {
    name: 'auto-fetch-data-plugin',
    afterLoadSnapshot(args: any) {
      initializeRemoteDataFetch(args);
      return args;
    },
  };
};

export default autoFetchData;
