import React, { useContext, useMemo } from 'react';
import { RouterContext } from '../provider/context';
import { normalizeBridgeMemoryRoute } from '../memoryRoute';
import { LoggerInstance } from '../utils';

export function createRouterProxy<
  M extends {
    BrowserRouter: React.ComponentType<any>;
    MemoryRouter: React.ComponentType<any>;
    RouterProvider?: React.ComponentType<any>;
  },
>(
  routerModule: M,
): {
  BrowserRouter: (
    props:
      | React.ComponentProps<M['BrowserRouter']>
      | React.ComponentProps<M['MemoryRouter']>,
  ) => React.ReactElement;
  RouterProvider: (
    props: M['RouterProvider'] extends React.ComponentType<infer P>
      ? P
      : Record<string, any>,
  ) => React.ReactElement;
} {
  function WrapperRouter(props: Record<string, any>) {
    const { basename, ...propsRes } = props;
    const routerContextProps = useContext(RouterContext) || {};
    const MemoryRouter =
      routerModule.MemoryRouter as unknown as React.ComponentType<any>;
    const BrowserRouter =
      routerModule.BrowserRouter as unknown as React.ComponentType<any>;

    LoggerInstance.debug('WrapperRouter info >>>', {
      ...routerContextProps,
      routerContextProps,
      WrapperRouterProps: props,
    });

    const normalizedMemory = normalizeBridgeMemoryRoute(
      routerContextProps?.memoryRoute,
    );
    if (normalizedMemory) {
      return (
        <MemoryRouter
          {...propsRes}
          basename={
            normalizedMemory.basename !== '/'
              ? normalizedMemory.basename
              : undefined
          }
          initialEntries={normalizedMemory.initialEntries}
          initialIndex={normalizedMemory.initialIndex}
        />
      );
    }
    return (
      <BrowserRouter
        {...propsRes}
        basename={routerContextProps?.basename || basename}
      />
    );
  }

  function WrapperRouterProvider(props: Record<string, any>) {
    const { router, ...propsRes } = props as { router: any };
    const routerContextProps = useContext(RouterContext) || {};
    const routers = router.routes;
    LoggerInstance.debug('WrapperRouterProvider info >>>', {
      ...routerContextProps,
      routerContextProps,
      WrapperRouterProviderProps: props,
      router,
    });
    const RouterProvider = (routerModule as any)[
      'Router' + 'Provider'
    ] as React.ComponentType<any>;
    const createMemoryRouter = (routerModule as any)['create' + 'MemoryRouter'];
    const createBrowserRouter = (routerModule as any)[
      'create' + 'BrowserRouter'
    ];

    const normalizedMemory = normalizeBridgeMemoryRoute(
      routerContextProps.memoryRoute,
    );
    const memoryKey = normalizedMemory ? JSON.stringify(normalizedMemory) : '';
    const basename = routerContextProps.basename || router?.basename;

    const routerInstance = useMemo(() => {
      if (normalizedMemory) {
        return createMemoryRouter(routers, {
          basename: normalizedMemory.basename,
          initialEntries: normalizedMemory.initialEntries,
          initialIndex: normalizedMemory.initialIndex,
          ...(router?.hydrationData
            ? { hydrationData: router.hydrationData }
            : {}),
        });
      }
      return createBrowserRouter(routers, {
        basename,
        future: router.future,
        window: router.window,
        ...(router?.hydrationData
          ? { hydrationData: router.hydrationData }
          : {}),
      });
    }, [routers, memoryKey, basename, router.future, router.window]);

    return <RouterProvider {...propsRes} router={routerInstance} />;
  }

  return {
    BrowserRouter: WrapperRouter as any,
    RouterProvider: WrapperRouterProvider as any,
  };
}
