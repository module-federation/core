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

function formatLocationLike(loc: {
  pathname?: string;
  search?: string;
  hash?: string;
}): string {
  return `${loc.pathname || '/'}${loc.search || ''}${loc.hash || ''}`;
}

export interface DataRouterLike {
  state?: {
    location?: {
      pathname?: string;
      search?: string;
      hash?: string;
    };
  };
  navigate: (
    to: string,
    options?: { replace?: boolean },
  ) => void | Promise<void>;
}

/**
 * Subscribe a legacy `bridge-react` Data Router (`RouterProvider`) to a host
 * `BridgeNavigation` channel (e.g. from `@module-federation/react`'s
 * `<BridgeRouterProvider>`) so host PUSH/REPLACE navigations sync cleanly
 * without global `popstate` dispatch or duplicate history entries.
 */
export function useBridgeDataRouterSync(
  routerInstance: DataRouterLike | null | undefined,
  navigation: BridgeNavigation | undefined,
  basename: string | undefined,
  disabled: boolean,
): void {
  useEffect(() => {
    if (disabled || !navigation || !routerInstance) return;
    let active = true;
    let syncing = false;
    const syncFromHost = () => {
      if (!active || syncing) return;
      const nextRelative = resolveRelativeBridgeLocation(
        navigation.getLocation(),
        basename,
      );
      if (!nextRelative) return;
      const loc = routerInstance.state?.location;
      if (loc) {
        const rawCurrent = formatLocationLike(loc);
        const currentRelative =
          resolveRelativeBridgeLocation(rawCurrent, basename) ?? rawCurrent;
        if (currentRelative === nextRelative) return;
      }
      syncing = true;
      try {
        void Promise.resolve(
          routerInstance.navigate(nextRelative, { replace: true }),
        )
          .catch(() => {})
          .finally(() => {
            syncing = false;
          });
      } catch {
        syncing = false;
      }
    };
    syncFromHost();
    const unsubscribe = navigation.subscribe(syncFromHost);
    return () => {
      active = false;
      unsubscribe();
    };
  }, [routerInstance, navigation, basename, disabled]);
}

/**
 * Component mounted inside a legacy `bridge-react` `<BrowserRouter>` (v6/v7)
 * to sync host `BridgeNavigation` updates into the internal router.
 */
export function BridgeBrowserRouterSync({
  navigation,
  basename,
  useLocation,
  useNavigate,
}: {
  navigation: BridgeNavigation;
  basename?: string;
  useLocation: () => { pathname: string; search: string; hash: string };
  useNavigate: () => (to: string, options?: { replace?: boolean }) => void;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const locationRef = useRef(location);
  locationRef.current = location;
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;

  useEffect(() => {
    let active = true;
    let syncing = false;
    const syncFromHost = () => {
      if (!active || syncing) return;
      const nextRelative = resolveRelativeBridgeLocation(
        navigation.getLocation(),
        basename,
      );
      if (!nextRelative) return;
      const currentRelative = formatLocationLike(locationRef.current);
      if (currentRelative === nextRelative) return;
      syncing = true;
      try {
        navigateRef.current(nextRelative, { replace: true });
      } finally {
        syncing = false;
      }
    };
    syncFromHost();
    const unsubscribe = navigation.subscribe(syncFromHost);
    return () => {
      active = false;
      unsubscribe();
    };
  }, [navigation, basename]);

  return null;
}

/**
 * Component mounted inside a legacy `bridge-react` `<BrowserRouter>` (v5)
 * to sync host `BridgeNavigation` updates via `useHistory().replace(...)`.
 */
export function BridgeBrowserRouterV5Sync({
  navigation,
  basename,
  useLocation,
  useHistory,
}: {
  navigation: BridgeNavigation;
  basename?: string;
  useLocation: () => { pathname: string; search: string; hash: string };
  useHistory: () => { replace: (to: string) => void };
}) {
  const location = useLocation();
  const history = useHistory();
  const locationRef = useRef(location);
  locationRef.current = location;
  const historyRef = useRef(history);
  historyRef.current = history;

  useEffect(() => {
    let active = true;
    let syncing = false;
    const syncFromHost = () => {
      if (!active || syncing) return;
      const nextRelative = resolveRelativeBridgeLocation(
        navigation.getLocation(),
        basename,
      );
      if (!nextRelative) return;
      const currentRelative = formatLocationLike(locationRef.current);
      if (currentRelative === nextRelative) return;
      syncing = true;
      try {
        historyRef.current.replace(nextRelative);
      } finally {
        syncing = false;
      }
    };
    syncFromHost();
    const unsubscribe = navigation.subscribe(syncFromHost);
    return () => {
      active = false;
      unsubscribe();
    };
  }, [navigation, basename]);

  return null;
}
