import { useEffect, useRef } from 'react';
import type { BridgeNavigation } from '../types';

function normalizeBasename(basename?: string): string {
  if (!basename) return '/';
  const withLeading = basename.startsWith('/') ? basename : `/${basename}`;
  const trimmed = withLeading.replace(/\/+$/, '');
  return trimmed || '/';
}

function splitUrl(url: string): { pathname: string; suffix: string } {
  const queryIdx = url.indexOf('?');
  const hashIdx = url.indexOf('#');
  let splitIdx = -1;
  if (queryIdx !== -1 && hashIdx !== -1) {
    splitIdx = Math.min(queryIdx, hashIdx);
  } else if (queryIdx !== -1) {
    splitIdx = queryIdx;
  } else if (hashIdx !== -1) {
    splitIdx = hashIdx;
  }
  if (splitIdx === -1) {
    return { pathname: url || '/', suffix: '' };
  }
  return {
    pathname: url.slice(0, splitIdx) || '/',
    suffix: url.slice(splitIdx),
  };
}

function parseLocationParts(url: string): {
  pathname: string;
  search: string;
  hash: string;
} {
  const hashIdx = url.indexOf('#');
  const beforeHash = hashIdx === -1 ? url : url.slice(0, hashIdx);
  const hash = hashIdx === -1 ? '' : url.slice(hashIdx);
  const queryIdx = beforeHash.indexOf('?');
  const pathname =
    (queryIdx === -1 ? beforeHash : beforeHash.slice(0, queryIdx)) || '/';
  const search = queryIdx === -1 ? '' : beforeHash.slice(queryIdx);
  return {
    pathname: pathname.startsWith('/') ? pathname : `/${pathname}`,
    search,
    hash,
  };
}

/**
 * Resolve a host absolute location (pathname + search + hash) into a path
 * relative to the remote router's `basename`. Returns `undefined` when the
 * host location is outside this remote's `basename`.
 */
export function resolveRelativeBridgeLocation(
  fullLocation: string,
  basename?: string,
): string | undefined {
  const { pathname, suffix } = splitUrl(fullLocation);
  const normalizedPath = pathname.startsWith('/') ? pathname : `/${pathname}`;
  const normalizedBase = normalizeBasename(basename);
  if (normalizedBase === '/') {
    return `${normalizedPath}${suffix}`;
  }
  if (normalizedPath === normalizedBase) {
    return `/${suffix}`;
  }
  if (normalizedPath.startsWith(`${normalizedBase}/`)) {
    return `${normalizedPath.slice(normalizedBase.length)}${suffix}`;
  }
  return undefined;
}

/**
 * Join a remote-relative path (pathname + search + hash) onto the remote's
 * host mount `basename`.
 */
export function joinBridgeBasename(
  relativePath: string,
  basename?: string,
): string {
  const { pathname, suffix } = splitUrl(relativePath);
  const normalizedPath = pathname.startsWith('/') ? pathname : `/${pathname}`;
  const normalizedBase = normalizeBasename(basename);
  if (normalizedBase === '/') {
    return `${normalizedPath}${suffix}`;
  }
  if (normalizedPath === '/') {
    return `${normalizedBase}${suffix}`;
  }
  return `${normalizedBase}${normalizedPath}${suffix}`;
}

/**
 * Extract React Router user state (`history.state.usr`) or plain history state
 * from the host window without mutating `window.history`.
 */
export function readHostHistoryState(win?: Window): unknown {
  const targetWindow =
    win ?? (typeof window !== 'undefined' ? window : undefined);
  const raw = targetWindow?.history?.state;
  if (raw && typeof raw === 'object' && 'usr' in raw) {
    return (raw as { usr?: unknown }).usr;
  }
  return raw ?? undefined;
}

/**
 * Build the initial `MemoryRouter` / `createMemoryRouter` entry (including
 * `basename` prefix and host history `state`) when synced with a host
 * `BridgeNavigation` channel.
 */
export function resolveInitialHostMemoryEntry(
  navigation: BridgeNavigation,
  basename?: string,
  win?: Window,
): { pathname: string; search: string; hash: string; state?: unknown } {
  const normalizedBase = normalizeBasename(basename);
  const rel = resolveRelativeBridgeLocation(
    navigation.getLocation(),
    normalizedBase,
  );
  const fullPath =
    rel !== undefined
      ? joinBridgeBasename(rel, normalizedBase)
      : normalizedBase;
  const parts = parseLocationParts(fullPath);
  const state = readHostHistoryState(win);
  return state !== undefined ? { ...parts, state } : parts;
}

/**
 * Build the initial relative entry for React Router v5 `<MemoryRouter>`
 * (which does not accept a `basename` prop).
 */
export function resolveInitialHostV5MemoryEntry(
  navigation: BridgeNavigation,
  basename?: string,
  win?: Window,
): { pathname: string; search: string; hash: string; state?: unknown } {
  const rel =
    resolveRelativeBridgeLocation(navigation.getLocation(), basename) ?? '/';
  const parts = parseLocationParts(rel);
  const state = readHostHistoryState(win);
  return state !== undefined ? { ...parts, state } : parts;
}

function formatLocationLike(loc: {
  pathname?: string;
  search?: string;
  hash?: string;
}): string {
  return `${loc.pathname || '/'}${loc.search || ''}${loc.hash || ''}`;
}

export interface DataRouterLocationLike {
  pathname?: string;
  search?: string;
  hash?: string;
  state?: unknown;
  key?: string;
}

export interface DataRouterStateLike {
  location?: DataRouterLocationLike;
  historyAction?: 'POP' | 'PUSH' | 'REPLACE' | string;
  navigation?: {
    state?: string;
    location?: DataRouterLocationLike;
  };
}

export interface DataRouterLike {
  state?: DataRouterStateLike;
  window?: Window;
  subscribe?: (listener: (state: DataRouterStateLike) => void) => () => void;
  navigate: (
    to: string,
    options?: { replace?: boolean; state?: unknown },
  ) => void | Promise<void>;
}

/**
 * Bidirectional sync between a legacy `bridge-react` Data Router
 * (`RouterProvider`) and a host `BridgeNavigation` channel (from
 * `@module-federation/react`'s `<BridgeRouterProvider>` via
 * `Symbol.for('mf_bridge_routing')`):
 * - Host -> Child: immediately forwards latest host PUSH/REPLACE/POP target
 *   (interrupting stale slow loaders cleanly) and preserves host history `state`.
 * - Child -> Host: forwards child-initiated PUSH/REPLACE transitions back to
 *   the host channel with full path, `replace`, and `state`, without loops.
 */
export function useBridgeDataRouterSync(
  routerInstance: DataRouterLike | null | undefined,
  navigation: BridgeNavigation | undefined,
  basename: string | undefined,
  disabled: boolean,
  hostWindow?: Window,
): void {
  useEffect(() => {
    if (disabled || !navigation || !routerInstance) return;
    let active = true;
    let syncSeq = 0;
    let inHostSyncCall = false;
    let pendingHostTarget: string | undefined;
    let lastObservedHostLocation: string | undefined;

    const getRelative = (
      loc: DataRouterLocationLike | undefined,
    ): string | undefined => {
      if (!loc) return undefined;
      const raw = formatLocationLike(loc);
      return resolveRelativeBridgeLocation(raw, basename) ?? raw;
    };

    let lastCommittedRelative = getRelative(routerInstance.state?.location);
    let lastCommittedKey = routerInstance.state?.location?.key;

    const syncFromHost = (force = false) => {
      if (!active) return;
      const rawHostLocation = navigation.getLocation();
      if (!force && rawHostLocation === lastObservedHostLocation) {
        return;
      }
      lastObservedHostLocation = rawHostLocation;
      const nextRelative = resolveRelativeBridgeLocation(
        rawHostLocation,
        basename,
      );
      if (!nextRelative) return;

      const effectiveLoc =
        routerInstance.state?.navigation?.location ??
        routerInstance.state?.location;
      const effectiveRelative = getRelative(effectiveLoc);
      if (effectiveRelative === nextRelative) {
        if (pendingHostTarget === nextRelative) {
          pendingHostTarget = undefined;
        }
        return;
      }

      const nextState = readHostHistoryState(
        hostWindow ?? routerInstance.window,
      );
      const seq = ++syncSeq;
      pendingHostTarget = nextRelative;
      inHostSyncCall = true;
      let navResult: void | Promise<void>;
      try {
        const navOpts: { replace: true; state?: unknown } = { replace: true };
        if (nextState !== undefined) {
          navOpts.state = nextState;
        }
        navResult = routerInstance.navigate(nextRelative, navOpts);
      } catch {
        inHostSyncCall = false;
        if (seq === syncSeq) {
          pendingHostTarget = undefined;
        }
        return;
      }
      inHostSyncCall = false;

      void Promise.resolve(navResult)
        .catch(() => {})
        .finally(() => {
          if (!active || seq !== syncSeq) return;
          pendingHostTarget = undefined;
          const latestHostLoc = navigation.getLocation();
          const latestHostRel = resolveRelativeBridgeLocation(
            latestHostLoc,
            basename,
          );
          const currentEffectiveRel = getRelative(
            routerInstance.state?.navigation?.location ??
              routerInstance.state?.location,
          );
          if (latestHostRel && latestHostRel !== currentEffectiveRel) {
            syncFromHost(true);
          }
        });
    };

    const unsubscribeChild =
      typeof routerInstance.subscribe === 'function'
        ? routerInstance.subscribe((nextState) => {
            if (!active) return;
            const state = nextState ?? routerInstance.state;
            const loc = state?.location;
            if (!loc) return;
            const nextRelative = getRelative(loc);
            if (!nextRelative) return;
            const nextKey = loc.key;

            if (
              nextRelative === lastCommittedRelative &&
              nextKey === lastCommittedKey
            ) {
              return;
            }
            lastCommittedRelative = nextRelative;
            lastCommittedKey = nextKey;

            if (inHostSyncCall) {
              return;
            }
            if (pendingHostTarget === nextRelative) {
              pendingHostTarget = undefined;
              return;
            }
            const currentHostRel = resolveRelativeBridgeLocation(
              navigation.getLocation(),
              basename,
            );
            if (currentHostRel === nextRelative) {
              return;
            }

            const action = state?.historyAction;
            if (action !== 'PUSH' && action !== 'REPLACE') {
              return;
            }

            const fullHostPath = joinBridgeBasename(nextRelative, basename);
            const navOpts: { replace?: boolean; state?: unknown } = {
              replace: action === 'REPLACE',
            };
            if (loc.state !== undefined && loc.state !== null) {
              navOpts.state = loc.state;
            }
            lastObservedHostLocation = fullHostPath;
            try {
              void Promise.resolve(
                navigation.navigate(fullHostPath, navOpts),
              ).catch(() => {});
            } catch {
              // Ignore host navigation rejection to keep child router healthy
            }
          })
        : undefined;

    syncFromHost(true);
    const unsubscribeHost = navigation.subscribe(() => syncFromHost(false));
    return () => {
      active = false;
      unsubscribeHost();
      unsubscribeChild?.();
    };
  }, [routerInstance, navigation, basename, disabled, hostWindow]);
}

/**
 * Component mounted inside a legacy `bridge-react` `<BrowserRouter>` (v6/v7)
 * to bidirectionally sync host `BridgeNavigation` updates with the internal
 * router while preserving host history `state`.
 */
export function BridgeBrowserRouterSync({
  navigation,
  basename,
  useLocation,
  useNavigate,
  useNavigationType,
  hostWindow,
}: {
  navigation: BridgeNavigation;
  basename?: string;
  useLocation: () => {
    pathname: string;
    search: string;
    hash: string;
    state?: unknown;
    key?: string;
  };
  useNavigate: () => (
    to: string,
    options?: { replace?: boolean; state?: unknown },
  ) => void;
  useNavigationType?: () => string;
  hostWindow?: Window;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const navigationType = useNavigationType ? useNavigationType() : 'POP';
  const locationRef = useRef(location);
  locationRef.current = location;
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  const pendingHostTargetRef = useRef<string | undefined>(undefined);
  const lastObservedHostLocationRef = useRef<string | undefined>(undefined);
  const lastCommittedRef = useRef<{ relative: string; key?: string }>({
    relative: formatLocationLike(location),
    key: location.key,
  });

  useEffect(() => {
    let active = true;
    const syncFromHost = (force = false) => {
      if (!active) return;
      const rawHostLocation = navigation.getLocation();
      if (!force && rawHostLocation === lastObservedHostLocationRef.current) {
        return;
      }
      lastObservedHostLocationRef.current = rawHostLocation;
      const nextRelative = resolveRelativeBridgeLocation(
        rawHostLocation,
        basename,
      );
      if (!nextRelative) return;
      const currentRelative = formatLocationLike(locationRef.current);
      if (currentRelative === nextRelative) {
        if (pendingHostTargetRef.current === nextRelative) {
          pendingHostTargetRef.current = undefined;
        }
        return;
      }
      pendingHostTargetRef.current = nextRelative;
      const nextState = readHostHistoryState(hostWindow);
      const navOpts: { replace: true; state?: unknown } = { replace: true };
      if (nextState !== undefined) {
        navOpts.state = nextState;
      }
      navigateRef.current(nextRelative, navOpts);
    };
    syncFromHost(true);
    const unsubscribe = navigation.subscribe(() => syncFromHost(false));
    return () => {
      active = false;
      unsubscribe();
    };
  }, [navigation, basename, hostWindow]);

  useEffect(() => {
    const currentRelative = formatLocationLike(location);
    const prev = lastCommittedRef.current;
    if (prev.relative === currentRelative && prev.key === location.key) {
      return;
    }
    lastCommittedRef.current = { relative: currentRelative, key: location.key };

    if (pendingHostTargetRef.current === currentRelative) {
      pendingHostTargetRef.current = undefined;
      return;
    }
    const currentHostRel = resolveRelativeBridgeLocation(
      navigation.getLocation(),
      basename,
    );
    if (currentHostRel === currentRelative) {
      return;
    }
    if (navigationType !== 'PUSH' && navigationType !== 'REPLACE') {
      return;
    }

    const fullHostPath = joinBridgeBasename(currentRelative, basename);
    const navOpts: { replace?: boolean; state?: unknown } = {
      replace: navigationType === 'REPLACE',
    };
    if (location.state !== undefined && location.state !== null) {
      navOpts.state = location.state;
    }
    lastObservedHostLocationRef.current = fullHostPath;
    try {
      void Promise.resolve(navigation.navigate(fullHostPath, navOpts)).catch(
        () => {},
      );
    } catch {
      // Ignore host navigation rejection
    }
  }, [
    location.pathname,
    location.search,
    location.hash,
    location.key,
    location.state,
    navigationType,
    navigation,
    basename,
  ]);

  return null;
}

/**
 * Component mounted inside a legacy `bridge-react` `<BrowserRouter>` (v5)
 * to bidirectionally sync host `BridgeNavigation` updates via `useHistory()`.
 */
export function BridgeBrowserRouterV5Sync({
  navigation,
  basename,
  useLocation,
  useHistory,
  hostWindow,
}: {
  navigation: BridgeNavigation;
  basename?: string;
  useLocation: () => {
    pathname: string;
    search: string;
    hash: string;
    state?: unknown;
    key?: string;
  };
  useHistory: () => {
    action?: string;
    replace: (to: string, state?: unknown) => void;
  };
  hostWindow?: Window;
}) {
  const location = useLocation();
  const history = useHistory();
  const locationRef = useRef(location);
  locationRef.current = location;
  const historyRef = useRef(history);
  historyRef.current = history;
  const pendingHostTargetRef = useRef<string | undefined>(undefined);
  const lastObservedHostLocationRef = useRef<string | undefined>(undefined);
  const lastCommittedRef = useRef<{ relative: string; key?: string }>({
    relative: formatLocationLike(location),
    key: location.key,
  });

  useEffect(() => {
    let active = true;
    const syncFromHost = (force = false) => {
      if (!active) return;
      const rawHostLocation = navigation.getLocation();
      if (!force && rawHostLocation === lastObservedHostLocationRef.current) {
        return;
      }
      lastObservedHostLocationRef.current = rawHostLocation;
      const nextRelative = resolveRelativeBridgeLocation(
        rawHostLocation,
        basename,
      );
      if (!nextRelative) return;
      const currentRelative = formatLocationLike(locationRef.current);
      if (currentRelative === nextRelative) {
        if (pendingHostTargetRef.current === nextRelative) {
          pendingHostTargetRef.current = undefined;
        }
        return;
      }
      pendingHostTargetRef.current = nextRelative;
      const nextState = readHostHistoryState(hostWindow);
      if (nextState !== undefined) {
        historyRef.current.replace(nextRelative, nextState);
      } else {
        historyRef.current.replace(nextRelative);
      }
    };
    syncFromHost(true);
    const unsubscribe = navigation.subscribe(() => syncFromHost(false));
    return () => {
      active = false;
      unsubscribe();
    };
  }, [navigation, basename, hostWindow]);

  useEffect(() => {
    const currentRelative = formatLocationLike(location);
    const prev = lastCommittedRef.current;
    if (prev.relative === currentRelative && prev.key === location.key) {
      return;
    }
    lastCommittedRef.current = { relative: currentRelative, key: location.key };

    if (pendingHostTargetRef.current === currentRelative) {
      pendingHostTargetRef.current = undefined;
      return;
    }
    const currentHostRel = resolveRelativeBridgeLocation(
      navigation.getLocation(),
      basename,
    );
    if (currentHostRel === currentRelative) {
      return;
    }
    const action = historyRef.current.action;
    if (action !== 'PUSH' && action !== 'REPLACE') {
      return;
    }

    const fullHostPath = joinBridgeBasename(currentRelative, basename);
    const navOpts: { replace?: boolean; state?: unknown } = {
      replace: action === 'REPLACE',
    };
    if (location.state !== undefined && location.state !== null) {
      navOpts.state = location.state;
    }
    lastObservedHostLocationRef.current = fullHostPath;
    try {
      void Promise.resolve(navigation.navigate(fullHostPath, navOpts)).catch(
        () => {},
      );
    } catch {
      // Ignore host navigation rejection
    }
  }, [
    location.pathname,
    location.search,
    location.hash,
    location.key,
    location.state,
    navigation,
    basename,
  ]);

  return null;
}
