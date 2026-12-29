import React, { useContext, useMemo, useRef } from 'react';
// The upper alias react-router$ into this file avoids the loop
// React Router v7 uses different dist structure, we'll import from the main entry
import * as ReactRouterDom from 'react-router';
import { RouterContext } from '../provider/context';
import { LoggerInstance } from '../utils';
import {
  BridgeBrowserRouterSync,
  BridgeHostNavigationDeltaProvider,
  resolveInitialHostMemoryEntry,
  useBridgeDataRouterSync,
} from './navigation-sync';

function WraperRouter(props: Record<string, unknown>) {
  const { basename, children, window: propWindow, ...propsRes } = props;
  const routerContextProps = useContext(RouterContext) || {};
  const effectiveBasename =
    routerContextProps?.basename || (basename as string | undefined);
  const navigation = routerContextProps?.navigation;
  const MemoryRouter =
    ReactRouterDom.MemoryRouter as unknown as React.ComponentType<any>;
  const BrowserRouter =
    ReactRouterDom.BrowserRouter as unknown as React.ComponentType<any>;
  const initialNavigationRef = useRef(navigation);
  initialNavigationRef.current = navigation;
  const hasNavigation = Boolean(navigation);
  const hostInitialEntries = useMemo(() => {
    if (!hasNavigation || !initialNavigationRef.current) return undefined;
    return [
      resolveInitialHostMemoryEntry(
        initialNavigationRef.current,
        effectiveBasename,
        propWindow as Window | undefined,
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
      <MemoryRouter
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
          hostWindow={propWindow as Window | undefined}
        />
        {children as React.ReactNode}
      </>
    );
    return (
      <MemoryRouter
        {...propsRes}
        basename={effectiveBasename}
        initialEntries={hostInitialEntries}
      >
        {NavigationContext ? (
          <BridgeHostNavigationDeltaProvider
            navigation={navigation}
            NavigationContext={NavigationContext}
            hostWindow={propWindow as Window | undefined}
          >
            {content}
          </BridgeHostNavigationDeltaProvider>
        ) : (
          content
        )}
      </MemoryRouter>
    );
  }
  return (
    <BrowserRouter
      {...propsRes}
      window={propWindow}
      basename={effectiveBasename}
    >
      {children as React.ReactNode}
    </BrowserRouter>
  );
}

function WraperRouterProvider(props: Record<string, unknown>) {
  const { router, ...propsRes } = props as { router: any };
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
  const RouterProvider = (ReactRouterDom as any)[
    'Router' + 'Provider'
  ] as React.ComponentType<any>;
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

// Export all from react-router for v7 compatibility
export * from 'react-router';
export { WraperRouter as BrowserRouter };
export { WraperRouterProvider as RouterProvider };
