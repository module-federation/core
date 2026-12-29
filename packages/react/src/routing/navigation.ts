import type { BridgeNavigation, BridgeNavigationSnapshot } from '../types';
import {
  formatBridgeLocation,
  inferBasenameFromSplat,
  joinBasename,
  normalizeBasename,
  stripBasename,
  type BridgeLocationLike,
} from './path';

export interface CreateBrowserNavigationOptions {
  /** Window instance to bind to. Defaults to global `window`. */
  window?: Window;
  /** Use `location.hash` routing instead of pathname history routing. */
  hashRouter?: boolean;
}

export type BridgeNavigateFn =
  | {
      (
        to: string,
        options?: { replace?: boolean; state?: unknown },
      ): void | Promise<void>;
      (delta: number): void | Promise<void>;
    }
  | ((
      to: string | number,
      options?: { replace?: boolean; state?: unknown },
    ) => void | Promise<void>)
  | ((options: {
      to: string;
      replace?: boolean;
      state?: unknown;
    }) => void | Promise<void>);

/** Structural shape matching React Router v6/v7 Data Router (`createBrowserRouter` / `createMemoryRouter`). */
export interface BridgeHostDataRouterLike {
  basename?: string;
  state: {
    location: {
      pathname: string;
      search?: string;
      hash?: string;
      state?: unknown;
      key?: string;
    };
    navigation?: {
      location?: {
        pathname: string;
        search?: string;
        hash?: string;
        state?: unknown;
        key?: string;
      };
    };
    historyAction?: 'POP' | 'PUSH' | 'REPLACE';
    initialized?: boolean;
  };
  subscribe: (listener: (...args: any[]) => void) => () => void;
  navigate: {
    (to: number): void | Promise<void>;
    (
      to: string,
      options?: { replace?: boolean; state?: unknown },
    ): void | Promise<void>;
  };
  createHref?: (to: any) => string;
  window?: Window;
}

/** Structural shape matching TanStack Router (`createRouter`). */
export interface BridgeHostTanStackRouterLike {
  basepath?: string;
  state: {
    location: {
      pathname: string;
      searchStr?: string;
      search?: string | Record<string, unknown>;
      hash?: string;
      href?: string;
      state?: { key?: string; __TSR_key?: string };
    };
    status?: string;
  };
  history?: {
    location?: {
      pathname: string;
      search?: string;
      hash?: string;
      href?: string;
      state?: { key?: string; __TSR_key?: string };
    };
    push: (path: string, state?: any) => void;
    replace: (path: string, state?: any) => void;
    go: (delta: number) => void;
    subscribe: (listener: () => void) => () => void;
    createHref?: (path: string) => string;
  };
  subscribe?: (
    eventType: 'onResolved' | 'onLoad' | 'onRendered' | string,
    listener: (...args: any[]) => void,
  ) => () => void;
  navigate: (options: {
    to: string;
    replace?: boolean;
    state?: unknown;
  }) => void | Promise<void>;
  buildLocation?: (...args: any[]) => any;
}

/** Declarative hook-based host router binding (works with React Router, TanStack Router, Modern.js, etc.). */
export interface BridgeHostRouterHooksInput {
  /** Current host router location (`useLocation()` or URL string). */
  location: BridgeLocationLike;
  /** Host router navigate function (`useNavigate()`). */
  navigate: BridgeNavigateFn;
  /** Optional relative history traversal handler (`navigator.go(delta)` / `router.navigate(delta)`). */
  go?: (delta: number) => void | Promise<void>;
  /** Optional authoritative snapshot reader returning `{ url, state, key }`. */
  getSnapshot?: () => BridgeNavigationSnapshot;
  /** Host router's own root basename/basepath (defaults to `'/'`). */
  routerBasename?: string;
  /** Explicit remote mount basename. Takes precedence over `splat`. */
  basename?: string;
  /** Wildcard splat parameter (e.g. React Router `useParams()['*']` or TanStack `_splat`). */
  splat?: string;
  /** Optional href formatter for browser/hash mode verification. */
  createHref?: (to: string) => string;
  /** Optional imperative subscribe channel if updates do not always re-render the provider. */
  subscribe?: (listener: () => void) => () => void;
  /** Navigation syntax hint. Auto-detected when omitted. */
  navigateStyle?: 'positional' | 'object';
}

export interface BridgeHostRouterInstanceWrapper {
  router: BridgeHostDataRouterLike | BridgeHostTanStackRouterLike;
  basename?: string;
  splat?: string;
  routerBasename?: string;
}

export type BridgeHostRouterInput =
  | BridgeNavigation
  | BridgeHostRouterHooksInput
  | BridgeHostDataRouterLike
  | BridgeHostTanStackRouterLike
  | BridgeHostRouterInstanceWrapper;

export interface BridgeMountWindow {
  window: Window;
  notifyPeers: () => void;
}

export function readBrowserLogicalLocation(
  location: Window['location'] | URL,
  hashRouter: boolean,
): string {
  if (!hashRouter) {
    return `${location.pathname}${location.search}${location.hash}`;
  }
  const value = location.hash.slice(1) || '/';
  return value.startsWith('/') || value.startsWith('.') ? value : `/${value}`;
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

function unwrapBrowserHistoryState(raw: unknown): {
  state: unknown;
  key?: string;
} {
  if (isReactRouterHistoryWrapper(raw)) {
    return {
      state: raw.usr ?? null,
      key: raw.key,
    };
  }
  if (isIsolatedInitialIdxStub(raw)) {
    return { state: undefined };
  }
  return { state: raw ?? undefined };
}

/**
 * Zero-framework default `BridgeNavigation` backed by browser History API.
 * Safely degrades to a read-only stub when invoked during SSR.
 */
export function createBrowserNavigation(
  options: CreateBrowserNavigationOptions = {},
): BridgeNavigation {
  const hashRouter = Boolean(options.hashRouter);
  const getWindow = (): Window | undefined =>
    options.window ?? (typeof window !== 'undefined' ? window : undefined);
  const ownWrittenStates = new WeakMap<object, unknown>();
  const externalInitialStubs = new WeakSet<object>();
  const explicitIdxZeroUrls = new Set<string>();
  const explicitNullUrls = new Set<string>();
  const initialWin = getWindow();
  if (initialWin && isIsolatedInitialIdxStub(initialWin.history.state)) {
    externalInitialStubs.add(initialWin.history.state as object);
  }

  return {
    createHref(to: string): string {
      if (!hashRouter) return to;
      return `#${to.startsWith('/') ? to : `/${to}`}`;
    },
    getLocation(): string {
      const win = getWindow();
      if (!win) return '/';
      return readBrowserLogicalLocation(win.location, hashRouter);
    },
    getSnapshot(): BridgeNavigationSnapshot {
      const win = getWindow();
      if (!win) return { url: '/' };
      const url = readBrowserLogicalLocation(win.location, hashRouter);
      const raw = win.history.state;
      if (raw === null) {
        return {
          url,
          state: explicitNullUrls.has(url) ? null : undefined,
        };
      }
      if (raw && typeof raw === 'object') {
        if (ownWrittenStates.has(raw)) {
          return { url, state: ownWrittenStates.get(raw) };
        }
        if (externalInitialStubs.has(raw)) {
          return { url, state: undefined };
        }
        if (isIsolatedInitialIdxStub(raw)) {
          if (explicitIdxZeroUrls.has(url)) {
            return { url, state: raw };
          }
          externalInitialStubs.add(raw);
          return { url, state: undefined };
        }
      }
      const unwrapped = unwrapBrowserHistoryState(raw);
      return {
        url,
        state: unwrapped.state,
        ...(unwrapped.key !== undefined ? { key: unwrapped.key } : {}),
      };
    },
    subscribe(listener: () => void): () => void {
      const win = getWindow();
      if (!win) return () => {};
      win.addEventListener('popstate', listener);
      if (hashRouter) {
        win.addEventListener('hashchange', listener);
      }
      return () => {
        win.removeEventListener('popstate', listener);
        if (hashRouter) {
          win.removeEventListener('hashchange', listener);
        }
      };
    },
    navigate(
      to: string | number,
      navOptions?: { replace?: boolean; state?: unknown },
    ): void {
      const win = getWindow();
      if (!win) return;
      if (typeof to === 'number') {
        win.history.go(to);
        return;
      }
      if (!to.startsWith('/') || to.startsWith('//')) {
        throw new Error(
          'Remote navigation requires an absolute local pathname.',
        );
      }
      const current = readBrowserLogicalLocation(win.location, hashRouter);
      const hasState = Boolean(navOptions && 'state' in navOptions);
      if (current === to && !hasState) return;
      const targetHref = hashRouter ? `#${to}` : to;
      const prevRawState = win.history.state;
      const prevWasOwnIdxZero =
        Boolean(prevRawState && typeof prevRawState === 'object') &&
        isIsolatedInitialIdxStub(prevRawState) &&
        (ownWrittenStates.has(prevRawState as object) ||
          (!externalInitialStubs.has(prevRawState as object) &&
            explicitIdxZeroUrls.has(current)));
      const prevWasExplicitNull =
        prevRawState === null && explicitNullUrls.has(current);
      if (navOptions?.replace) {
        const nextState = hasState ? navOptions!.state : prevRawState;
        win.history.replaceState(nextState, '', targetHref);
        const storedRaw = win.history.state;
        if (hasState) {
          if (storedRaw && typeof storedRaw === 'object') {
            ownWrittenStates.set(storedRaw, nextState);
          }
          if (isIsolatedInitialIdxStub(nextState)) {
            explicitIdxZeroUrls.add(to);
          } else if (prevWasOwnIdxZero) {
            explicitIdxZeroUrls.delete(current);
          }
          if (nextState === null) {
            explicitNullUrls.add(to);
          } else {
            if (prevWasExplicitNull) {
              explicitNullUrls.delete(current);
            }
            if (storedRaw === null) {
              explicitNullUrls.delete(to);
            }
          }
        } else if (prevRawState && typeof prevRawState === 'object') {
          if (ownWrittenStates.has(prevRawState)) {
            if (storedRaw && typeof storedRaw === 'object') {
              ownWrittenStates.set(
                storedRaw,
                ownWrittenStates.get(prevRawState),
              );
            }
            if (prevWasOwnIdxZero) {
              explicitIdxZeroUrls.add(to);
            }
          } else if (
            externalInitialStubs.has(prevRawState) ||
            (isIsolatedInitialIdxStub(prevRawState) && !prevWasOwnIdxZero)
          ) {
            if (storedRaw && typeof storedRaw === 'object') {
              externalInitialStubs.add(storedRaw);
            }
          }
        } else if (prevRawState === null) {
          if (prevWasExplicitNull) {
            if (current !== to) {
              explicitNullUrls.delete(current);
            }
            explicitNullUrls.add(to);
          } else if (storedRaw === null) {
            explicitNullUrls.delete(to);
          }
        }
      } else {
        const nextState = hasState ? navOptions!.state : null;
        win.history.pushState(nextState, '', targetHref);
        const storedRaw = win.history.state;
        if (storedRaw && typeof storedRaw === 'object') {
          ownWrittenStates.set(storedRaw, nextState);
        }
        if (hasState && isIsolatedInitialIdxStub(nextState)) {
          explicitIdxZeroUrls.add(to);
        }
        if (hasState && nextState === null) {
          explicitNullUrls.add(to);
        } else if (storedRaw === null) {
          explicitNullUrls.delete(to);
        }
      }
      win.dispatchEvent(
        new PopStateEvent('popstate', { state: win.history.state }),
      );
    },
    go(delta: number): void {
      const win = getWindow();
      if (!win) return;
      win.history.go(delta);
    },
  };
}

/**
 * Adapt `popstate` events per mounted router without mutating browser locations
 * or history state, preventing self-echo loops when notifying sibling routers.
 */
export function createBridgeMountWindow(
  getRouter: () =>
    | {
        state: {
          location: {
            pathname: string;
            search: string;
            hash: string;
            key?: string;
          };
          navigation?: {
            location?: {
              pathname: string;
              search: string;
              hash: string;
              key?: string;
            };
          };
        };
      }
    | undefined,
  isHashRouter: () => boolean,
  sourceWindow: Window = window,
): BridgeMountWindow {
  const popListeners = new Map<EventListener, EventListener>();
  let notifyingPeers = false;

  const mountWindow = new Proxy(sourceWindow, {
    get(target, property) {
      if (property === 'addEventListener') {
        return (
          type: string,
          listener: EventListener,
          options?: AddEventListenerOptions,
        ) => {
          if (type !== 'popstate') {
            return target.addEventListener(type, listener, options);
          }
          const wrapped: EventListener = (event) => {
            if (notifyingPeers) return;
            const router = getRouter();
            const next = readBrowserLogicalLocation(
              target.location,
              isHashRouter(),
            );
            const pending = router?.state.navigation?.location;
            const current = pending ?? router?.state.location;
            if (
              current &&
              `${current.pathname}${current.search}${current.hash}` === next &&
              (current.key ?? 'default') ===
                (target.history.state?.key ?? 'default')
            ) {
              return;
            }
            listener(event);
          };
          popListeners.set(listener, wrapped);
          target.addEventListener(type, wrapped, options);
        };
      }
      if (property === 'dispatchEvent') {
        return (event: Event) => {
          for (const listener of popListeners.values()) listener(event);
          return true;
        };
      }
      if (property === 'removeEventListener') {
        return (
          type: string,
          listener: EventListener,
          options?: EventListenerOptions,
        ) => {
          target.removeEventListener(
            type,
            popListeners.get(listener) ?? listener,
            options,
          );
          popListeners.delete(listener);
        };
      }
      const value = Reflect.get(target, property);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });

  return {
    window: mountWindow,
    notifyPeers() {
      notifyingPeers = true;
      try {
        sourceWindow.dispatchEvent(
          new PopStateEvent('popstate', { state: sourceWindow.history.state }),
        );
      } finally {
        notifyingPeers = false;
      }
    },
  };
}

export function isBridgeNavigation(value: unknown): value is BridgeNavigation {
  return Boolean(
    value &&
    typeof value === 'object' &&
    typeof (value as BridgeNavigation).getLocation === 'function' &&
    typeof (value as BridgeNavigation).subscribe === 'function' &&
    typeof (value as BridgeNavigation).navigate === 'function' &&
    !('state' in value) &&
    !('location' in value),
  );
}

export function isTanStackRouterLike(
  value: unknown,
): value is BridgeHostTanStackRouterLike {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  if (!candidate.state || typeof candidate.state !== 'object') return false;
  const state = candidate.state as Record<string, unknown>;
  if (!state.location || typeof state.location !== 'object') return false;
  return (
    typeof candidate.buildLocation === 'function' ||
    typeof (candidate.history as Record<string, unknown> | undefined)?.push ===
      'function' ||
    'basepath' in candidate ||
    'searchStr' in (state.location as Record<string, unknown>)
  );
}

export function isDataRouterLike(
  value: unknown,
): value is BridgeHostDataRouterLike {
  if (!value || typeof value !== 'object') return false;
  if (isTanStackRouterLike(value)) return false;
  const candidate = value as Record<string, unknown>;
  return Boolean(
    candidate.state &&
    typeof candidate.state === 'object' &&
    'location' in (candidate.state as Record<string, unknown>) &&
    typeof candidate.subscribe === 'function' &&
    typeof candidate.navigate === 'function',
  );
}

export function isHostRouterInstanceWrapper(
  value: unknown,
): value is BridgeHostRouterInstanceWrapper {
  return Boolean(
    value &&
    typeof value === 'object' &&
    'router' in value &&
    (isDataRouterLike((value as BridgeHostRouterInstanceWrapper).router) ||
      isTanStackRouterLike((value as BridgeHostRouterInstanceWrapper).router)),
  );
}

export function isHostRouterHooksInput(
  value: unknown,
): value is BridgeHostRouterHooksInput {
  return Boolean(
    value &&
    typeof value === 'object' &&
    'location' in value &&
    typeof (value as BridgeHostRouterHooksInput).navigate === 'function',
  );
}

export function invokeBridgeNavigate(
  navigate: BridgeNavigateFn,
  to: string | number,
  options?: {
    replace?: boolean;
    state?: unknown;
    style?: 'positional' | 'object';
  },
): void | Promise<void> {
  if (typeof to === 'number') {
    if (options?.style === 'object') {
      if (typeof window !== 'undefined') {
        window.history.go(to);
      }
      return;
    }
    return (navigate as (delta: number) => void | Promise<void>)(to);
  }
  const hasState = Boolean(options && 'state' in options);
  if (options?.style === 'object') {
    return (
      navigate as (opts: {
        to: string;
        replace?: boolean;
        state?: unknown;
      }) => void | Promise<void>
    )({
      to,
      ...(options.replace !== undefined ? { replace: options.replace } : {}),
      ...(hasState ? { state: options!.state } : {}),
    });
  }
  const positionalOptions: { replace?: boolean; state?: unknown } = {};
  if (options?.replace !== undefined) {
    positionalOptions.replace = options.replace;
  }
  if (hasState) {
    positionalOptions.state = options!.state;
  }
  return (
    navigate as (
      target: string,
      opts?: { replace?: boolean; state?: unknown },
    ) => void | Promise<void>
  )(
    to,
    Object.keys(positionalOptions).length > 0 ? positionalOptions : undefined,
  );
}

export function readTanStackLocationUrl(
  router: BridgeHostTanStackRouterLike,
): string {
  const loc = router.state.location;
  if (typeof loc.href === 'string' && loc.href) {
    return formatBridgeLocation(loc.href);
  }
  return formatBridgeLocation({
    pathname: loc.pathname,
    searchStr:
      typeof loc.searchStr === 'string'
        ? loc.searchStr
        : typeof loc.search === 'string'
          ? loc.search
          : '',
    hash: loc.hash,
  });
}

/**
 * Adapt a React Router Data Router or TanStack Router instance into a
 * framework-agnostic `BridgeNavigation` + resolved mount `basename`.
 */
export function createHostRouterInstanceAdapter(
  router: BridgeHostDataRouterLike | BridgeHostTanStackRouterLike,
  options?: {
    basename?: string;
    splat?: string;
    routerBasename?: string;
  },
): {
  navigation: BridgeNavigation;
  getBasename: () => string | undefined;
} {
  if (isTanStackRouterLike(router)) {
    const routerBase = normalizeBasename(
      options?.routerBasename ?? router.basepath ?? '/',
    );
    const getFullLocation = () => {
      const raw = readTanStackLocationUrl(router);
      if (routerBase !== '/' && stripBasename(raw, routerBase) === undefined) {
        return joinBasename(raw, routerBase);
      }
      return raw;
    };
    const navigation: BridgeNavigation = {
      createHref: router.history?.createHref
        ? (to: string) => router.history!.createHref!(to)
        : (to: string) => to,
      getLocation: getFullLocation,
      getSnapshot(): BridgeNavigationSnapshot {
        const loc = router.state.location;
        const locState = loc.state ?? router.history?.location?.state;
        const rawKey =
          locState && typeof locState === 'object'
            ? (locState.__TSR_key ?? locState.key)
            : undefined;
        return {
          url: getFullLocation(),
          state: locState,
          ...(typeof rawKey === 'string' ? { key: rawKey } : {}),
        };
      },
      subscribe(listener: () => void): () => void {
        const unsubs: Array<() => void> = [];
        if (typeof router.subscribe === 'function') {
          unsubs.push(router.subscribe('onResolved', listener));
        }
        if (typeof router.history?.subscribe === 'function') {
          unsubs.push(router.history.subscribe(listener));
        }
        return () => {
          for (const unsub of unsubs) unsub();
        };
      },
      navigate(
        to: string | number,
        navOptions?: { replace?: boolean; state?: unknown },
      ) {
        if (typeof to === 'number') {
          if (router.history?.go) {
            router.history.go(to);
          } else if (typeof window !== 'undefined') {
            window.history.go(to);
          }
          return;
        }
        const target = stripBasename(to, routerBase);
        if (target === undefined) {
          throw new Error(
            'Remote navigation is outside the host Router basename.',
          );
        }
        return router.navigate({
          to: target,
          ...(navOptions?.replace !== undefined
            ? { replace: navOptions.replace }
            : {}),
          ...(navOptions && 'state' in navOptions
            ? { state: navOptions.state }
            : {}),
        });
      },
      go(delta: number) {
        if (router.history?.go) {
          router.history.go(delta);
        } else if (typeof window !== 'undefined') {
          window.history.go(delta);
        }
      },
    };
    const getBasename = () => {
      if (options?.basename !== undefined) {
        return normalizeBasename(options.basename);
      }
      if (options?.splat !== undefined) {
        const full = getFullLocation();
        return inferBasenameFromSplat(full, options.splat);
      }
      return undefined;
    };
    return { navigation, getBasename };
  }

  // React Router Data Router
  const routerBase = normalizeBasename(
    options?.routerBasename ?? router.basename ?? '/',
  );
  const getFullLocation = () => formatBridgeLocation(router.state.location);
  const navigation: BridgeNavigation = {
    createHref: router.createHref
      ? (to: string) => router.createHref!(to)
      : undefined,
    getLocation: getFullLocation,
    getSnapshot(): BridgeNavigationSnapshot {
      const loc = router.state.location;
      return {
        url: getFullLocation(),
        state: loc.state,
        ...(loc.key !== undefined ? { key: loc.key } : {}),
      };
    },
    subscribe(listener: () => void): () => void {
      return router.subscribe(() => listener());
    },
    navigate(
      to: string | number,
      navOptions?: { replace?: boolean; state?: unknown },
    ) {
      if (typeof to === 'number') {
        return router.navigate(to);
      }
      const target = stripBasename(to, routerBase);
      if (target === undefined) {
        throw new Error(
          'Remote navigation is outside the host Router basename.',
        );
      }
      return router.navigate(target, navOptions);
    },
    go(delta: number) {
      return router.navigate(delta);
    },
  };
  const getBasename = () => {
    if (options?.basename !== undefined) {
      return normalizeBasename(options.basename);
    }
    if (options?.splat !== undefined) {
      return inferBasenameFromSplat(getFullLocation(), options.splat);
    }
    return undefined;
  };
  return { navigation, getBasename };
}
