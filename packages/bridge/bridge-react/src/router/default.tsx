import React, { useContext, useMemo } from 'react';
// The upper alias react-router-dom$ into this file avoids the loop
import * as ReactRouterDom from 'react-router-dom/';
import { RouterContext } from '../provider/context';
import { LoggerInstance } from '../utils';
import {
  BridgeBrowserRouterSync,
  useBridgeDataRouterSync,
} from './navigation-sync';

function WrapperRouter(
  props:
    | Parameters<typeof ReactRouterDom.BrowserRouter>[0]
    | Parameters<typeof ReactRouterDom.MemoryRouter>[0],
) {
  const { basename, children, ...propsRes } = props;
  const routerContextProps = useContext(RouterContext) || {};
  const effectiveBasename = routerContextProps?.basename || basename;
  const navigation = routerContextProps?.navigation;

  LoggerInstance.debug(`WrapperRouter info >>>`, {
    ...routerContextProps,
    routerContextProps,
    WrapperRouterProps: props,
  });

  if (routerContextProps?.memoryRoute) {
    return (
      <ReactRouterDom.MemoryRouter
        {...props}
        initialEntries={[routerContextProps?.memoryRoute.entryPath]}
      />
    );
  }
  return (
    <ReactRouterDom.BrowserRouter {...propsRes} basename={effectiveBasename}>
      {navigation ? (
        <BridgeBrowserRouterSync
          navigation={navigation}
          basename={effectiveBasename}
          useLocation={ReactRouterDom.useLocation}
          useNavigate={ReactRouterDom.useNavigate}
        />
      ) : null}
      {children}
    </ReactRouterDom.BrowserRouter>
  );
}

function WrapperRouterProvider(
  props: Parameters<typeof ReactRouterDom.RouterProvider>[0],
) {
  const { router, ...propsRes } = props;
  const routerContextProps = useContext(RouterContext) || {};
  const routers = router.routes;
  const effectiveBasename = routerContextProps.basename || router?.basename;
  const memoryEntryPath = routerContextProps.memoryRoute?.entryPath;
  const isMemoryRoute = Boolean(routerContextProps.memoryRoute);
  LoggerInstance.debug(`WrapperRouterProvider info >>>`, {
    ...routerContextProps,
    routerContextProps,
    WrapperRouterProviderProps: props,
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
    return createBrowserRouter(routers, {
      basename: effectiveBasename,
      future: router.future,
      window: router.window,
    });
  }, [
    isMemoryRoute,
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
    routerContextProps.navigation,
    effectiveBasename,
    isMemoryRoute,
  );

  if (isMemoryRoute) {
    return <RouterProvider router={routerInstance} />;
  }
  return <RouterProvider {...propsRes} router={routerInstance} />;
}

export * from 'react-router-dom/';

export { WrapperRouter as BrowserRouter };
export { WrapperRouterProvider as RouterProvider };
