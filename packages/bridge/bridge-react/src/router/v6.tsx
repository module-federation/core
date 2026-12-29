import React, { useContext, useMemo, useRef } from 'react';
// The upper alias react-router-dom$ into this file avoids the loop
import * as ReactRouterDom from 'react-router-dom/dist/index.js';
import { RouterContext } from '../provider/context';
import { LoggerInstance } from '../utils';
import {
  BridgeBrowserRouterSync,
  BridgeHostNavigationDeltaProvider,
  resolveInitialHostMemoryEntry,
  useBridgeDataRouterSync,
} from './navigation-sync';

function WraperRouter(
  props:
    | Parameters<typeof ReactRouterDom.BrowserRouter>[0]
    | Parameters<typeof ReactRouterDom.MemoryRouter>[0],
) {
  const {
    basename,
    children,
    window: propWindow,
    ...propsRes
  } = props as Parameters<typeof ReactRouterDom.BrowserRouter>[0];
  const routerContextProps = useContext(RouterContext) || {};
  const effectiveBasename = routerContextProps?.basename || basename;
  const navigation = routerContextProps?.navigation;
  const hasNavigation = Boolean(navigation);
  const initialNavigationRef = useRef(navigation);
  initialNavigationRef.current = navigation;
  const hostInitialEntries = useMemo(() => {
    if (!hasNavigation || !initialNavigationRef.current) return undefined;
    return [
      resolveInitialHostMemoryEntry(
        initialNavigationRef.current,
        effectiveBasename,
        propWindow,
      ),
    ];
  }, [hasNavigation, effectiveBasename, propWindow]);

  LoggerInstance.debug(`WraperRouter info >>>`, {
    ...routerContextProps,
    routerContextProps,
    WraperRouterProps: props,
  });

  if (routerContextProps?.memoryRoute) {
    return (
      <ReactRouterDom.MemoryRouter
        {...props}
        initialEntries={[routerContextProps?.memoryRoute.entryPath]}
      />
    );
  }
  if (navigation && hostInitialEntries) {
    const NavigationContext = (ReactRouterDom as Record<string, unknown>)
      .UNSAFE_NavigationContext as React.Context<any> | undefined;
    const content = (
      <>
        <BridgeBrowserRouterSync
          navigation={navigation}
          basename={effectiveBasename}
          useLocation={ReactRouterDom.useLocation}
          useNavigate={ReactRouterDom.useNavigate}
          useNavigationType={ReactRouterDom.useNavigationType}
          hostWindow={propWindow}
        />
        {children}
      </>
    );
    return (
      <ReactRouterDom.MemoryRouter
        {...propsRes}
        basename={effectiveBasename}
        initialEntries={hostInitialEntries}
      >
        {NavigationContext ? (
          <BridgeHostNavigationDeltaProvider
            navigation={navigation}
            NavigationContext={NavigationContext}
            hostWindow={propWindow}
          >
            {content}
          </BridgeHostNavigationDeltaProvider>
        ) : (
          content
        )}
      </ReactRouterDom.MemoryRouter>
    );
  }
  return (
    <ReactRouterDom.BrowserRouter
      {...propsRes}
      window={propWindow}
      basename={effectiveBasename}
    >
      {children}
    </ReactRouterDom.BrowserRouter>
  );
}

function WraperRouterProvider(
  props: Parameters<typeof ReactRouterDom.RouterProvider>[0],
) {
  const { router, ...propsRes } = props;
  const routerContextProps = useContext(RouterContext) || {};
  const routers = router.routes;
  const effectiveBasename = routerContextProps.basename || router.basename;
  const memoryEntryPath = routerContextProps.memoryRoute?.entryPath;
  const isMemoryRoute = Boolean(routerContextProps.memoryRoute);
  const navigation = routerContextProps.navigation;
  const hasNavigation = Boolean(navigation);
  const initialNavigationRef = useRef(navigation);
  initialNavigationRef.current = navigation;
  LoggerInstance.debug(`WraperRouterProvider info >>>`, {
    ...routerContextProps,
    routerContextProps,
    WraperRouterProviderProps: props,
    router,
  });
  const RouterProvider = (ReactRouterDom as any)['Router' + 'Provider'];
  const createMemoryRouter = (ReactRouterDom as any)['create' + 'MemoryRouter'];
  const createBrowserRouter = (ReactRouterDom as any)[
    'create' + 'BrowserRouter'
  ];

  const routerInstance = useMemo(() => {
    if (isMemoryRoute) {
      return createMemoryRouter(routers, {
        initialEntries: [memoryEntryPath],
      });
    }
    if (hasNavigation && initialNavigationRef.current) {
      return createMemoryRouter(routers, {
        basename: effectiveBasename,
        future: router.future,
        initialEntries: [
          resolveInitialHostMemoryEntry(
            initialNavigationRef.current,
            effectiveBasename,
            router.window,
          ),
        ],
      });
    }
    return createBrowserRouter(routers, {
      // In host app, the routerContextProps is {}, so we should use router.basename as fallback
      basename: effectiveBasename,
      future: router.future,
      window: router.window,
    });
  }, [
    isMemoryRoute,
    hasNavigation,
    memoryEntryPath,
    routers,
    effectiveBasename,
    router.future,
    router.window,
    createMemoryRouter,
    createBrowserRouter,
  ]);

  useBridgeDataRouterSync(
    routerInstance,
    navigation,
    effectiveBasename,
    isMemoryRoute,
    router.window,
  );

  if (isMemoryRoute) {
    return <RouterProvider router={routerInstance} />;
  }
  return <RouterProvider {...propsRes} router={routerInstance} />;
}

// export * from 'react-router-dom/dist/index.js';
export * from 'react-router-dom/';
export { WraperRouter as BrowserRouter };
export { WraperRouterProvider as RouterProvider };
