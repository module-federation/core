import * as React from 'react';
import type { BridgeOperationContext } from '@module-federation/bridge-shared';
import type {
  ErrorFallbackProps,
  ProviderParams,
  RenderParams,
  BridgeSSRRequest,
} from '../types';
import { ErrorBoundary } from '../error-boundary';
import { resolveInitialBridgeLocation } from '../routing/path';
import { RouterContext, type BridgeRouterContextValue } from './context';
import type { federationRuntime } from './plugin';

export interface CreateBridgeElementMeta {
  isSSR?: boolean;
  ssrUrl?: string;
}

/** The same pure React tree is used by browser rendering and Node/Edge streaming. */
export function createBridgeElement<T>(
  RootComponent: React.ComponentType<T>,
  instance: typeof federationRuntime.instance,
) {
  const RawComponent = (info: {
    propsInfo: T;
    appInfo: ProviderParams;
    meta?: CreateBridgeElementMeta;
  }) => {
    const { appInfo, propsInfo, meta, ...restProps } = info;
    const { moduleName, memoryRoute, navigation, basename = '/' } = appInfo;
    const isSSR = Boolean(meta?.isSSR);
    const initialLocation = resolveInitialBridgeLocation({
      url: meta?.ssrUrl,
      basename,
      memoryRoute,
    });
    const contextValue: BridgeRouterContextValue = {
      moduleName,
      basename: initialLocation.basename,
      routerBasename: initialLocation.routerBasename,
      memoryRoute,
      normalizedMemoryRoute: initialLocation.memoryRoute,
      initialLocation,
      // Memory-routed mounts are isolated from the host browser URL.
      navigation: memoryRoute ? undefined : navigation,
      isSSR,
    };
    return (
      <RouterContext.Provider value={contextValue}>
        <RootComponent {...propsInfo} basename={basename} {...restProps} />
      </RouterContext.Provider>
    );
  };

  const DefaultFallback = ({ error }: ErrorFallbackProps) => (
    <div role="alert">
      <p>Something went wrong:</p>
      <pre style={{ color: 'red' }}>
        {error instanceof Error ? error.message : String(error)}
      </pre>
    </div>
  );

  const omitHostFallback = <P extends Record<string, unknown>>(props: P) => {
    const nextProps = { ...props };
    delete nextProps.fallback;
    return nextProps;
  };

  const BridgeWrapper = ({
    basename,
    moduleName,
    memoryRoute,
    navigation,
    propsInfo,
    meta,
  }: {
    basename?: string;
    moduleName?: string;
    memoryRoute?: ProviderParams['memoryRoute'];
    navigation?: ProviderParams['navigation'];
    propsInfo: T;
    meta?: CreateBridgeElementMeta;
  }) => (
    <ErrorBoundary FallbackComponent={DefaultFallback}>
      <RawComponent
        appInfo={{
          moduleName,
          basename,
          memoryRoute,
          navigation,
        }}
        propsInfo={propsInfo}
        meta={meta}
      />
    </ErrorBoundary>
  );

  // Keep the producer tree identical across stream rendering, hydration and
  // later updates. Framework renderers receive this tree, never a Host element.
  const createElement = (
    info: ProviderParams,
    propsInfo: Record<string, unknown>,
    eventInfo: RenderParams | BridgeSSRRequest,
    operationContext: BridgeOperationContext,
    meta?: CreateBridgeElementMeta,
  ) => {
    const { basename, moduleName, memoryRoute, navigation } = info;
    const beforeBridgeRenderRes =
      instance?.bridgeHook?.lifecycle?.beforeBridgeRender?.emit(
        eventInfo,
        operationContext,
      ) || {};
    return (
      <BridgeWrapper
        basename={basename}
        moduleName={moduleName}
        memoryRoute={memoryRoute}
        navigation={navigation}
        meta={meta}
        propsInfo={
          {
            ...omitHostFallback(propsInfo),
            basename,
            ...(beforeBridgeRenderRes as any)?.extraProps,
          } as T
        }
      />
    );
  };

  return createElement;
}
