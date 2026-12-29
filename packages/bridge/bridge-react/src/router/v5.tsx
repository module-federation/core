import React, { useContext, useMemo, useRef } from 'react';
// The upper alias react-router-dom$ into this file avoids the loop
// @ts-ignore
import * as ReactRouterDom from 'react-router-dom/index.js';
import { RouterContext } from '../provider/context';
import { LoggerInstance } from '../utils';
import {
  BridgeBrowserRouterV5Sync,
  resolveInitialHostV5MemoryEntry,
} from './navigation-sync';

function WraperRouter(props: Record<string, unknown>) {
  const { basename, children, ...propsRes } = props;
  const routerContextProps = useContext(RouterContext) || {};
  const effectiveBasename =
    routerContextProps?.basename || (basename as string | undefined);
  const navigation = routerContextProps?.navigation;
  const MemoryRouter =
    ReactRouterDom.MemoryRouter as unknown as React.ComponentType<any>;
  const BrowserRouter =
    ReactRouterDom.BrowserRouter as unknown as React.ComponentType<any>;
  const useLocation = (ReactRouterDom as Record<string, unknown>)
    .useLocation as
    | (() => {
        pathname: string;
        search: string;
        hash: string;
        state?: unknown;
        key?: string;
      })
    | undefined;
  const useHistory = (ReactRouterDom as Record<string, unknown>).useHistory as
    | (() => {
        action?: string;
        replace: (to: string, state?: unknown) => void;
        go?: (delta: number) => void;
        goBack?: () => void;
        goForward?: () => void;
      })
    | undefined;
  const hasNavigation = Boolean(navigation);
  const initialNavigationRef = useRef(navigation);
  initialNavigationRef.current = navigation;
  const hostInitialEntries = useMemo(() => {
    if (!hasNavigation || !initialNavigationRef.current) return undefined;
    return [
      resolveInitialHostV5MemoryEntry(
        initialNavigationRef.current,
        effectiveBasename,
      ),
    ];
  }, [hasNavigation, effectiveBasename]);

  LoggerInstance.debug(`WraperRouter info >>>`, {
    ...routerContextProps,
    routerContextProps,
    WraperRouterProps: props,
  });

  if (routerContextProps?.memoryRoute) {
    return (
      <MemoryRouter
        {...props}
        initialEntries={[routerContextProps?.memoryRoute.entryPath]}
      />
    );
  }
  if (
    navigation &&
    hostInitialEntries &&
    typeof useLocation === 'function' &&
    typeof useHistory === 'function'
  ) {
    return (
      <MemoryRouter {...propsRes} initialEntries={hostInitialEntries}>
        <BridgeBrowserRouterV5Sync
          navigation={navigation}
          basename={effectiveBasename}
          useLocation={useLocation}
          useHistory={useHistory}
        />
        {children as React.ReactNode}
      </MemoryRouter>
    );
  }
  return (
    <BrowserRouter {...propsRes} basename={effectiveBasename}>
      {children as React.ReactNode}
    </BrowserRouter>
  );
}

// @ts-ignore
// because export directly from react-router-dom/index.js will cause build falied.
// it will be replace by react-router-dom/index.js in building phase
export * from 'react-router-dom/';

export { WraperRouter as BrowserRouter };
