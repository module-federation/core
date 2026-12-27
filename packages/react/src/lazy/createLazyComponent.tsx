import type {
  ModuleFederation,
  getInstance,
} from '@module-federation/enhanced/runtime';
import {
  inferAutoPublicPath,
  type BasicProviderModuleInfo,
  type GlobalModuleInfo,
} from '@module-federation/sdk';
import React, { ReactNode, useEffect, useRef, useState } from 'react';
import type { ErrorInfo } from './AwaitDataFetch';
import type { DataFetchParams, NoSSRRemoteInfo } from './types';
import { HydratedStylesheetAssets } from './HydratedStylesheetAssets';

import logger from './logger';
import {
  AwaitDataFetch,
  DelayedLoading,
  transformError,
} from './AwaitDataFetch';
import {
  fetchData,
  getDataFetchItem,
  getDataFetchMapKey,
  getDataFetchInfo,
  getLoadedRemoteInfos,
  resetDataFetchResult,
  setDataFetchItemLoadedStatus,
  wrapDataFetchId,
} from './utils';
import {
  DATA_FETCH_ERROR_PREFIX,
  DATA_FETCH_FUNCTION,
  FS_HREF,
  LOAD_REMOTE_ERROR_PREFIX,
  MF_DATA_FETCH_TYPE,
} from './constant';

export type IProps = {
  id: string;
  instance: ReturnType<typeof getInstance>;
  injectScript?: boolean;
  injectLink?: boolean;
};

export type CreateLazyComponentOptions<T, E extends keyof T> = {
  loader: () => Promise<T>;
  instance: ReturnType<typeof getInstance>;
  loading: React.ReactNode;
  delayLoading?: number;
  fallback: ReactNode | ((errorInfo: ErrorInfo) => ReactNode);
  export?: E;
  dataFetchParams?: DataFetchParams;
  noSSR?: boolean;
  injectScript?: boolean;
  injectLink?: boolean;
};

type ReactKey = { key?: React.Key | null };

type SSRAssetDescriptors = {
  scriptSrcs: string[];
  stylesheetHrefs: string[];
};

function isAbsoluteAssetUrl(url: string): boolean {
  return /^https?:\/\//i.test(url) || url.startsWith('//');
}

function resolveBrowserPublicPath(
  snapshot: NonNullable<GlobalModuleInfo[string]>,
): string {
  const inferFallbackPrefix = (): string => {
    if (
      'remoteEntry' in snapshot &&
      typeof snapshot.remoteEntry === 'string' &&
      isAbsoluteAssetUrl(snapshot.remoteEntry)
    ) {
      return inferAutoPublicPath(snapshot.remoteEntry);
    }
    if (
      'version' in snapshot &&
      typeof snapshot.version === 'string' &&
      isAbsoluteAssetUrl(snapshot.version)
    ) {
      return inferAutoPublicPath(snapshot.version);
    }
    return '';
  };

  if (
    'getPublicPath' in snapshot &&
    typeof snapshot.getPublicPath === 'string' &&
    snapshot.getPublicPath
  ) {
    const fn = snapshot.getPublicPath.trim();
    const evaluated = !fn.startsWith('function')
      ? new Function(fn)()
      : new Function('return ' + fn)()();
    if (typeof evaluated === 'string' && evaluated && evaluated !== 'auto') {
      return evaluated;
    }
    return inferFallbackPrefix();
  }

  if ('publicPath' in snapshot && typeof snapshot.publicPath === 'string') {
    if (snapshot.publicPath === 'auto' || snapshot.publicPath === '') {
      return inferFallbackPrefix();
    }
    return snapshot.publicPath;
  }

  return inferFallbackPrefix();
}

function resolveBrowserAssetUrl(publicPath: string, file: string): string {
  if (isAbsoluteAssetUrl(file)) {
    return file;
  }
  return `${publicPath}${file}`;
}

function getTargetModuleInfo(
  id: string,
  instance?: ModuleFederation,
  resolvedRemoteInfo?: ReturnType<typeof getLoadedRemoteInfos>,
):
  | {
      module: BasicProviderModuleInfo['modules'][0];
      publicPath: string;
      remoteEntry: string;
    }
  | undefined {
  if (!instance) {
    return;
  }
  const loadedRemoteInfo =
    resolvedRemoteInfo || getLoadedRemoteInfos(id, instance);
  if (!loadedRemoteInfo) {
    return;
  }
  const { snapshot } = loadedRemoteInfo;
  if (!snapshot) {
    return;
  }
  const publicPath = resolveBrowserPublicPath(snapshot);
  if (!publicPath) {
    return;
  }
  const modules =
    'modules' in snapshot && Array.isArray(snapshot.modules)
      ? snapshot.modules
      : [];
  const targetModule = modules.find(
    (m) => m.modulePath === loadedRemoteInfo.expose,
  );
  if (!targetModule) {
    return;
  }

  const remoteEntry = 'remoteEntry' in snapshot ? snapshot.remoteEntry : '';
  if (!remoteEntry) {
    return;
  }
  return {
    module: targetModule,
    publicPath,
    remoteEntry,
  };
}

export function collectSSRAssetDescriptors(
  options: IProps,
  resolvedRemoteInfo?: ReturnType<typeof getLoadedRemoteInfos>,
): SSRAssetDescriptors {
  const {
    id,
    injectLink = true,
    injectScript = false,
  } = typeof options === 'string' ? { id: options } : options;
  const stylesheetHrefs: string[] = [];
  const scriptSrcs: string[] = [];
  const instance = options.instance;
  if (!instance || (!injectLink && !injectScript)) {
    return { scriptSrcs, stylesheetHrefs };
  }

  const moduleAndPublicPath = getTargetModuleInfo(
    id,
    instance,
    resolvedRemoteInfo,
  );
  if (!moduleAndPublicPath) {
    return { scriptSrcs, stylesheetHrefs };
  }
  const { module: targetModule, publicPath, remoteEntry } = moduleAndPublicPath;
  if (injectLink) {
    const seenStylesheetHrefs = new Set<string>();
    [
      ...(targetModule.assets?.css?.sync || []),
      ...(targetModule.assets?.css?.async || []),
    ]
      .sort()
      .forEach((file) => {
        const href = resolveBrowserAssetUrl(publicPath, file);
        if (seenStylesheetHrefs.has(href)) {
          return;
        }
        seenStylesheetHrefs.add(href);
        stylesheetHrefs.push(href);
      });
  }

  if (injectScript) {
    scriptSrcs.push(resolveBrowserAssetUrl(publicPath, remoteEntry));
    [...(targetModule.assets?.js?.sync || [])].sort().forEach((file) => {
      scriptSrcs.push(resolveBrowserAssetUrl(publicPath, file));
    });
  }

  return { scriptSrcs, stylesheetHrefs };
}

function renderScriptAssets(scriptSrcs: string[]) {
  return scriptSrcs.map((src) => (
    <script key={src} async={true} src={src} crossOrigin="anonymous" />
  ));
}

export function collectSSRAssets(options: IProps): React.ReactNode[] {
  const { scriptSrcs, stylesheetHrefs } = collectSSRAssetDescriptors(options);
  return [
    ...renderScriptAssets(scriptSrcs),
    ...stylesheetHrefs.map((href) => (
      <link key={href} href={href} rel="stylesheet" type="text/css" />
    )),
  ];
}

function getServerNeedRemoteInfo(
  loadedRemoteInfo: ReturnType<typeof getLoadedRemoteInfos>,
  id: string,
  noSSR?: boolean,
): NoSSRRemoteInfo | undefined {
  if (
    noSSR ||
    (typeof window !== 'undefined' && window.location.href !== window[FS_HREF])
  ) {
    if (!loadedRemoteInfo?.version) {
      throw new Error(`${loadedRemoteInfo?.name} version is empty`);
    }
    const { snapshot } = loadedRemoteInfo;
    if (!snapshot) {
      throw new Error(`${loadedRemoteInfo?.name} snapshot is empty`);
    }
    const dataFetchItem = getDataFetchItem(id);
    const isFetchServer =
      dataFetchItem?.[0]?.[1] === MF_DATA_FETCH_TYPE.FETCH_SERVER;

    if (
      isFetchServer &&
      (!('ssrPublicPath' in snapshot) || !snapshot.ssrPublicPath)
    ) {
      throw new Error(
        `ssrPublicPath is required while fetching ${loadedRemoteInfo?.name} data in SSR project!`,
      );
    }

    if (
      isFetchServer &&
      (!('ssrRemoteEntry' in snapshot) || !snapshot.ssrRemoteEntry)
    ) {
      throw new Error(
        `ssrRemoteEntry is required while loading ${loadedRemoteInfo?.name} data loader in SSR project!`,
      );
    }

    return {
      name: loadedRemoteInfo.name,
      version: loadedRemoteInfo.version,
      ssrPublicPath:
        'ssrPublicPath' in snapshot ? snapshot.ssrPublicPath || '' : '',
      ssrRemoteEntry:
        'ssrRemoteEntry' in snapshot ? snapshot.ssrRemoteEntry || '' : '',
      globalName: loadedRemoteInfo.entryGlobalName,
    };
  }
  return undefined;
}

export function createLazyComponent<T, E extends keyof T>(
  options: CreateLazyComponentOptions<T, E>,
) {
  return createLazyComponentResource(options).Component;
}

// Shared by the public lazy consumer and the unified client-only consumer.
// Kept out of the public entry points.
export function createLazyComponentResource<T, E extends keyof T>(
  options: CreateLazyComponentOptions<T, E> & {
    resolvedRemoteInfo?: ReturnType<typeof getLoadedRemoteInfos>;
    /** Only for resources owned by one consumer mount, never a shared factory. */
    cacheDataForMount?: boolean;
  },
) {
  const { instance, injectScript, injectLink } = options;
  if (!instance) {
    throw new Error('instance is required for createLazyComponent!');
  }

  type ComponentType = T[E] extends (...args: any) => any
    ? Parameters<T[E]>[0] extends undefined
      ? ReactKey
      : Parameters<T[E]>[0] & ReactKey
    : ReactKey;
  type LoadedModule = Record<string, React.FC> & Record<symbol, string>;
  type NoSSRState =
    | { status: 'loading' }
    | {
        status: 'loaded';
        Component: React.FC<Omit<ComponentType, 'key'> & { mfData?: unknown }>;
        data: unknown;
      }
    | { status: 'error'; error: ErrorInfo };
  type NoSSRLoadedState = Extract<NoSSRState, { status: 'loaded' }>;
  const exportName = options?.export || 'default';
  let loaderPromise: Promise<LoadedModule> | undefined;

  const callLoader = () => {
    if (!loaderPromise) {
      logger.debug('callLoader start', Date.now());
      loaderPromise = (async () => {
        const m = (await options.loader()) as LoadedModule;
        logger.debug('callLoader end', Date.now());
        if (!m) {
          throw new Error('load remote failed');
        }
        return m;
      })().catch((error) => {
        loaderPromise = undefined;
        throw error;
      });
    }
    return loaderPromise;
  };

  const getData = async (noSSR?: boolean) => {
    let loadedRemoteInfo: ReturnType<typeof getLoadedRemoteInfos>;
    let moduleId: string;
    try {
      const m = await callLoader();
      moduleId = m && m[Symbol.for('mf_module_id')];
      if (!moduleId) {
        throw new Error('moduleId is empty');
      }
      loadedRemoteInfo =
        options.resolvedRemoteInfo || getLoadedRemoteInfos(moduleId, instance);
      if (!loadedRemoteInfo) {
        throw new Error(`can not find loaded remote('${moduleId}') info!`);
      }
    } catch (e) {
      const errMsg = `${LOAD_REMOTE_ERROR_PREFIX}${e}`;
      logger.debug(e);
      throw new Error(errMsg);
    }
    let dataFetchMapKey: string | undefined;
    try {
      dataFetchMapKey = getDataFetchMapKey(
        getDataFetchInfo({
          name: loadedRemoteInfo.name,
          alias: loadedRemoteInfo.alias,
          id: moduleId,
          remoteSnapshot: loadedRemoteInfo.snapshot,
        }),
        { name: instance.name, version: instance.options.version },
        options.dataFetchParams,
      );
      logger.debug('getData dataFetchMapKey: ', dataFetchMapKey);
      if (!dataFetchMapKey) {
        return;
      }
      const data = await fetchData(
        dataFetchMapKey,
        {
          ...options.dataFetchParams,
          isDowngrade: false,
        },
        getServerNeedRemoteInfo(loadedRemoteInfo, dataFetchMapKey, noSSR),
      );
      setDataFetchItemLoadedStatus(dataFetchMapKey);
      logger.debug('get data res: \n', data);
      return data;
    } catch (err) {
      const errMsg = `${DATA_FETCH_ERROR_PREFIX}${wrapDataFetchId(dataFetchMapKey)}${err}`;
      logger.debug(errMsg);
      throw new Error(errMsg);
    } finally {
      if (noSSR && dataFetchMapKey) {
        resetDataFetchResult(dataFetchMapKey);
      }
    }
  };

  const getNoSSRData = () =>
    getData(true).catch((error) => {
      throw error instanceof Error ? error.message : error;
    });

  const createLoadedComponent = (m: LoadedModule) => {
    const moduleId = m && m[Symbol.for('mf_module_id')];
    const loadedRemoteInfo =
      options.resolvedRemoteInfo || getLoadedRemoteInfos(moduleId, instance);
    loadedRemoteInfo?.snapshot;
    const dataFetchMapKey = loadedRemoteInfo
      ? getDataFetchMapKey(
          getDataFetchInfo({
            name: loadedRemoteInfo.name,
            alias: loadedRemoteInfo.alias,
            id: moduleId,
            remoteSnapshot: loadedRemoteInfo.snapshot,
          }),
          { name: instance.name, version: instance?.options.version },
          options.dataFetchParams,
        )
      : undefined;
    logger.debug('LazyComponent dataFetchMapKey: ', dataFetchMapKey);

    const { scriptSrcs, stylesheetHrefs } = collectSSRAssetDescriptors(
      {
        id: moduleId,
        instance,
        injectLink,
        injectScript,
      },
      options.resolvedRemoteInfo,
    );
    const assets = [
      ...renderScriptAssets(scriptSrcs),
      <HydratedStylesheetAssets key="stylesheets" hrefs={stylesheetHrefs} />,
    ];

    const Com = m[exportName] as React.FC<ComponentType>;
    if (
      exportName in m &&
      (typeof Com === 'function' ||
        (Com &&
          typeof Com === 'object' &&
          [
            Symbol.for('react.memo'),
            Symbol.for('react.forward_ref'),
            Symbol.for('react.lazy'),
          ].includes((Com as any).$$typeof)))
    ) {
      return (props: Omit<ComponentType, 'key'> & { mfData?: unknown }) => (
        <>
          {globalThis.FEDERATION_SSR && dataFetchMapKey && (
            <script
              suppressHydrationWarning
              dangerouslySetInnerHTML={{
                __html: String.raw`
                  globalThis['${DATA_FETCH_FUNCTION}'] = globalThis['${DATA_FETCH_FUNCTION}'] || [];
                  globalThis['${DATA_FETCH_FUNCTION}'].push([${JSON.stringify(dataFetchMapKey)},${JSON.stringify(props.mfData)}]);
                  `,
              }}
            ></script>
          )}
          {globalThis.FEDERATION_SSR && assets}
          <Com {...props} />
        </>
      );
      // eslint-disable-next-line max-lines
    } else {
      throw Error(
        `Make sure that ${moduleId} has the correct export when export is ${String(
          exportName,
        )}`,
      );
    }
  };

  const LazyComponent = React.lazy(async () => {
    const m = await callLoader();
    return {
      default: createLoadedComponent(m),
    };
  });

  const loadClient = async (): Promise<NoSSRLoadedState> => {
    const data = await getNoSSRData();
    const m = await callLoader();
    const Component = createLoadedComponent(m);
    return { status: 'loaded', Component, data };
  };

  let mountDataPromise: ReturnType<typeof getData> | undefined;
  const initialData = () =>
    options.cacheDataForMount
      ? (mountDataPromise ||= getData(options.noSSR))
      : getData(options.noSSR);

  const Component = (props: ComponentType) => {
    const { key, ...args } = props;

    if (!options.noSSR) {
      return (
        <AwaitDataFetch
          resolve={initialData()}
          loading={options.loading}
          delayLoading={options.delayLoading}
          errorElement={options.fallback}
        >
          {/* @ts-expect-error ignore */}
          {(data) => <LazyComponent {...args} mfData={data} />}
        </AwaitDataFetch>
      );
    } else {
      const [state, setState] = useState<NoSSRState>({ status: 'loading' });
      const loadPromiseRef = useRef<Promise<NoSSRLoadedState>>();

      useEffect(() => {
        let isMounted = true;

        loadPromiseRef.current ??= loadClient();

        loadPromiseRef.current.then(
          (loadedState) => {
            if (isMounted) {
              setState(loadedState);
            }
          },
          (error) => {
            if (isMounted) {
              setState({
                status: 'error',
                error: transformError(error as Error),
              });
            }
          },
        );

        return () => {
          isMounted = false;
        };
      }, []);

      if (typeof window === 'undefined') {
        return (
          <DelayedLoading delayLoading={options.delayLoading}>
            {options.loading}
          </DelayedLoading>
        );
      }

      if (state.status === 'error') {
        return (
          <>
            {typeof options.fallback === 'function'
              ? options.fallback(state.error)
              : options.fallback}
          </>
        );
      }

      if (state.status === 'loading') {
        return (
          <DelayedLoading delayLoading={options.delayLoading}>
            {options.loading}
          </DelayedLoading>
        );
      }

      const LoadedComponent = state.Component;
      return <LoadedComponent {...args} mfData={state.data} />;
    }
  };
  return { Component, loadClient };
}
