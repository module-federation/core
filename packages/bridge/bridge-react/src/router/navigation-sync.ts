import React, { useContext, useEffect, useMemo, useRef } from 'react';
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

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isReactRouterHistoryStateKey(key: string): boolean {
  return key === 'usr' || key === 'key' || key === 'idx' || key === 'masked';
}

function isReactRouterPathKey(key: string): boolean {
  return key === 'pathname' || key === 'search' || key === 'hash';
}

function isReactRouterMaskedValue(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (!isPlainObject(value)) return false;
  if (typeof value.pathname !== 'string') return false;
  if (
    Object.prototype.hasOwnProperty.call(value, 'search') &&
    value.search !== undefined &&
    typeof value.search !== 'string'
  ) {
    return false;
  }
  if (
    Object.prototype.hasOwnProperty.call(value, 'hash') &&
    value.hash !== undefined &&
    typeof value.hash !== 'string'
  ) {
    return false;
  }
  return Object.keys(value).every(isReactRouterPathKey);
}

function isReactRouterHistoryWrapper(
  raw: unknown,
): raw is { usr?: unknown; key: string; idx: number; masked?: unknown } {
  if (!isPlainObject(raw)) return false;
  if (
    !Object.prototype.hasOwnProperty.call(raw, 'usr') ||
    !Object.prototype.hasOwnProperty.call(raw, 'key') ||
    !Object.prototype.hasOwnProperty.call(raw, 'idx')
  ) {
    return false;
  }
  if (typeof raw.key !== 'string' || !Number.isInteger(raw.idx)) {
    return false;
  }
  if (!Object.keys(raw).every(isReactRouterHistoryStateKey)) {
    return false;
  }
  if (
    Object.prototype.hasOwnProperty.call(raw, 'masked') &&
    !isReactRouterMaskedValue(raw.masked)
  ) {
    return false;
  }
  return true;
}

function isIsolatedInitialIdxStub(raw: unknown): boolean {
  if (!isPlainObject(raw)) return false;
  const keys = Object.keys(raw);
  return keys.length === 1 && keys[0] === 'idx' && raw.idx === 0;
}

/**
 * Extract React Router user state (`history.state.usr`) or plain history state
 * from the host window without mutating `window.history`.
 */
export function readHostHistoryState(win?: Window): unknown {
  const targetWindow =
    win ?? (typeof window !== 'undefined' ? window : undefined);
  const raw = targetWindow?.history?.state;
  if (isReactRouterHistoryWrapper(raw)) {
    return raw.usr ?? null;
  }
  if (isIsolatedInitialIdxStub(raw)) {
    return undefined;
  }
  return raw ?? undefined;
}

function readHostHistoryKey(win?: Window): string | undefined {
  const targetWindow =
    win ?? (typeof window !== 'undefined' ? window : undefined);
  const raw = targetWindow?.history?.state;
  if (isReactRouterHistoryWrapper(raw) && typeof raw.key === 'string') {
    return raw.key;
  }
  return undefined;
}

function isSameState(a: unknown, b: unknown): boolean {
  if (a == null && b == null) return true;
  return Object.is(a, b);
}

interface SyncTarget {
  relative: string;
  state: unknown;
}

function isSameTarget(a: SyncTarget | undefined, b: SyncTarget): boolean {
  return Boolean(
    a && a.relative === b.relative && isSameState(a.state, b.state),
  );
}

interface HostHistorySnapshot {
  url: string;
  state: unknown;
  key?: string;
}

function readHostSnapshot(
  navigation: BridgeNavigation,
  win?: Window,
): HostHistorySnapshot {
  if (typeof navigation.getSnapshot === 'function') {
    const snap = navigation.getSnapshot();
    return {
      url: snap.url,
      state: snap.state,
      key: snap.key,
    };
  }
  return {
    url: navigation.getLocation(),
    state: readHostHistoryState(win),
    key: readHostHistoryKey(win),
  };
}

function isSameHostSnapshot(
  a: HostHistorySnapshot | undefined,
  b: HostHistorySnapshot,
): boolean {
  return Boolean(
    a && a.url === b.url && a.key === b.key && isSameState(a.state, b.state),
  );
}

interface ForwardedChildNavigation {
  url: string;
  state: unknown;
  hostKeyBefore?: string;
  hostStateBefore: unknown;
}

function isEchoOfChildForward(
  forwarded: ForwardedChildNavigation | undefined,
  hostSnap: HostHistorySnapshot,
): boolean {
  if (!forwarded || forwarded.url !== hostSnap.url) return false;
  if (isSameState(hostSnap.state, forwarded.state)) return true;
  return (
    hostSnap.key === forwarded.hostKeyBefore &&
    isSameState(hostSnap.state, forwarded.hostStateBefore)
  );
}

/**
 * Delegate a relative history delta (`navigate(-1)`, `history.go(-1)`,
 * `history.goBack()`) to the host `BridgeNavigation` channel, falling back to
 * `window.history.go(delta)` in browsers when a custom channel omits `go`.
 */
export function invokeHostHistoryGo(
  navigation: BridgeNavigation,
  delta: number,
  hostWindow?: Window,
): void | Promise<void> {
  if (typeof navigation.go === 'function') {
    return navigation.go(delta);
  }
  const win =
    hostWindow ?? (typeof window !== 'undefined' ? window : undefined);
  if (win) {
    win.history.go(delta);
  }
}

/**
 * Wrap React Router's `UNSAFE_NavigationContext` inside a host-synced
 * `<MemoryRouter>` so child `navigate(delta)` calls execute against the host
 * history instead of the child's single-entry memory stack.
 */
export function BridgeHostNavigationDeltaProvider({
  navigation,
  NavigationContext,
  hostWindow,
  children,
}: {
  navigation: BridgeNavigation;
  NavigationContext: React.Context<any>;
  hostWindow?: Window;
  children?: React.ReactNode;
}): React.ReactElement {
  const parentContext = useContext(NavigationContext);
  const navigationRef = useRef(navigation);
  navigationRef.current = navigation;
  const hostWindowRef = useRef(hostWindow);
  hostWindowRef.current = hostWindow;

  const wrappedValue = useMemo(() => {
    if (!parentContext || !parentContext.navigator) return parentContext;
    const wrappedNavigator = Object.create(parentContext.navigator);
    wrappedNavigator.go = (delta: number) => {
      void Promise.resolve(
        invokeHostHistoryGo(
          navigationRef.current,
          delta,
          hostWindowRef.current,
        ),
      ).catch(() => {});
    };
    return {
      ...parentContext,
      navigator: wrappedNavigator,
    };
  }, [parentContext]);

  if (!parentContext) {
    return React.createElement(React.Fragment, null, children);
  }
  return React.createElement(
    NavigationContext.Provider,
    { value: wrappedValue },
    children,
  );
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
  const snap = readHostSnapshot(navigation, win);
  const rel = resolveRelativeBridgeLocation(snap.url, normalizedBase);
  const fullPath =
    rel !== undefined
      ? joinBridgeBasename(rel, normalizedBase)
      : normalizedBase;
  const parts = parseLocationParts(fullPath);
  return snap.state !== undefined ? { ...parts, state: snap.state } : parts;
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
  const snap = readHostSnapshot(navigation, win);
  const rel = resolveRelativeBridgeLocation(snap.url, basename) ?? '/';
  const parts = parseLocationParts(rel);
  return snap.state !== undefined ? { ...parts, state: snap.state } : parts;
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
    to: string | number,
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
 *   the host channel with full path, `replace`, and `state`, and delegates
 *   numeric `navigate(delta)` calls to the host history without loops.
 */
const originalDataRouterNavigateMap = new WeakMap<
  DataRouterLike,
  DataRouterLike['navigate']
>();

export function useBridgeDataRouterSync(
  routerInstance: DataRouterLike | null | undefined,
  navigation: BridgeNavigation | undefined,
  basename: string | undefined,
  disabled: boolean,
  hostWindow?: Window,
): void {
  const navigationRef = useRef(navigation);
  navigationRef.current = navigation;
  const hostWindowRef = useRef(hostWindow);
  hostWindowRef.current = hostWindow;
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;
  const onChildNavigateRef = useRef<(() => void) | undefined>(undefined);

  const ensureDeltaDelegate = (router: DataRouterLike) => {
    if (
      typeof router.navigate !== 'function' ||
      originalDataRouterNavigateMap.has(router)
    ) {
      return;
    }
    const originalNavigate = router.navigate;
    originalDataRouterNavigateMap.set(router, originalNavigate);
    router.navigate = ((
      to: string | number,
      options?: { replace?: boolean; state?: unknown },
    ) => {
      if (
        typeof to === 'number' &&
        !disabledRef.current &&
        navigationRef.current
      ) {
        return invokeHostHistoryGo(
          navigationRef.current,
          to,
          hostWindowRef.current ?? router.window,
        );
      }
      onChildNavigateRef.current?.();
      return originalNavigate.call(router, to, options);
    }) as DataRouterLike['navigate'];
  };

  // Install numeric delta delegation synchronously before <RouterProvider>
  // renders children so first-mount useLayoutEffect / useEffect navigate(-1)
  // calls delegate to the host history immediately.
  if (!disabled && navigation && routerInstance) {
    ensureDeltaDelegate(routerInstance);
  }

  useEffect(() => {
    if (disabled || !navigation || !routerInstance) return;
    let active = true;
    let syncSeq = 0;
    let pendingHostSync:
      | {
          seq: number;
          target: SyncTarget;
          hostSnap: HostHistorySnapshot;
        }
      | undefined;
    let lastObservedHost: HostHistorySnapshot | undefined;
    let forwardedByChild: ForwardedChildNavigation | undefined;

    const invalidatePendingHostSync = () => {
      syncSeq += 1;
      pendingHostSync = undefined;
    };
    onChildNavigateRef.current = invalidatePendingHostSync;

    const targetWindow = hostWindow ?? routerInstance.window;
    ensureDeltaDelegate(routerInstance);
    const originalNavigate =
      originalDataRouterNavigateMap.get(routerInstance) ??
      routerInstance.navigate;
    const invokeChildNavigate = (
      to: string,
      options?: { replace?: boolean; state?: unknown },
    ) => originalNavigate.call(routerInstance, to, options);

    const getRelative = (
      loc: DataRouterLocationLike | undefined,
    ): string | undefined => {
      if (!loc) return undefined;
      const raw = formatLocationLike(loc);
      return resolveRelativeBridgeLocation(raw, basename) ?? raw;
    };

    let lastCommitted: {
      relative: string | undefined;
      state: unknown;
      key?: string;
    } = {
      relative: getRelative(routerInstance.state?.location),
      state: routerInstance.state?.location?.state,
      key: routerInstance.state?.location?.key,
    };

    const syncFromHost = (force = false) => {
      if (!active) return;
      const hostSnap = readHostSnapshot(navigation, targetWindow);
      if (!force && isSameHostSnapshot(lastObservedHost, hostSnap)) {
        return;
      }
      if (!force && isEchoOfChildForward(forwardedByChild, hostSnap)) {
        forwardedByChild = undefined;
        lastObservedHost = hostSnap;
        return;
      }
      forwardedByChild = undefined;
      lastObservedHost = hostSnap;

      const nextRelative = resolveRelativeBridgeLocation(
        hostSnap.url,
        basename,
      );
      if (!nextRelative) {
        invalidatePendingHostSync();
        return;
      }
      const nextTarget: SyncTarget = {
        relative: nextRelative,
        state: hostSnap.state,
      };

      const inFlightLoc = routerInstance.state?.navigation?.location;
      const effectiveLoc = inFlightLoc ?? routerInstance.state?.location;
      const effectiveTarget: SyncTarget | undefined =
        pendingHostSync?.target ??
        (effectiveLoc
          ? {
              relative: getRelative(effectiveLoc) ?? '/',
              state: effectiveLoc.state,
            }
          : undefined);
      if (isSameTarget(effectiveTarget, nextTarget)) {
        if (pendingHostSync) {
          pendingHostSync.hostSnap = hostSnap;
        } else if (inFlightLoc) {
          pendingHostSync = {
            seq: ++syncSeq,
            target: nextTarget,
            hostSnap,
          };
        }
        return;
      }

      const seq = ++syncSeq;
      const syncEntry = {
        seq,
        target: nextTarget,
        hostSnap,
      };
      pendingHostSync = syncEntry;
      let navResult: void | Promise<void>;
      try {
        const navOpts: { replace: true; state?: unknown } = { replace: true };
        if (hostSnap.state !== undefined) {
          navOpts.state = hostSnap.state;
        }
        navResult = invokeChildNavigate(nextRelative, navOpts);
      } catch {
        if (seq === syncSeq) {
          pendingHostSync = undefined;
        }
        return;
      }

      void Promise.resolve(navResult)
        .catch(() => {})
        .finally(() => {
          if (!active || seq !== syncSeq) return;
          if (pendingHostSync?.seq === seq) {
            pendingHostSync = undefined;
          }
          const latestSnap = readHostSnapshot(navigation, targetWindow);
          if (isSameHostSnapshot(latestSnap, syncEntry.hostSnap)) {
            return;
          }
          const latestHostRel = resolveRelativeBridgeLocation(
            latestSnap.url,
            basename,
          );
          if (!latestHostRel) return;
          const currentLoc =
            routerInstance.state?.navigation?.location ??
            routerInstance.state?.location;
          const currentTarget: SyncTarget | undefined = currentLoc
            ? {
                relative: getRelative(currentLoc) ?? '/',
                state: currentLoc.state,
              }
            : undefined;
          if (
            !isSameTarget(currentTarget, {
              relative: latestHostRel,
              state: latestSnap.state,
            })
          ) {
            syncFromHost(false);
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
            const nextTarget: SyncTarget = {
              relative: nextRelative,
              state: loc.state,
            };

            if (
              nextRelative === lastCommitted.relative &&
              nextKey === lastCommitted.key &&
              isSameState(loc.state, lastCommitted.state)
            ) {
              if (state?.navigation?.state === 'idle' && pendingHostSync) {
                pendingHostSync = undefined;
              }
              return;
            }
            lastCommitted = {
              relative: nextRelative,
              state: loc.state,
              key: nextKey,
            };

            const settlingHostSync = pendingHostSync;
            if (settlingHostSync) {
              pendingHostSync = undefined;
              if (isSameTarget(settlingHostSync.target, nextTarget)) {
                return;
              }
            }

            const action = state?.historyAction;
            if (action !== 'PUSH' && action !== 'REPLACE') {
              return;
            }

            const beforeSnap = readHostSnapshot(navigation, targetWindow);
            if (!resolveRelativeBridgeLocation(beforeSnap.url, basename)) {
              return;
            }
            if (
              settlingHostSync &&
              !isSameHostSnapshot(beforeSnap, settlingHostSync.hostSnap)
            ) {
              return;
            }

            const fullHostPath = joinBridgeBasename(nextRelative, basename);
            const navOpts: { replace?: boolean; state?: unknown } = {
              replace: Boolean(settlingHostSync) || action === 'REPLACE',
            };
            if (
              (loc.state !== undefined && loc.state !== null) ||
              beforeSnap.state != null
            ) {
              navOpts.state = loc.state ?? null;
            }
            forwardedByChild = {
              url: fullHostPath,
              state: loc.state,
              hostKeyBefore: beforeSnap.key,
              hostStateBefore: beforeSnap.state,
            };
            try {
              void Promise.resolve(
                navigation.navigate(fullHostPath, navOpts),
              ).catch(() => {});
            } catch {
              // Ignore host navigation rejection to keep child router healthy
            }
          })
        : undefined;

    const unsubscribeHost = navigation.subscribe(() => syncFromHost(false));
    syncFromHost(true);
    return () => {
      active = false;
      onChildNavigateRef.current = undefined;
      unsubscribeHost();
      unsubscribeChild?.();
      const restored = originalDataRouterNavigateMap.get(routerInstance);
      if (restored) {
        routerInstance.navigate = restored;
        originalDataRouterNavigateMap.delete(routerInstance);
      }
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
  const pendingHostTargetRef = useRef<SyncTarget | undefined>(undefined);
  const lastObservedHostRef = useRef<HostHistorySnapshot | undefined>(
    undefined,
  );
  const forwardedByChildRef = useRef<ForwardedChildNavigation | undefined>(
    undefined,
  );
  const lastCommittedRef = useRef<{
    relative: string;
    state: unknown;
    key?: string;
  }>({
    relative: formatLocationLike(location),
    state: location.state,
    key: location.key,
  });

  useEffect(() => {
    let active = true;
    const syncFromHost = (force = false) => {
      if (!active) return;
      const hostSnap = readHostSnapshot(navigation, hostWindow);
      if (!force && isSameHostSnapshot(lastObservedHostRef.current, hostSnap)) {
        return;
      }
      if (
        !force &&
        isEchoOfChildForward(forwardedByChildRef.current, hostSnap)
      ) {
        forwardedByChildRef.current = undefined;
        lastObservedHostRef.current = hostSnap;
        return;
      }
      forwardedByChildRef.current = undefined;
      lastObservedHostRef.current = hostSnap;

      const nextRelative = resolveRelativeBridgeLocation(
        hostSnap.url,
        basename,
      );
      if (!nextRelative) {
        pendingHostTargetRef.current = undefined;
        return;
      }
      const nextTarget: SyncTarget = {
        relative: nextRelative,
        state: hostSnap.state,
      };
      const effectiveTarget: SyncTarget = pendingHostTargetRef.current ?? {
        relative: formatLocationLike(locationRef.current),
        state: locationRef.current.state,
      };
      if (isSameTarget(effectiveTarget, nextTarget)) {
        return;
      }
      pendingHostTargetRef.current = nextTarget;
      const navOpts: { replace: true; state?: unknown } = { replace: true };
      if (hostSnap.state !== undefined) {
        navOpts.state = hostSnap.state;
      }
      navigateRef.current(nextRelative, navOpts);
    };
    const unsubscribe = navigation.subscribe(() => syncFromHost(false));
    syncFromHost(true);
    return () => {
      active = false;
      unsubscribe();
    };
  }, [navigation, basename, hostWindow]);

  useEffect(() => {
    const currentRelative = formatLocationLike(location);
    const currentTarget: SyncTarget = {
      relative: currentRelative,
      state: location.state,
    };

    if (
      pendingHostTargetRef.current &&
      isSameTarget(pendingHostTargetRef.current, currentTarget)
    ) {
      pendingHostTargetRef.current = undefined;
      lastCommittedRef.current = {
        relative: currentRelative,
        state: location.state,
        key: location.key,
      };
      return;
    }

    const prev = lastCommittedRef.current;
    if (
      prev.relative === currentRelative &&
      prev.key === location.key &&
      isSameState(prev.state, location.state)
    ) {
      return;
    }
    lastCommittedRef.current = {
      relative: currentRelative,
      state: location.state,
      key: location.key,
    };

    if (pendingHostTargetRef.current && navigationType === 'REPLACE') {
      return;
    }
    if (navigationType !== 'PUSH' && navigationType !== 'REPLACE') {
      return;
    }

    const beforeSnap = readHostSnapshot(navigation, hostWindow);
    if (!resolveRelativeBridgeLocation(beforeSnap.url, basename)) {
      return;
    }
    const fullHostPath = joinBridgeBasename(currentRelative, basename);
    const navOpts: { replace?: boolean; state?: unknown } = {
      replace: navigationType === 'REPLACE',
    };
    if (
      (location.state !== undefined && location.state !== null) ||
      beforeSnap.state != null
    ) {
      navOpts.state = location.state ?? null;
    }
    forwardedByChildRef.current = {
      url: fullHostPath,
      state: location.state,
      hostKeyBefore: beforeSnap.key,
      hostStateBefore: beforeSnap.state,
    };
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
    hostWindow,
  ]);

  return null;
}

/**
 * Component mounted inside a legacy `bridge-react` `<BrowserRouter>` (v5)
 * to bidirectionally sync host `BridgeNavigation` updates via `useHistory()`.
 */
interface SavedV5HistoryGoMethods {
  hadGo: boolean;
  hadGoBack: boolean;
  hadGoForward: boolean;
  originalGo?: (delta: number) => void;
  originalGoBack?: () => void;
  originalGoForward?: () => void;
}

const originalV5HistoryMap = new WeakMap<object, SavedV5HistoryGoMethods>();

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
    go?: (delta: number) => void;
    goBack?: () => void;
    goForward?: () => void;
  };
  hostWindow?: Window;
}) {
  const location = useLocation();
  const history = useHistory();
  const locationRef = useRef(location);
  locationRef.current = location;
  const historyRef = useRef(history);
  historyRef.current = history;
  const navigationRef = useRef(navigation);
  navigationRef.current = navigation;
  const hostWindowRef = useRef(hostWindow);
  hostWindowRef.current = hostWindow;
  const pendingHostTargetRef = useRef<SyncTarget | undefined>(undefined);
  const lastObservedHostRef = useRef<HostHistorySnapshot | undefined>(
    undefined,
  );
  const forwardedByChildRef = useRef<ForwardedChildNavigation | undefined>(
    undefined,
  );
  const lastCommittedRef = useRef<{
    relative: string;
    state: unknown;
    key?: string;
  }>({
    relative: formatLocationLike(location),
    state: location.state,
    key: location.key,
  });

  const ensureV5GoDelegate = (targetHistory: typeof history) => {
    if (!targetHistory || originalV5HistoryMap.has(targetHistory)) return;
    originalV5HistoryMap.set(targetHistory, {
      hadGo: 'go' in targetHistory,
      hadGoBack: 'goBack' in targetHistory,
      hadGoForward: 'goForward' in targetHistory,
      originalGo: targetHistory.go,
      originalGoBack: targetHistory.goBack,
      originalGoForward: targetHistory.goForward,
    });
    const delegateGo = (delta: number) => {
      void Promise.resolve(
        invokeHostHistoryGo(
          navigationRef.current,
          delta,
          hostWindowRef.current,
        ),
      ).catch(() => {});
    };
    targetHistory.go = delegateGo;
    targetHistory.goBack = () => delegateGo(-1);
    targetHistory.goForward = () => delegateGo(1);
  };

  // Install before sibling children render so first-mount useLayoutEffect /
  // useEffect goBack() / go(-1) calls delegate to the host history immediately.
  ensureV5GoDelegate(history);

  useEffect(() => {
    let active = true;
    const targetHistory = historyRef.current;
    ensureV5GoDelegate(targetHistory);

    const syncFromHost = (force = false) => {
      if (!active) return;
      const hostSnap = readHostSnapshot(navigation, hostWindow);
      if (!force && isSameHostSnapshot(lastObservedHostRef.current, hostSnap)) {
        return;
      }
      if (
        !force &&
        isEchoOfChildForward(forwardedByChildRef.current, hostSnap)
      ) {
        forwardedByChildRef.current = undefined;
        lastObservedHostRef.current = hostSnap;
        return;
      }
      forwardedByChildRef.current = undefined;
      lastObservedHostRef.current = hostSnap;

      const nextRelative = resolveRelativeBridgeLocation(
        hostSnap.url,
        basename,
      );
      if (!nextRelative) {
        pendingHostTargetRef.current = undefined;
        return;
      }
      const nextTarget: SyncTarget = {
        relative: nextRelative,
        state: hostSnap.state,
      };
      const effectiveTarget: SyncTarget = pendingHostTargetRef.current ?? {
        relative: formatLocationLike(locationRef.current),
        state: locationRef.current.state,
      };
      if (isSameTarget(effectiveTarget, nextTarget)) {
        return;
      }
      pendingHostTargetRef.current = nextTarget;
      if (hostSnap.state !== undefined) {
        historyRef.current.replace(nextRelative, hostSnap.state);
      } else {
        historyRef.current.replace(nextRelative);
      }
    };
    const unsubscribe = navigation.subscribe(() => syncFromHost(false));
    syncFromHost(true);
    return () => {
      active = false;
      unsubscribe();
      const saved = originalV5HistoryMap.get(targetHistory);
      if (saved) {
        if (saved.hadGo) {
          targetHistory.go = saved.originalGo;
        } else {
          delete targetHistory.go;
        }
        if (saved.hadGoBack) {
          targetHistory.goBack = saved.originalGoBack;
        } else {
          delete targetHistory.goBack;
        }
        if (saved.hadGoForward) {
          targetHistory.goForward = saved.originalGoForward;
        } else {
          delete targetHistory.goForward;
        }
        originalV5HistoryMap.delete(targetHistory);
      }
    };
  }, [navigation, basename, hostWindow]);

  useEffect(() => {
    const currentRelative = formatLocationLike(location);
    const currentTarget: SyncTarget = {
      relative: currentRelative,
      state: location.state,
    };

    if (
      pendingHostTargetRef.current &&
      isSameTarget(pendingHostTargetRef.current, currentTarget)
    ) {
      pendingHostTargetRef.current = undefined;
      lastCommittedRef.current = {
        relative: currentRelative,
        state: location.state,
        key: location.key,
      };
      return;
    }

    const prev = lastCommittedRef.current;
    if (
      prev.relative === currentRelative &&
      prev.key === location.key &&
      isSameState(prev.state, location.state)
    ) {
      return;
    }
    lastCommittedRef.current = {
      relative: currentRelative,
      state: location.state,
      key: location.key,
    };

    const action = historyRef.current.action;
    if (pendingHostTargetRef.current && action === 'REPLACE') {
      return;
    }
    if (action !== 'PUSH' && action !== 'REPLACE') {
      return;
    }

    const beforeSnap = readHostSnapshot(navigation, hostWindow);
    if (!resolveRelativeBridgeLocation(beforeSnap.url, basename)) {
      return;
    }
    const fullHostPath = joinBridgeBasename(currentRelative, basename);
    const navOpts: { replace?: boolean; state?: unknown } = {
      replace: action === 'REPLACE',
    };
    if (
      (location.state !== undefined && location.state !== null) ||
      beforeSnap.state != null
    ) {
      navOpts.state = location.state ?? null;
    }
    forwardedByChildRef.current = {
      url: fullHostPath,
      state: location.state,
      hostKeyBefore: beforeSnap.key,
      hostStateBefore: beforeSnap.state,
    };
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
    hostWindow,
  ]);

  return null;
}
