import React, { useContext, useEffect, useMemo, useRef } from 'react';
import type { BridgeNavigation, BridgeNavigationSnapshot } from '../types';
import {
  createHostRouterInstanceAdapter,
  invokeBridgeNavigate,
  isBridgeNavigation,
  isDataRouterLike,
  isHostRouterHooksInput,
  isHostRouterInstanceWrapper,
  isTanStackRouterLike,
  type BridgeHostRouterHooksInput,
  type BridgeHostRouterInput,
} from './navigation';
import {
  formatBridgeLocation,
  inferBasenameFromSplat,
  joinBasename,
  normalizeBasename,
  stripBasename,
} from './path';

export interface ResolvedHostBridgeRouter {
  /** Resolved mount basename for the remote, if known by the host router. */
  basename?: string;
  /** Stable bidirectional host navigation channel. */
  navigation?: BridgeNavigation;
}

export const BridgeHostRouterContext =
  /* @__PURE__ */ React.createContext<ResolvedHostBridgeRouter | null>(null);

function useHooksHostRouterAdapter(
  input: BridgeHostRouterHooksInput | undefined,
): ResolvedHostBridgeRouter | undefined {
  const routerBase = normalizeBasename(input?.routerBasename);
  const localLocation = input ? formatBridgeLocation(input.location) : '/';
  const fullLocation = input
    ? routerBase !== '/' &&
      stripBasename(localLocation, routerBase) === undefined
      ? joinBasename(localLocation, routerBase)
      : localLocation
    : '/';
  const locationKey =
    input && typeof input.location === 'object'
      ? input.location.key
      : undefined;
  const locationState =
    input && typeof input.location === 'object'
      ? input.location.state
      : undefined;

  const currentRef = useRef({
    fullLocation,
    locationState,
    locationKey,
    getSnapshot: input?.getSnapshot,
    navigate: input?.navigate,
    go: input?.go,
    routerBase,
    createHref: input?.createHref,
    navigateStyle: input?.navigateStyle,
  });
  currentRef.current = {
    fullLocation,
    locationState,
    locationKey,
    getSnapshot: input?.getSnapshot,
    navigate: input?.navigate,
    go: input?.go,
    routerBase,
    createHref: input?.createHref,
    navigateStyle: input?.navigateStyle,
  };

  const state = useMemo(() => {
    const listeners = new Set<() => void>();
    const adapter: BridgeNavigation = {
      createHref: (to: string) =>
        currentRef.current.createHref ? currentRef.current.createHref(to) : to,
      getLocation: () =>
        currentRef.current.getSnapshot
          ? currentRef.current.getSnapshot().url
          : currentRef.current.fullLocation,
      getSnapshot: (): BridgeNavigationSnapshot =>
        currentRef.current.getSnapshot
          ? currentRef.current.getSnapshot()
          : {
              url: currentRef.current.fullLocation,
              state: currentRef.current.locationState,
              ...(currentRef.current.locationKey !== undefined
                ? { key: currentRef.current.locationKey }
                : {}),
            },
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      navigate: (
        to: string | number,
        navOptions?: { replace?: boolean; state?: unknown },
      ) => {
        const nav = currentRef.current.navigate;
        if (!nav) return;
        if (typeof to === 'number') {
          return invokeBridgeNavigate(nav, to, {
            style: currentRef.current.navigateStyle,
          });
        }
        const target = stripBasename(to, currentRef.current.routerBase);
        if (target === undefined) {
          throw new Error(
            'Remote navigation is outside the host Router basename.',
          );
        }
        return invokeBridgeNavigate(nav, target, {
          replace: navOptions?.replace,
          ...(navOptions && 'state' in navOptions
            ? { state: navOptions.state }
            : {}),
          style: currentRef.current.navigateStyle,
        });
      },
      go: (delta: number) => {
        if (currentRef.current.go) {
          return currentRef.current.go(delta);
        }
        const nav = currentRef.current.navigate;
        if (nav && currentRef.current.navigateStyle !== 'object') {
          return invokeBridgeNavigate(nav, delta, {
            style: currentRef.current.navigateStyle,
          });
        }
        if (typeof window !== 'undefined') {
          window.history.go(delta);
        }
      },
    };
    return { adapter, listeners };
  }, []);

  const externalSubscribe = input?.subscribe;
  useEffect(() => {
    if (!input) return;
    for (const listener of state.listeners) listener();
  }, [Boolean(input), state, fullLocation, locationKey, locationState]);

  useEffect(() => {
    if (!externalSubscribe) return;
    return externalSubscribe(() => {
      for (const listener of state.listeners) listener();
    });
  }, [externalSubscribe, state]);

  const basename = useMemo(() => {
    if (!input) return undefined;
    if (input.basename !== undefined) {
      return normalizeBasename(input.basename);
    }
    if (input.splat !== undefined) {
      const localBase = inferBasenameFromSplat(localLocation, input.splat);
      return routerBase !== '/' &&
        stripBasename(localBase, routerBase) === undefined
        ? normalizeBasename(joinBasename(localBase, routerBase))
        : normalizeBasename(localBase);
    }
    return undefined;
  }, [
    Boolean(input),
    input?.basename,
    input?.splat,
    localLocation,
    routerBase,
  ]);

  return useMemo(() => {
    if (!input) return undefined;
    return {
      basename,
      navigation: state.adapter,
    };
  }, [Boolean(input), basename, state.adapter]);
}

/**
 * Resolve any supported `BridgeHostRouterInput` (hooks object, `BridgeNavigation`,
 * React Router Data Router, or TanStack Router instance) into a stable
 * `{ basename, navigation }` snapshot.
 */
export function useResolvedHostRouter(
  input: BridgeHostRouterInput | null | undefined,
): ResolvedHostBridgeRouter | undefined {
  const hooksInput = isHostRouterHooksInput(input) ? input : undefined;
  const hooksResult = useHooksHostRouterAdapter(hooksInput);

  const instanceInput = isHostRouterInstanceWrapper(input)
    ? input
    : isDataRouterLike(input) || isTanStackRouterLike(input)
      ? { router: input }
      : undefined;

  const instanceAdapter = useMemo(() => {
    if (!instanceInput) return undefined;
    return createHostRouterInstanceAdapter(instanceInput.router, {
      basename: instanceInput.basename,
      splat: instanceInput.splat,
      routerBasename: instanceInput.routerBasename,
    });
  }, [
    instanceInput?.router,
    instanceInput?.basename,
    instanceInput?.splat,
    instanceInput?.routerBasename,
  ]);

  const instanceBasename = instanceAdapter?.getBasename();
  const directNavigation = isBridgeNavigation(input) ? input : undefined;

  return useMemo(() => {
    if (!input) return undefined;
    if (hooksResult) return hooksResult;
    if (directNavigation) {
      return { navigation: directNavigation };
    }
    if (instanceAdapter) {
      return {
        basename: instanceBasename,
        navigation: instanceAdapter.navigation,
      };
    }
    return undefined;
  }, [
    Boolean(input),
    hooksResult,
    directNavigation,
    instanceAdapter,
    instanceBasename,
  ]);
}

export interface BridgeRouterProviderProps {
  /**
   * Host router binding:
   * - Declarative hooks: `{ location: useLocation(), navigate: useNavigate(), splat: useParams()['*'] }`
   * - React Router Data Router instance (`createBrowserRouter` / `createMemoryRouter`)
   * - TanStack Router instance (`createRouter`)
   * - Wrapped instance with mount hints: `{ router, basename?, splat? }`
   * - Custom `BridgeNavigation` implementation
   */
  value: BridgeHostRouterInput | null | undefined;
  children?: React.ReactNode;
}

/**
 * Provide host router context to descendant `createReactRemote` / `<ReactRemote>`
 * mounts without coupling `@module-federation/react` to any router package.
 */
export function BridgeRouterProvider({
  value,
  children,
}: BridgeRouterProviderProps): React.ReactElement {
  const resolved = useResolvedHostRouter(value);
  const contextValue = useMemo<ResolvedHostBridgeRouter | null>(
    () =>
      resolved
        ? { basename: resolved.basename, navigation: resolved.navigation }
        : null,
    [resolved?.basename, resolved?.navigation],
  );
  return (
    <BridgeHostRouterContext.Provider value={contextValue}>
      {children}
    </BridgeHostRouterContext.Provider>
  );
}

/**
 * Read the nearest host router context provided by `<BridgeRouterProvider>`.
 */
export function useHostBridgeRouter(): ResolvedHostBridgeRouter | null {
  return useContext(BridgeHostRouterContext);
}
