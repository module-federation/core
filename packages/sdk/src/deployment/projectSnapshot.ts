import { inferAutoPublicPath } from '../generateSnapshotFromManifest';
import type {
  GlobalModuleInfo,
  SlimGlobalModuleInfo,
  SlimModuleInfo,
  SlimStatsAssets,
  SnapshotModuleAssets,
} from '../types';
import { normalizeExpose } from './computeSnapshot';
import type {
  DeploymentClientEagerResult,
  DeploymentClientResult,
  DeploymentDiscoveredRoute,
  DeploymentRouteSkeleton,
  DeploymentSnapshot,
  DiscoveryPhase,
  ProjectGlobalModuleInfoOptions,
  ProjectModuleInfoOptions,
  SnapshotAssetsMode,
} from './types';

const STATIC_RETURN_RE =
  /^(?:function\s*\(\s*\)\s*\{\s*|\(\s*\)\s*=>\s*\{\s*)?return\s+(['"])([^'"\\]*)\1\s*;?\s*\}?$/;
const STATIC_ARROW_RE = /^\(\s*\)\s*=>\s*(['"])([^'"\\]*)\1\s*;?$/;

function isAbsoluteUrl(value: string): boolean {
  return /^https?:\/\//i.test(value) || value.startsWith('//');
}

function normalizeExposeKey(expose: string): string {
  const normalized = normalizeExpose(expose);
  return normalized === '.' ? '.' : normalized.slice(2);
}

/**
 * Safely extract a static string literal from a simple `getPublicPath` body
 * without using `new Function` or executing arbitrary code.
 */
export function extractStaticPublicPath(
  getPublicPath: string,
): string | undefined {
  const trimmed = getPublicPath.trim();
  if (!trimmed) return undefined;
  const returnMatch = STATIC_RETURN_RE.exec(trimmed);
  if (returnMatch) {
    return returnMatch[2];
  }
  const arrowMatch = STATIC_ARROW_RE.exec(trimmed);
  if (arrowMatch) {
    return arrowMatch[2];
  }
  return undefined;
}

function projectAssets(
  assets: SnapshotModuleAssets | undefined,
  assetsMode: SnapshotAssetsMode,
): SlimStatsAssets | undefined {
  if (!assets || assetsMode === 'none') {
    return undefined;
  }
  const jsSync = Array.isArray(assets.js?.sync) ? [...assets.js.sync] : [];
  const cssSync = Array.isArray(assets.css?.sync) ? [...assets.css.sync] : [];
  if (assetsMode === 'all') {
    const jsAsync = Array.isArray(assets.js?.async) ? [...assets.js.async] : [];
    const cssAsync = Array.isArray(assets.css?.async)
      ? [...assets.css.async]
      : [];
    return {
      js: { sync: jsSync, async: jsAsync },
      css: { sync: cssSync, async: cssAsync },
    };
  }
  // Default 'sync' mode: strip async chunks completely, keep sync chunks for parallel preload.
  return {
    js: { sync: jsSync },
    css: { sync: cssSync },
  };
}

/**
 * Project a single `GlobalModuleInfo` entry into a slim runtime-ready snapshot.
 * Strips build/type-only fields (`remoteTypes*`, `consumerList`, empty `shared`,
 * `assets.*.async`, default `"remoteEntryType": "global"`), prefers static
 * `publicPath` over `getPublicPath`, and preserves transitive `remotesInfo` plus
 * Service App / SSR protocol fields (`render`, `servicePath`, `serviceBaseUrl`,
 * `buildVersion`, `ssrRemoteEntry`, `ssrRemoteEntryType`, `ssrPublicPath`).
 */
export function projectModuleInfoEntry(
  entry: SlimGlobalModuleInfo[string],
  options: ProjectModuleInfoOptions = {},
): SlimGlobalModuleInfo[string] {
  if (!entry || typeof entry !== 'object') {
    return entry;
  }

  const assetsMode = options.assetsMode ?? 'sync';
  const includeShared = options.includeShared ?? false;
  const omitDefaultRemoteEntryType = options.omitDefaultRemoteEntryType ?? true;
  const preferStaticPublicPath = options.preferStaticPublicPath ?? true;
  const exposeAllowlist =
    options.exposes && options.exposes.length > 0
      ? new Set(options.exposes.map(normalizeExposeKey))
      : undefined;

  const raw = entry as Record<string, unknown>;
  const projected: Record<string, unknown> = {};

  if (typeof raw.version === 'string' && raw.version.length > 0) {
    projected.version = raw.version;
  }
  if (typeof raw.buildVersion === 'string' && raw.buildVersion.length > 0) {
    projected.buildVersion = raw.buildVersion;
  }
  if (typeof raw.globalName === 'string' && raw.globalName.length > 0) {
    projected.globalName = raw.globalName;
  }
  if (typeof raw.serviceBaseUrl === 'string' && raw.serviceBaseUrl.length > 0) {
    projected.serviceBaseUrl = raw.serviceBaseUrl;
  }
  if (typeof raw.remoteEntry === 'string' && raw.remoteEntry.length > 0) {
    projected.remoteEntry = raw.remoteEntry;
  }
  if (
    typeof raw.remoteEntryType === 'string' &&
    raw.remoteEntryType.length > 0
  ) {
    if (!omitDefaultRemoteEntryType || raw.remoteEntryType !== 'global') {
      projected.remoteEntryType = raw.remoteEntryType;
    }
  }
  if (typeof raw.ssrRemoteEntry === 'string' && raw.ssrRemoteEntry.length > 0) {
    projected.ssrRemoteEntry = raw.ssrRemoteEntry;
    if (
      typeof raw.ssrRemoteEntryType === 'string' &&
      raw.ssrRemoteEntryType.length > 0
    ) {
      projected.ssrRemoteEntryType = raw.ssrRemoteEntryType;
    }
  }
  if (raw.dev && typeof raw.dev === 'object') {
    projected.dev = raw.dev;
  }

  const fallbackAbsoluteBase =
    typeof raw.remoteEntry === 'string' && isAbsoluteUrl(raw.remoteEntry)
      ? raw.remoteEntry
      : typeof raw.version === 'string' && isAbsoluteUrl(raw.version)
        ? raw.version
        : undefined;

  // Prefer static string publicPath over dynamic getPublicPath and normalize
  // 'auto' / '' / omitted publicPath when an absolute remoteEntry or version exists.
  if (typeof raw.publicPath === 'string') {
    if (
      preferStaticPublicPath &&
      (raw.publicPath === 'auto' || raw.publicPath === '')
    ) {
      if (fallbackAbsoluteBase) {
        projected.publicPath = inferAutoPublicPath(fallbackAbsoluteBase);
      } else if (raw.publicPath === '') {
        projected.publicPath = '';
      }
      // If raw.publicPath === 'auto' and no absolute base exists, omit publicPath
      // so runtime never concatenates literal 'auto' + chunk path.
    } else {
      projected.publicPath = raw.publicPath;
    }
    if (typeof raw.ssrPublicPath === 'string') {
      projected.ssrPublicPath = raw.ssrPublicPath;
    }
  } else if (typeof raw.getPublicPath === 'string' && raw.getPublicPath) {
    const staticPath = preferStaticPublicPath
      ? extractStaticPublicPath(raw.getPublicPath)
      : undefined;
    if (staticPath !== undefined) {
      if (staticPath === 'auto' || staticPath === '') {
        if (fallbackAbsoluteBase) {
          projected.publicPath = inferAutoPublicPath(fallbackAbsoluteBase);
        } else if (staticPath === '') {
          projected.publicPath = '';
        }
      } else {
        projected.publicPath = staticPath;
      }
    } else {
      projected.getPublicPath = raw.getPublicPath;
    }
  } else if (preferStaticPublicPath && fallbackAbsoluteBase) {
    projected.publicPath = inferAutoPublicPath(fallbackAbsoluteBase);
  }

  // Preserve non-empty remotesInfo (critical for transitive / second-layer deps).
  if (
    raw.remotesInfo &&
    typeof raw.remotesInfo === 'object' &&
    !Array.isArray(raw.remotesInfo)
  ) {
    const entries = Object.entries(
      raw.remotesInfo as Record<string, { matchedVersion: string }>,
    );
    if (entries.length > 0) {
      projected.remotesInfo = Object.fromEntries(entries);
    }
  }

  // Strip empty shared arrays always; keep non-empty shared only when includeShared is true.
  if (includeShared && Array.isArray(raw.shared) && raw.shared.length > 0) {
    projected.shared = raw.shared.map((item) => {
      if (!item || typeof item !== 'object') return item;
      const sharedItem = item as Record<string, unknown>;
      const nextShared: Record<string, unknown> = { ...sharedItem };
      const projectedSharedAssets = projectAssets(
        sharedItem.assets as SnapshotModuleAssets | undefined,
        assetsMode,
      );
      if (projectedSharedAssets) {
        nextShared.assets = projectedSharedAssets;
      } else {
        delete nextShared.assets;
      }
      return nextShared;
    });
  }

  // Project modules while preserving Service App protocol metadata (render, servicePath).
  if (Array.isArray(raw.modules)) {
    const projectedModules = [];
    for (const mod of raw.modules) {
      if (!mod || typeof mod !== 'object') continue;
      const modRecord = mod as Record<string, unknown>;
      if (exposeAllowlist) {
        const nameKey =
          typeof modRecord.moduleName === 'string'
            ? normalizeExposeKey(modRecord.moduleName)
            : '';
        const pathKey =
          typeof modRecord.modulePath === 'string'
            ? normalizeExposeKey(modRecord.modulePath)
            : '';
        if (!exposeAllowlist.has(nameKey) && !exposeAllowlist.has(pathKey)) {
          continue;
        }
      }
      const nextMod: Record<string, unknown> = {
        moduleName: modRecord.moduleName,
      };
      if (typeof modRecord.modulePath === 'string') {
        nextMod.modulePath = modRecord.modulePath;
      }
      if (modRecord.render !== undefined) {
        nextMod.render = modRecord.render;
      }
      if (Object.prototype.hasOwnProperty.call(modRecord, 'servicePath')) {
        nextMod.servicePath = modRecord.servicePath;
      }
      const projectedModAssets = projectAssets(
        modRecord.assets as SnapshotModuleAssets | undefined,
        assetsMode,
      );
      if (projectedModAssets) {
        nextMod.assets = projectedModAssets;
      }
      projectedModules.push(nextMod);
    }
    projected.modules = projectedModules;
  }

  return projected as SlimModuleInfo;
}

export function findModuleInfoKey(
  moduleInfo: SlimGlobalModuleInfo | undefined,
  moduleName: string,
  version?: string,
): string | undefined {
  if (!moduleInfo || typeof moduleInfo !== 'object') {
    return undefined;
  }
  if (version) {
    const exact = `${moduleName}:${version}`;
    if (moduleInfo[exact]) return exact;
    for (const key of Object.keys(moduleInfo)) {
      if (key.endsWith(`:${moduleName}:${version}`)) return key;
    }
  }
  const direct = moduleInfo[moduleName];
  if (direct && typeof direct === 'object') {
    if (
      version &&
      'version' in direct &&
      direct.version &&
      direct.version !== version
    ) {
      return undefined;
    }
    return moduleName;
  }
  return undefined;
}

function selectScopedModuleKeys(
  moduleInfo: GlobalModuleInfo | SlimGlobalModuleInfo,
  options: {
    keys?: readonly string[];
    includeTransitiveRemotes?: boolean;
    consumerKey?: string;
  },
): Set<string> {
  const includeTransitive = options.includeTransitiveRemotes ?? true;
  const selectedKeys = new Set<string>();

  if (options.keys && options.keys.length > 0) {
    const queue = [...options.keys];
    while (queue.length > 0) {
      const key = queue.shift()!;
      if (selectedKeys.has(key)) continue;
      const entry = moduleInfo[key];
      if (!entry) continue;
      selectedKeys.add(key);

      if (
        includeTransitive &&
        key !== options.consumerKey &&
        'remotesInfo' in entry &&
        entry.remotesInfo &&
        typeof entry.remotesInfo === 'object'
      ) {
        for (const [depName, depMeta] of Object.entries(entry.remotesInfo)) {
          const depKey = findModuleInfoKey(
            moduleInfo,
            depName,
            depMeta?.matchedVersion,
          );
          if (depKey && !selectedKeys.has(depKey)) {
            queue.push(depKey);
          }
        }
      }
    }
  } else {
    for (const key of Object.keys(moduleInfo)) {
      if (moduleInfo[key] !== undefined) {
        selectedKeys.add(key);
      }
    }
  }

  return selectedKeys;
}

function scopeConsumerEntryRemotes(
  moduleInfo: GlobalModuleInfo | SlimGlobalModuleInfo,
  entry: NonNullable<SlimGlobalModuleInfo[string]>,
  selectedKeys: Set<string>,
): Record<string, { matchedVersion: string }> | undefined {
  if (!('remotesInfo' in entry) || !entry.remotesInfo) {
    return undefined;
  }
  const scopedRemotesInfo: Record<string, { matchedVersion: string }> = {};
  for (const [depName, depMeta] of Object.entries(entry.remotesInfo)) {
    const depKey = findModuleInfoKey(
      moduleInfo,
      depName,
      depMeta?.matchedVersion,
    );
    if (depKey && selectedKeys.has(depKey)) {
      scopedRemotesInfo[depName] = depMeta;
    }
  }
  return scopedRemotesInfo;
}

/**
 * Slice a `GlobalModuleInfo` map down to the specified keys and their
 * transitive `remotesInfo` closure WITHOUT stripping any fields from retained entries.
 */
export function sliceGlobalModuleInfo<
  T extends GlobalModuleInfo | SlimGlobalModuleInfo,
>(
  moduleInfo: T | undefined,
  options: {
    keys?: readonly string[];
    includeTransitiveRemotes?: boolean;
    consumerKey?: string;
  } = {},
): T {
  if (!moduleInfo || typeof moduleInfo !== 'object') {
    return {} as T;
  }
  if (!options.keys || options.keys.length === 0) {
    return { ...moduleInfo };
  }

  const selectedKeys = selectScopedModuleKeys(moduleInfo, options);
  const result: SlimGlobalModuleInfo = {};

  for (const key of selectedKeys) {
    const entry = moduleInfo[key];
    if (!entry) continue;
    if (options.consumerKey === key) {
      const scopedRemotesInfo = scopeConsumerEntryRemotes(
        moduleInfo,
        entry,
        selectedKeys,
      );
      result[key] = scopedRemotesInfo
        ? ({ ...entry, remotesInfo: scopedRemotesInfo } as typeof entry)
        : entry;
      continue;
    }
    result[key] = entry;
  }

  return result as T;
}

/**
 * Project a `GlobalModuleInfo` map, optionally scoping it to a subset of keys
 * plus their transitive `remotesInfo` dependency closure.
 */
export function projectGlobalModuleInfo(
  moduleInfo: GlobalModuleInfo | SlimGlobalModuleInfo | undefined,
  options: ProjectGlobalModuleInfoOptions = {},
): SlimGlobalModuleInfo {
  if (!moduleInfo || typeof moduleInfo !== 'object') {
    return {};
  }

  const directKeys = new Set(options.keys ?? []);
  const selectedKeys = selectScopedModuleKeys(moduleInfo, options);
  const result: SlimGlobalModuleInfo = {};

  for (const key of selectedKeys) {
    const entry = moduleInfo[key];
    if (!entry) continue;
    const isConsumerRoot = options.consumerKey === key;
    if (
      isConsumerRoot &&
      options.keys &&
      options.keys.length > 0 &&
      'remotesInfo' in entry &&
      entry.remotesInfo
    ) {
      const scopedRemotesInfo = scopeConsumerEntryRemotes(
        moduleInfo,
        entry,
        selectedKeys,
      );
      const projectedConsumer = projectModuleInfoEntry(
        {
          ...entry,
          remotesInfo: scopedRemotesInfo ?? {},
        },
        { ...options, exposes: undefined },
      );
      if (
        projectedConsumer &&
        Object.keys(projectedConsumer as Record<string, unknown>).length > 0
      ) {
        result[key] = projectedConsumer;
      }
      continue;
    }

    const isDirectTarget = directKeys.size === 0 || directKeys.has(key);
    const projected = projectModuleInfoEntry(
      entry,
      isConsumerRoot || !isDirectTarget
        ? { ...options, exposes: undefined }
        : options,
    );
    if (projected) {
      result[key] = projected;
    }
  }

  return result;
}

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

function normalizePathSegments(path: string): string[] {
  const cleaned = path.split(/[?#]/, 1)[0].trim();
  if (!cleaned || cleaned === '/') return [];
  return cleaned
    .replace(/^\/+|\/+$/g, '')
    .split('/')
    .filter(Boolean)
    .map(decodeSegment);
}

function normalizePatternSegments(pattern: string): string[] {
  const cleaned = pattern.trim();
  if (!cleaned || cleaned === '/') return [];
  return cleaned
    .replace(/^\/+|\/+$/g, '')
    .split('/')
    .filter(Boolean)
    .map(decodeSegment);
}

function stripBasename(
  pathname: string,
  basename: string,
): string[] | undefined {
  const pathSegs = normalizePathSegments(pathname);
  const baseSegs = normalizePathSegments(basename);
  if (baseSegs.length === 0) return pathSegs;
  if (pathSegs.length < baseSegs.length) return undefined;
  for (let i = 0; i < baseSegs.length; i += 1) {
    if (pathSegs[i].toLowerCase() !== baseSegs[i].toLowerCase()) {
      return undefined;
    }
  }
  return pathSegs.slice(baseSegs.length);
}

function scoreRouteMatch(
  pattern: string,
  relSegments: string[],
): number | undefined {
  const patSegs = normalizePatternSegments(pattern);
  if (patSegs.length === 0) {
    return relSegments.length === 0 ? 2 : undefined;
  }
  const hasSplat = patSegs[patSegs.length - 1] === '*';
  const coreSegs = hasSplat ? patSegs.slice(0, -1) : patSegs;

  const matchFrom = (
    pIndex: number,
    rIndex: number,
    score: number,
  ): number | undefined => {
    if (pIndex === coreSegs.length) {
      if (hasSplat) {
        return score + 1;
      }
      return rIndex === relSegments.length ? score + 2 : undefined;
    }

    const rawSeg = coreSegs[pIndex];
    const isOptional = rawSeg.endsWith('?') && rawSeg.length > 1;
    const seg = isOptional ? rawSeg.slice(0, -1) : rawSeg;
    const isParam = seg.startsWith(':');

    let best: number | undefined;
    if (rIndex < relSegments.length) {
      if (isParam) {
        best = matchFrom(pIndex + 1, rIndex + 1, score + 3);
      } else if (seg.toLowerCase() === relSegments[rIndex].toLowerCase()) {
        best = matchFrom(pIndex + 1, rIndex + 1, score + 10);
      }
    }

    if (isOptional) {
      const skipped = matchFrom(pIndex + 1, rIndex, score);
      if (skipped !== undefined && (best === undefined || skipped > best)) {
        best = skipped;
      }
    }

    return best;
  };

  return matchFrom(0, 0, 0);
}

/**
 * Match a pathname against deployment routes using case-insensitive segment,
 * `:param`, optional `seg?` / `:param?`, and `*` splat precedence aligned with
 * React Router defaults.
 */
export function matchDeploymentRoute<T extends { route: string }>(
  routes: readonly T[],
  pathname: string,
  basename = '/',
): T | undefined {
  const relSegments = stripBasename(pathname, basename);
  if (!relSegments) return undefined;
  let bestRoute: T | undefined;
  let bestScore = -1;
  for (const route of routes) {
    const score = scoreRouteMatch(route.route, relSegments);
    if (score !== undefined && score > bestScore) {
      bestScore = score;
      bestRoute = route;
    }
  }
  return bestRoute;
}

/**
 * Project a discovered route down to a pure navigation skeleton containing
 * only route matching and optional display metadata.
 */
export function toRouteSkeleton(
  route: DeploymentDiscoveredRoute,
): DeploymentRouteSkeleton {
  return {
    route: route.route,
    ...(route.title !== undefined ? { title: route.title } : {}),
    ...(route.meta !== undefined ? { meta: { ...route.meta } } : {}),
    ...(route.props !== undefined ? { props: { ...route.props } } : {}),
  };
}

export interface ProjectDeploymentSnapshotOptions extends ProjectModuleInfoOptions {
  phase?: DiscoveryPhase;
  pathname?: string;
  basename?: string;
  /** Disable moduleInfo projection while still applying phase route/module slicing. */
  projectModuleInfo?: boolean;
}

/**
 * Slice and project a `DeploymentSnapshot` for a given progressive discovery phase:
 * - `'initial'`: full route list (matched route full + unmatched siblings as skeletons)
 *   + slim `moduleInfo` scoped ONLY to the matched route and its transitive deps.
 * - `'completion'`: all routes fully addressed + all `moduleInfo` slim projected.
 * - `'route'`: only the matched route (if any) + its scoped slim `moduleInfo`.
 * - `'eager'`: all routes fully addressed + all `moduleInfo` (optionally projected).
 */
export function projectDeploymentSnapshot(
  snapshot: DeploymentSnapshot,
  options?: ProjectDeploymentSnapshotOptions & {
    phase?: 'eager' | 'completion';
  },
): DeploymentClientEagerResult;
export function projectDeploymentSnapshot(
  snapshot: DeploymentSnapshot,
  options?: ProjectDeploymentSnapshotOptions,
): DeploymentClientResult;
export function projectDeploymentSnapshot(
  snapshot: DeploymentSnapshot,
  options: ProjectDeploymentSnapshotOptions = {},
): DeploymentClientResult {
  const phase = options.phase ?? 'eager';
  const pathname = options.pathname ?? '/';
  const basename = options.basename ?? '/';
  const shouldProject = options.projectModuleInfo ?? phase !== 'eager';

  const applyModuleProjection = (
    keys?: readonly string[],
    exposes?: readonly string[],
  ): SlimGlobalModuleInfo => {
    if (!shouldProject) {
      return keys
        ? sliceGlobalModuleInfo(snapshot.moduleInfo, {
            keys,
            consumerKey: snapshot.consumer,
          })
        : snapshot.moduleInfo;
    }
    return projectGlobalModuleInfo(snapshot.moduleInfo, {
      ...options,
      keys,
      exposes: exposes ?? options.exposes,
      consumerKey: snapshot.consumer,
    });
  };

  if (phase === 'eager' || phase === 'completion') {
    return {
      routes: snapshot.routes.map((route) => ({ ...route })),
      moduleInfo: applyModuleProjection(),
      ...(snapshot.sid !== undefined ? { sid: snapshot.sid } : {}),
      phase,
      hasCompletion: false,
    };
  }

  const matched = matchDeploymentRoute(snapshot.routes, pathname, basename);
  const matchedModuleKey = matched
    ? findModuleInfoKey(
        snapshot.moduleInfo,
        matched.moduleName,
        matched.versionOrUrl,
      )
    : undefined;
  const scopedKeys: string[] = [];
  if (matchedModuleKey) {
    scopedKeys.push(matchedModuleKey);
    if (snapshot.moduleInfo[snapshot.consumer]) {
      scopedKeys.push(snapshot.consumer);
    }
  }

  const scopedModuleInfo =
    scopedKeys.length > 0 ? applyModuleProjection(scopedKeys) : {};

  if (phase === 'route') {
    return {
      routes: matched ? [{ ...matched }] : [],
      moduleInfo: scopedModuleInfo,
      ...(snapshot.sid !== undefined ? { sid: snapshot.sid } : {}),
      phase,
      hasCompletion: false,
    };
  }

  // phase === 'initial'
  let hasUnmatchedSiblings = false;
  const routes: DeploymentDiscoveredRoute[] = snapshot.routes.map((route) => {
    if (matched && route === matched) {
      return { ...route };
    }
    hasUnmatchedSiblings = true;
    return toRouteSkeleton(route);
  });

  return {
    routes,
    moduleInfo: scopedModuleInfo,
    ...(snapshot.sid !== undefined ? { sid: snapshot.sid } : {}),
    phase,
    hasCompletion: hasUnmatchedSiblings,
  };
}
