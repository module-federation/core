import { useCallback, useEffect, useRef } from 'react';
import {
  createBridgeRouterConnector,
  type BridgeRouterAdapter,
  type BridgeRouterConnector,
} from '@module-federation/bridge-shared';
import { useBridgeRouter } from '../provider/context';
import type { BridgeNavigation } from '../types';
import {
  invokeBridgeNavigate,
  isDataRouterLike,
  isTanStackRouterLike,
  readBrowserLogicalLocation,
  readTanStackLocationUrl,
  type BridgeHostDataRouterLike,
  type BridgeHostTanStackRouterLike,
  type BridgeNavigateFn,
} from './navigation';
import {
  formatBridgeLocation,
  joinBasename,
  normalizeBasename,
  stripBasename,
  type BridgeLocationLike,
} from './path';

export interface UseBridgeNavigationSyncOptions {
  /** Current location inside the producer's router (e.g. React Router `useLocation()`). */
  location: BridgeLocationLike;
  /** Navigate function inside the producer's router (e.g. React Router `useNavigate()`). */
  navigate: BridgeNavigateFn;
  /**
   * Whether `location` is relative to `basename` (React Router `<BrowserRouter basename={...}>`)
   * or already includes `basename` (TanStack Router `useLocation()`).
   * @default 'relative'
   */
  locationMode?: 'relative' | 'full';
  /** Navigation syntax hint for `navigate`. Auto-handled when `'positional'` (default). */
  navigateStyle?: 'positional' | 'object';
  /** Optional explicit override for mount basename; defaults to `useBridgeRouter()?.routerBasename`. */
  basename?: string;
  /** Optional explicit override for host navigation; defaults to `useBridgeRouter()?.navigation`. */
  navigation?: BridgeNavigation;
  /** Disable synchronization dynamically (e.g. when switching to memory routing). */
  disabled?: boolean;
}

export interface BridgeNavigationSyncHandle {
  /** Navigate the host router directly (supports jumping outside this remote's mount basename). */
  navigateHost: (
    to: string | number,
    options?: { replace?: boolean; state?: unknown },
  ) => void | Promise<void>;
  /** True when bidirectional host URL synchronization is currently active. */
  active: boolean;
}

function isBrowserAlreadyAt(fullPath: string): boolean {
  if (typeof window === 'undefined') return false;
  return (
    `${window.location.pathname}${window.location.search}${window.location.hash}` ===
    fullPath
  );
}

/**
 * Bidirectional anti-loop synchronization hook for declarative producer routers
 * (such as React Router `<BrowserRouter basename={bridge.routerBasename}>`).
 *
 * Automatically disables itself in `memoryRoute` mode, SSR, or when no host
 * `BridgeNavigation` is present.
 */
export function useBridgeNavigationSync(
  options: UseBridgeNavigationSyncOptions,
): BridgeNavigationSyncHandle {
  const bridge = useBridgeRouter();
  const navigation =
    options.navigation ??
    (bridge?.memoryRoute ? undefined : bridge?.navigation);
  const basename = normalizeBasename(
    options.basename ?? bridge?.routerBasename ?? '/',
  );
  const locationMode = options.locationMode ?? 'relative';
  const navigateStyle = options.navigateStyle ?? 'positional';
  const active = Boolean(
    !options.disabled && !bridge?.isSSR && !bridge?.memoryRoute && navigation,
  );

  const rawLocalPath = formatBridgeLocation(options.location);
  const fullLocalPath =
    locationMode === 'full'
      ? rawLocalPath
      : joinBasename(rawLocalPath, basename);
  const locationKey =
    typeof options.location === 'object' ? options.location.key : undefined;

  const lastSyncedFullPathRef = useRef<string>(fullLocalPath);
  const currentFullLocalRef = useRef<string>(fullLocalPath);
  const navigateRef = useRef<BridgeNavigateFn>(options.navigate);

  currentFullLocalRef.current = fullLocalPath;
  navigateRef.current = options.navigate;

  // Remote -> Host synchronization
  useEffect(() => {
    if (!active || !navigation) return;
    if (fullLocalPath === lastSyncedFullPathRef.current) return;
    lastSyncedFullPathRef.current = fullLocalPath;
    const hostPath = navigation.getLocation();
    if (hostPath === fullLocalPath) return;
    // If the producer's BrowserRouter already pushed the browser history entry,
    // ask the host router to replace so we never push a duplicate history entry.
    void navigation.navigate(fullLocalPath, {
      replace: isBrowserAlreadyAt(fullLocalPath),
    });
  }, [active, navigation, fullLocalPath, locationKey]);

  // Host -> Remote synchronization
  useEffect(() => {
    if (!active || !navigation) return;
    const syncFromHost = () => {
      const hostPath = navigation.getLocation();
      const nextRelative = stripBasename(hostPath, basename);
      if (nextRelative === undefined) return;
      if (hostPath === currentFullLocalRef.current) {
        lastSyncedFullPathRef.current = hostPath;
        return;
      }
      lastSyncedFullPathRef.current = hostPath;
      void invokeBridgeNavigate(navigateRef.current, nextRelative, {
        replace: true,
        style: navigateStyle,
      });
    };
    syncFromHost();
    return navigation.subscribe(syncFromHost);
  }, [active, navigation, basename, navigateStyle]);

  const navigateHost = useCallback(
    (
      to: string | number,
      navOptions?: { replace?: boolean; state?: unknown },
    ) => {
      if (!navigation) return;
      return navigation.navigate(to, navOptions);
    },
    [navigation],
  );

  return { navigateHost, active };
}

export type BridgeRouterSyncProps = UseBridgeNavigationSyncOptions;

/**
 * Renderless companion component for `useBridgeNavigationSync`.
 * Place inside `<BrowserRouter basename={bridge.routerBasename}>` to synchronize
 * routes with the host without build-time router aliasing.
 */
export function BridgeRouterSync(props: BridgeRouterSyncProps): null {
  useBridgeNavigationSync(props);
  return null;
}

export interface ConnectBridgeRouterOptions {
  /** Host navigation channel from `useBridgeRouter()?.navigation`. */
  navigation?: BridgeNavigation;
  /** Producer router mount basename / basepath. Defaults to router's own basename/basepath or `'/'`. */
  basename?: string;
  /** Whether the producer router uses hash history. */
  hashRouter?: boolean | (() => boolean);
  /** Error callback for asynchronous connector errors (e.g. browser/hash mismatch). */
  onError?: (error: unknown) => void;
  /** Custom notifyPeers implementation (e.g. from `createBridgeMountWindow`). */
  notifyPeers?: () => void;
  /** Source window instance (defaults to global `window`). */
  window?: Window;
}

export interface ConnectedBridgeRouter {
  setNavigation: (navigation: BridgeNavigation | undefined) => void;
  dispose: () => void;
}

function isBridgeRouterAdapter(value: unknown): value is BridgeRouterAdapter {
  return Boolean(
    value &&
    typeof value === 'object' &&
    typeof (value as BridgeRouterAdapter).getSnapshot === 'function' &&
    typeof (value as BridgeRouterAdapter).subscribe === 'function' &&
    typeof (value as BridgeRouterAdapter).getHistoryLocation === 'function' &&
    typeof (value as BridgeRouterAdapter).syncFromHistory === 'function' &&
    typeof (value as BridgeRouterAdapter).notifyPeers === 'function',
  );
}

function adaptHostNavigationForModeCheck(
  navigation: BridgeNavigation | undefined,
  isHashRouter: () => boolean,
  sourceWindow: Window | undefined,
): Pick<BridgeNavigation, 'getLocation' | 'subscribe'> | undefined {
  if (!navigation) return undefined;
  return {
    subscribe: (listener) => navigation.subscribe(listener),
    getLocation: () => {
      const target = navigation.getLocation();
      const href = navigation.createHref?.(target);
      if (
        href !== undefined &&
        sourceWindow &&
        (new URL(href, sourceWindow.location.href).hash.slice(1) === target) !==
          isHashRouter()
      ) {
        throw new Error(
          'URL-connected Host and Remote must use the same Browser or Hash Router mode. Configure the producer router or use an explicit memoryRoute card.',
        );
      }
      return target;
    },
  };
}

/**
 * Connect an imperative router instance (React Router Data Router, TanStack Router,
 * or a custom `BridgeRouterAdapter`) to a host `BridgeNavigation` with anti-loop
 * bidirectional synchronization.
 */
export function connectBridgeRouter(
  router:
    | BridgeHostDataRouterLike
    | BridgeHostTanStackRouterLike
    | BridgeRouterAdapter,
  options: ConnectBridgeRouterOptions = {},
): ConnectedBridgeRouter {
  const onError =
    options.onError ??
    ((error: unknown) => {
      console.error(error);
    });
  const isHash =
    typeof options.hashRouter === 'function'
      ? options.hashRouter
      : () => Boolean(options.hashRouter);
  const sourceWindow =
    options.window ?? (typeof window !== 'undefined' ? window : undefined);

  let previousHost: BridgeNavigation | undefined;
  let adaptedHost:
    | Pick<BridgeNavigation, 'getLocation' | 'subscribe'>
    | undefined;
  const adaptHost = (navigation: BridgeNavigation | undefined) => {
    if (navigation === previousHost) return adaptedHost;
    previousHost = navigation;
    adaptedHost = adaptHostNavigationForModeCheck(
      navigation,
      isHash,
      sourceWindow,
    );
    return adaptedHost;
  };

  // 1. Custom low-level BridgeRouterAdapter
  if (isBridgeRouterAdapter(router)) {
    const connector: BridgeRouterConnector = createBridgeRouterConnector({
      navigation: adaptHost(options.navigation),
      onError,
    });
    connector.attach(router);
    return {
      setNavigation(next) {
        connector.setNavigation(adaptHost(next));
      },
      dispose() {
        connector.dispose();
      },
    };
  }

  // 2. React Router Data Router (createBrowserRouter / createHashRouter)
  if (isDataRouterLike(router)) {
    const connector = createBridgeRouterConnector({
      navigation: adaptHost(options.navigation),
      onError,
    });
    const toLoc = (value: BridgeHostDataRouterLike['state']['location']) => ({
      url: `${value.pathname}${value.search ?? ''}${value.hash ?? ''}`,
      key: value.key ?? 'default',
    });
    const pop = () =>
      new PopStateEvent('popstate', { state: sourceWindow?.history.state });

    const adapter: BridgeRouterAdapter = {
      getSnapshot: () => ({
        location: toLoc(router.state.location),
        pendingLocation: router.state.navigation?.location
          ? toLoc(router.state.navigation.location)
          : undefined,
        action: router.state.historyAction ?? 'POP',
        initialized: router.state.initialized !== false,
      }),
      subscribe: (listener) => router.subscribe(() => listener()),
      getHistoryLocation: () => ({
        url: sourceWindow
          ? readBrowserLogicalLocation(sourceWindow.location, isHash())
          : toLoc(router.state.location).url,
        key: sourceWindow?.history.state?.key ?? 'default',
      }),
      syncFromHistory: () => {
        const targetWin = router.window ?? sourceWindow;
        targetWin?.dispatchEvent(pop());
      },
      notifyPeers:
        options.notifyPeers ??
        (() => {
          sourceWindow?.dispatchEvent(pop());
        }),
    };
    connector.attach(adapter);
    return {
      setNavigation(next) {
        connector.setNavigation(adaptHost(next));
      },
      dispose() {
        connector.dispose();
      },
    };
  }

  // 3. TanStack Router (`createRouter`)
  if (isTanStackRouterLike(router)) {
    const base = normalizeBasename(options.basename ?? router.basepath ?? '/');
    let active = true;
    let currentNavigation = options.navigation;
    let stopHost: (() => void) | undefined;
    const readFullRouterUrl = () => {
      const raw = readTanStackLocationUrl(router);
      if (base !== '/' && stripBasename(raw, base) === undefined) {
        return joinBasename(raw, base);
      }
      return raw;
    };
    let lastSyncedFullUrl = readFullRouterUrl();

    const syncFromHost = () => {
      if (!active || !currentNavigation) return;
      try {
        const hostPath = currentNavigation.getLocation();
        const nextRelative = stripBasename(hostPath, base);
        if (nextRelative === undefined) return;
        const currentFull = readFullRouterUrl();
        if (hostPath === currentFull) {
          lastSyncedFullUrl = hostPath;
          return;
        }
        lastSyncedFullUrl = hostPath;
        void Promise.resolve(
          router.navigate({ to: nextRelative, replace: true }),
        ).catch(onError);
      } catch (error) {
        onError(error);
      }
    };

    const syncToHost = () => {
      if (!active || !currentNavigation) return;
      try {
        const currentFull = readFullRouterUrl();
        if (currentFull === lastSyncedFullUrl) return;
        lastSyncedFullUrl = currentFull;
        if (currentNavigation.getLocation() === currentFull) return;
        void Promise.resolve(
          currentNavigation.navigate(currentFull, {
            replace: isBrowserAlreadyAt(currentFull),
          }),
        ).catch(onError);
      } catch (error) {
        onError(error);
      }
    };

    const unsubs: Array<() => void> = [];
    if (typeof router.subscribe === 'function') {
      unsubs.push(router.subscribe('onResolved', syncToHost));
    }
    if (typeof router.history?.subscribe === 'function') {
      unsubs.push(router.history.subscribe(syncToHost));
    }

    const bindNavigation = (next: BridgeNavigation | undefined) => {
      stopHost?.();
      stopHost = undefined;
      currentNavigation = next;
      if (!active || !next) return;
      stopHost = next.subscribe(syncFromHost);
      syncFromHost();
    };
    bindNavigation(options.navigation);

    return {
      setNavigation: bindNavigation,
      dispose() {
        if (!active) return;
        active = false;
        stopHost?.();
        for (const unsub of unsubs) unsub();
      },
    };
  }

  throw new Error(
    'connectBridgeRouter requires a React Router Data Router, TanStack Router, or BridgeRouterAdapter.',
  );
}
