import React from 'react';
import type {
  BridgeMemoryRoute,
  BridgeNavigation,
  NormalizedBridgeMemoryRoute,
  ProviderParams,
} from '../types';
import type { BridgeInitialLocation } from '../routing/path';

export interface BridgeRouterContextValue extends ProviderParams {
  /** Mount basename passed by the consumer (defaults to `'/'`). */
  basename: string;
  /**
   * Normalized basename safe to pass directly to a producer router
   * (`<BrowserRouter basename={...}>` or `createRouter({ basepath })`).
   * In `memoryRoute` mode this resolves to `memoryRoute.basename` (default `'/'`)
   * to avoid double-basename stacking.
   */
  routerBasename: string;
  /** Raw memory route options when the consumer requested isolated memory routing. */
  memoryRoute?: BridgeMemoryRoute;
  /** Normalized memory route (`initialEntries`, `initialIndex`, `activePath`, `basename`). */
  normalizedMemoryRoute?: NormalizedBridgeMemoryRoute;
  /** Initial location resolved consistently across SSR request URL, CSR window.location, and memoryRoute. */
  initialLocation: BridgeInitialLocation;
  /** Host navigation channel (`undefined` in `memoryRoute` mode to enforce isolation). */
  navigation?: BridgeNavigation;
  /** True when rendering inside server-side `renderStream`. */
  isSSR: boolean;
}

export const RouterContext =
  /* @__PURE__ */ React.createContext<BridgeRouterContextValue | null>(null);

/**
 * Router integration for application Roots, isolated per provider mount.
 * Returns normalized routing state (`basename`, `routerBasename`, `memoryRoute`,
 * `normalizedMemoryRoute`, `initialLocation`, `navigation`, `isSSR`) or `null`
 * when rendered standalone outside `createBridgeComponent`.
 */
export function useBridgeRouter(): BridgeRouterContextValue | null {
  return React.useContext(RouterContext);
}
