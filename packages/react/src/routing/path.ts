import {
  normalizeBridgeMemoryRoute,
  type BridgeMemoryRouteOptions,
  type NormalizedBridgeMemoryRoute,
} from '../memoryRoute';

export interface BridgeLocationObject {
  pathname: string;
  search?: string;
  searchStr?: string;
  hash?: string;
  href?: string;
  key?: string;
  state?: unknown;
}

export type BridgeLocationLike = string | BridgeLocationObject;

export interface BridgeInitialLocation {
  pathname: string;
  search: string;
  hash: string;
  fullPath: string;
  relativePath: string;
  basename: string;
  routerBasename: string;
  memoryRoute?: NormalizedBridgeMemoryRoute;
}

export interface ResolveInitialBridgeLocationOptions {
  /** Explicit URL or path (e.g. SSR request URL). Falls back to `window.location` in browsers. */
  url?: string;
  /** Consumer mount basename. Defaults to `'/'`. */
  basename?: string;
  /** Optional memory route configuration; takes precedence over URL-connected routing. */
  memoryRoute?: BridgeMemoryRouteOptions;
  /** Interpret `window.location.hash` as the logical route path when `url` is omitted. */
  hashRouter?: boolean;
}

function safeDecodeURIComponent(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/**
 * Normalize a mount basename into an absolute pathname without trailing slash
 * (except `'/'`). Throws if the value is relative or contains query/hash/double-slash.
 */
export function normalizeBasename(value?: string): string {
  if (value === undefined || value === '' || value === '/') return '/';
  if (!value.startsWith('/') || value.includes('//') || /[?#\\]/.test(value)) {
    throw new Error(
      'Remote basename must be an absolute pathname without query or hash.',
    );
  }
  return value.replace(/\/+$/, '') || '/';
}

/**
 * Format a string path or router location object (`useLocation()` from React Router,
 * TanStack Router, etc.) into a canonical `pathname + search + hash` string.
 */
export function formatBridgeLocation(location: BridgeLocationLike): string {
  if (typeof location === 'string') {
    if (!location) return '/';
    if (/^[a-z][a-z\d+.-]*:/i.test(location)) {
      const parsed = new URL(location);
      return `${parsed.pathname}${parsed.search}${parsed.hash}`;
    }
    return location.startsWith('/') ? location : `/${location}`;
  }
  const pathname = location.pathname
    ? location.pathname.startsWith('/')
      ? location.pathname
      : `/${location.pathname}`
    : '/';
  const rawSearch =
    typeof location.searchStr === 'string'
      ? location.searchStr
      : typeof location.search === 'string'
        ? location.search
        : '';
  const search = rawSearch
    ? rawSearch.startsWith('?')
      ? rawSearch
      : `?${rawSearch}`
    : '';
  const rawHash = typeof location.hash === 'string' ? location.hash : '';
  const hash = rawHash
    ? rawHash.startsWith('#')
      ? rawHash
      : `#${rawHash}`
    : '';
  return `${pathname}${search}${hash}`;
}

/**
 * Strip only a complete pathname prefix. Search, hash, and percent-encoded segments survive.
 * Returns `undefined` when `url` is outside `basename`.
 */
export function stripBasename(
  url: string,
  basename: string,
): string | undefined {
  const base = normalizeBasename(basename);
  if (base === '/') return url;
  if (!url.toLowerCase().startsWith(base.toLowerCase())) return undefined;
  const suffix = url.slice(base.length);
  if (suffix && !['/', '?', '#'].includes(suffix[0])) return undefined;
  return suffix.startsWith('/') ? suffix : `/${suffix}`;
}

/**
 * Prefix a local path (`pathname + search + hash`) with a normalized `basename`.
 */
export function joinBasename(url: string, basename?: string): string {
  const base = normalizeBasename(basename);
  const normalizedUrl = url
    ? url.startsWith('/') || url.startsWith('?') || url.startsWith('#')
      ? url
      : `/${url}`
    : '/';
  if (base === '/') return normalizedUrl;
  if (normalizedUrl === '/') return base;
  if (/^\/[?#]/.test(normalizedUrl)) {
    return `${base}${normalizedUrl.slice(1)}`;
  }
  if (normalizedUrl.startsWith('?') || normalizedUrl.startsWith('#')) {
    return `${base}${normalizedUrl}`;
  }
  return `${base}${normalizedUrl}`;
}

/**
 * Preserve the raw URL pathname segments matching a resolved `pathnameBase`.
 *
 * Routers often decode percent-encoded segments (`%23` -> `#`, `%2F` -> `/`)
 * inside route match metadata. Matching prefix boundaries segment-by-segment
 * against the original raw pathname keeps `basename` aligned with
 * `location.pathname` without swallowing trailing segments when a raw segment
 * contains `%2F`.
 */
export function sliceRawPathnameBase(
  rawRelPathname: string | undefined,
  matchedPathnameBase: string,
): string {
  if (!matchedPathnameBase || matchedPathnameBase === '/') return '/';
  const rawTarget = matchedPathnameBase.startsWith('/')
    ? matchedPathnameBase
    : `/${matchedPathnameBase}`;
  if (rawTarget === '/') return '/';

  if (typeof rawRelPathname === 'string' && rawRelPathname) {
    const rawPathOnly = rawRelPathname.split(/[?#]/, 1)[0] || '/';
    const strippedRaw = rawPathOnly.replace(/^\/+|\/+$/g, '');
    if (strippedRaw) {
      const rawSegs = strippedRaw.split('/');
      const targets = [rawTarget];
      if (rawTarget.length > 1 && rawTarget.endsWith('/')) {
        const trimmedTarget = rawTarget.replace(/\/+$/, '');
        if (trimmedTarget && trimmedTarget !== rawTarget) {
          targets.push(trimmedTarget);
        }
      }

      const findMatch = (target: string): string | undefined => {
        const targetLower = target.toLowerCase();
        const targetDecodedBySeg = `/${target
          .replace(/^\/+/, '')
          .split('/')
          .map(safeDecodeURIComponent)
          .join('/')}`;
        const targetDecodedLower = targetDecodedBySeg.toLowerCase();

        // Pass 1: exact raw or decoded segment-boundary match (including
        // routers that double-encode `%2F` as `%252F` in `pathnameBase`).
        for (let k = 1; k <= rawSegs.length; k += 1) {
          const prefixSegs = rawSegs.slice(0, k);
          const rawPrefix = `/${prefixSegs.join('/')}`;
          if (/[?#\\]/.test(rawPrefix)) continue;
          const decodedPrefix = `/${prefixSegs.map(safeDecodeURIComponent).join('/')}`;
          if (
            rawPrefix === target ||
            decodedPrefix === target ||
            rawPrefix === targetDecodedBySeg
          ) {
            return rawPrefix;
          }
        }
        // Pass 2: percent-case or case-insensitive route match
        for (let k = 1; k <= rawSegs.length; k += 1) {
          const prefixSegs = rawSegs.slice(0, k);
          const rawPrefix = `/${prefixSegs.join('/')}`;
          if (/[?#\\]/.test(rawPrefix)) continue;
          const decodedPrefix = `/${prefixSegs.map(safeDecodeURIComponent).join('/')}`;
          if (
            rawPrefix.toLowerCase() === targetLower ||
            decodedPrefix.toLowerCase() === targetLower ||
            rawPrefix.toLowerCase() === targetDecodedLower ||
            decodedPrefix === targetDecodedBySeg ||
            decodedPrefix.toLowerCase() === targetDecodedLower
          ) {
            return rawPrefix;
          }
        }
        return undefined;
      };

      for (const target of targets) {
        const matched = findMatch(target);
        if (matched !== undefined) return matched;
      }
    }
  }
  const fallback = rawTarget.replace(/\/+$/, '') || '/';
  return fallback
    .replace(/\?/g, '%3F')
    .replace(/#/g, '%23')
    .replace(/\\/g, '%5C');
}

/**
 * Deterministically infer a remote's mount `basename` from the current pathname
 * and a wildcard splat parameter (e.g. React Router `useParams()['*']` for
 * `path="/shop/*"` or TanStack Router `useParams()._splat` for `path="/shop/$"`).
 *
 * Preserves percent-encoded segments (including `%2F`) in the returned mount prefix.
 */
export function inferBasenameFromSplat(
  pathname: string,
  splat?: string,
): string {
  const pathOnly = pathname.split(/[?#]/, 1)[0] || '/';
  const normalizedPath = normalizeBasename(
    pathOnly.startsWith('/') ? pathOnly : `/${pathOnly}`,
  );
  if (splat === undefined || splat === '') return normalizedPath;

  const pathSegs = normalizedPath
    .replace(/^\/+/, '')
    .split('/')
    .filter(Boolean);
  if (!pathSegs.length) return normalizedPath;

  const candidates: string[] = [];
  const pushCandidate = (value: string) => {
    if (value && !candidates.includes(value)) candidates.push(value);
  };
  pushCandidate(splat);
  if (splat.length > 1 && splat.endsWith('/')) {
    pushCandidate(splat.slice(0, -1));
  }
  if (splat.length > 1 && splat.startsWith('/')) {
    pushCandidate(splat.slice(1));
  }
  const trimmed = splat.replace(/^\/+|\/+$/g, '');
  if (trimmed) pushCandidate(trimmed);

  for (const candidate of candidates) {
    const candidateDecodedBySeg = candidate
      .split('/')
      .map(safeDecodeURIComponent)
      .join('/');
    for (let i = pathSegs.length - 1; i >= 0; i -= 1) {
      const tailSegs = pathSegs.slice(i);
      const tailRaw = tailSegs.join('/');
      const tailDecoded = tailSegs.map(safeDecodeURIComponent).join('/');
      if (
        tailRaw === candidate ||
        tailDecoded === candidate ||
        tailDecoded === candidateDecodedBySeg
      ) {
        return i === 0 ? '/' : `/${pathSegs.slice(0, i).join('/')}`;
      }
    }
  }

  return normalizedPath;
}

function readWindowLogicalUrl(hashRouter: boolean): string {
  if (typeof window === 'undefined') return '/';
  if (hashRouter) {
    const value = window.location.hash.slice(1) || '/';
    return value.startsWith('/') || value.startsWith('.') ? value : `/${value}`;
  }
  return `${window.location.pathname}${window.location.search}${window.location.hash}`;
}

/**
 * Resolve the initial logical route location consistently across SSR request
 * URLs, CSR `window.location`, and isolated `memoryRoute` mounts.
 *
 * In `memoryRoute` mode, `routerBasename` resolves to `memoryRoute.basename`
 * (default `'/'`) rather than the consumer URL `basename`, preventing double
 * basename stacking when mounting an isolated memory router inside a host path.
 */
export function resolveInitialBridgeLocation(
  options: ResolveInitialBridgeLocationOptions = {},
): BridgeInitialLocation {
  const basename = normalizeBasename(options.basename);
  const normalizedMemory = normalizeBridgeMemoryRoute(options.memoryRoute);

  if (normalizedMemory) {
    const parsed = new URL(
      normalizedMemory.activePath || '/',
      'http://mf.bridge',
    );
    const fullPath = `${parsed.pathname}${parsed.search}${parsed.hash}`;
    const routerBasename = normalizedMemory.basename;
    return {
      pathname: parsed.pathname,
      search: parsed.search,
      hash: parsed.hash,
      fullPath,
      relativePath: stripBasename(fullPath, routerBasename) ?? fullPath,
      basename,
      routerBasename,
      memoryRoute: normalizedMemory,
    };
  }

  const rawUrl =
    options.url !== undefined
      ? options.url
      : readWindowLogicalUrl(Boolean(options.hashRouter));
  const parsed = new URL(rawUrl || '/', 'http://mf.bridge');
  const fullPath = `${parsed.pathname}${parsed.search}${parsed.hash}`;
  return {
    pathname: parsed.pathname,
    search: parsed.search,
    hash: parsed.hash,
    fullPath,
    relativePath: stripBasename(fullPath, basename) ?? fullPath,
    basename,
    routerBasename: basename,
  };
}
