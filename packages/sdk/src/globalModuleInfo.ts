import { MANIFEST_EXT, MFModuleType, SEPARATOR } from './constant';
import { inferAutoPublicPath } from './generateSnapshotFromManifest';
import { GlobalModuleInfo, SlimGlobalModuleInfo } from './types';

const DEFAULT_TYPE_PREFIXES: readonly string[] = [
  MFModuleType.APP,
  MFModuleType.NPM,
];

const URL_LIKE_PATTERN = /^(?:https?:)?\/\//i;
const STRICT_VERSION_TOKEN_PATTERN =
  /^(?:[*xX]$|[=^~<>]=?\s*\d|\d+(?:\.\d+)*(?:[-+][0-9a-zA-Z.-]+)?$|v\d+(?:\.\d+)*(?:[-+][0-9a-zA-Z.-]+)?$)/;

const PRODUCER_ARTIFACT_KEYS: readonly string[] = [
  'remoteEntry',
  'ssrRemoteEntry',
  'publicPath',
  'getPublicPath',
  'serviceBaseUrl',
  'servicePath',
  'globalName',
  'buildVersion',
];

const MODULE_INFO_ENTRY_KEYS: readonly string[] = [
  'remoteEntry',
  'ssrRemoteEntry',
  'remotesInfo',
  'modules',
  'shared',
  'publicPath',
  'getPublicPath',
  'globalName',
  'consumerList',
  'buildVersion',
];

export type GlobalModuleInfoLike =
  | GlobalModuleInfo
  | SlimGlobalModuleInfo
  | Record<string, unknown>;

export interface ParsedModuleInfoKey {
  rawKey: string;
  typePrefix?: string;
  name: string;
  version?: string;
  hasVersion: boolean;
}

export interface ParseModuleInfoKeyOptions {
  /**
   * Leading type prefixes recognized before `<name>[:<version>]`.
   * Defaults to `['app', 'npm']`.
   */
  typePrefixes?: readonly string[];
}

export interface FederationModuleCacheEntryLike {
  remoteInfo?: {
    name?: string;
    version?: string;
    entry?: string;
    buildVersion?: string;
  };
}

export interface FederationInstanceLike {
  name: string;
  options?: {
    name?: string;
    id?: string;
    version?: string;
    remotes?: ReadonlyArray<{
      name?: string;
      alias?: string;
      version?: string;
      entry?: string;
    }>;
  };
  moduleCache?: Map<string, FederationModuleCacheEntryLike>;
}

export interface FederationGlobalLike<
  T extends GlobalModuleInfoLike = GlobalModuleInfoLike,
> {
  moduleInfo?: T;
  __INSTANCES__?: readonly FederationInstanceLike[];
}

export interface LoadedGlobalModuleInfoOptions<
  T extends GlobalModuleInfoLike = GlobalModuleInfoLike,
> {
  /**
   * Optional federation global object to read `moduleInfo` and `__INSTANCES__` from.
   * Defaults to `globalThis.__FEDERATION__ ?? globalThis.__VMOK__`.
   */
  federationGlobal?: FederationGlobalLike<T>;
  /**
   * Optional instance name filter. When omitted, inspects all instances in `__INSTANCES__`.
   */
  instanceNames?: readonly string[];
  /**
   * Optional remote name/alias filter for request-scoped extraction when a long-lived
   * runtime instance caches remotes across multiple requests.
   */
  remoteNames?: readonly string[];
  /**
   * Whether to recursively include transitive dependencies referenced by loaded remotes'
   * `remotesInfo`. Defaults to `true`.
   */
  includeTransitive?: boolean;
  /**
   * Whether to prune top-level consumer entries' `remotesInfo` down to only entries
   * referenced by the extracted loaded set. Defaults to `true`.
   */
  pruneConsumerRemotesInfo?: boolean;
  /**
   * Leading type prefixes recognized before `<name>[:<version>]`.
   * Defaults to `['app', 'npm']`.
   */
  typePrefixes?: readonly string[];
}

export type GlobalModuleInfoMergePriority = 'incoming' | 'base';

export interface MergeGlobalModuleInfoOptions {
  /**
   * Which source wins on conflicting keys.
   * - `'incoming'` (default): `incoming` overrides `base` on conflicts.
   * - `'base'`: `base` wins on conflicts while `incoming` only adds incremental keys.
   */
  priority?: GlobalModuleInfoMergePriority;
  /**
   * Leading type prefixes recognized before `<name>[:<version>]`.
   * Defaults to `['app', 'npm']`.
   */
  typePrefixes?: readonly string[];
  /**
   * Optional list of snapshot keys that should be treated as consumer hosts on conflict:
   * their non-`remotesInfo` fields are preserved from `base` and only `remotesInfo` is merged
   * by priority. When specified, unversioned keys outside this list are treated as single-slot
   * providers and atomically replaced by priority.
   */
  consumerKeys?: Iterable<string>;
  /**
   * Optional merger for non-module custom top-level entries (e.g. custom metadata keys)
   * present in both `base` and `incoming`. Defaults to taking the higher-priority value.
   */
  mergeCustomEntry?: (
    key: string,
    lowValue: unknown,
    highValue: unknown,
  ) => unknown;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasProducerArtifactFields(entry: Record<string, unknown>): boolean {
  for (const field of PRODUCER_ARTIFACT_KEYS) {
    const val = entry[field];
    if (val !== undefined && val !== '') {
      return true;
    }
  }
  if (Array.isArray(entry['modules']) && entry['modules'].length > 0) {
    return true;
  }
  if (Array.isArray(entry['shared']) && entry['shared'].length > 0) {
    return true;
  }
  return false;
}

function isRemotesPointerOnlyEntry(
  entry: unknown,
): entry is Record<string, unknown> {
  return (
    isPlainRecord(entry) &&
    isPlainRecord(entry['remotesInfo']) &&
    !hasProducerArtifactFields(entry)
  );
}

function isModuleInfoEntry(value: unknown): value is Record<string, unknown> {
  if (!isPlainRecord(value)) {
    return false;
  }
  for (const field of MODULE_INFO_ENTRY_KEYS) {
    if (field in value) {
      return true;
    }
  }
  return false;
}

function getDefaultFederationGlobal(): FederationGlobalLike | undefined {
  const g = globalThis as Record<string, unknown>;
  const fed = g['__FEDERATION__'] ?? g['__VMOK__'];
  return isPlainRecord(fed) ? (fed as FederationGlobalLike) : undefined;
}

function isLikelyVersionToken(value: string): boolean {
  if (!value) {
    return false;
  }
  if (URL_LIKE_PATTERN.test(value)) {
    return true;
  }
  return !value.includes(SEPARATOR) && STRICT_VERSION_TOKEN_PATTERN.test(value);
}

export function parseModuleInfoKey(
  key: string,
  options?: ParseModuleInfoKeyOptions,
): ParsedModuleInfoKey {
  const typePrefixes = options?.typePrefixes ?? DEFAULT_TYPE_PREFIXES;
  const firstColon = key.indexOf(SEPARATOR);

  if (firstColon === -1) {
    return {
      rawKey: key,
      name: key,
      hasVersion: false,
    };
  }

  let typePrefix: string | undefined;
  let remainder = key;

  const candidatePrefix = key.slice(0, firstColon);
  const afterCandidatePrefix = key.slice(firstColon + 1);
  if (
    typePrefixes.includes(candidatePrefix) &&
    afterCandidatePrefix.length > 0 &&
    !isLikelyVersionToken(afterCandidatePrefix)
  ) {
    typePrefix = candidatePrefix;
    remainder = afterCandidatePrefix;
  }

  const versionColon = remainder.indexOf(SEPARATOR);
  if (versionColon === -1) {
    return {
      rawKey: key,
      ...(typePrefix !== undefined ? { typePrefix } : {}),
      name: remainder,
      hasVersion: false,
    };
  }

  const name = remainder.slice(0, versionColon);
  const version = remainder.slice(versionColon + 1);
  const hasVersion = version.length > 0;

  return {
    rawKey: key,
    ...(typePrefix !== undefined ? { typePrefix } : {}),
    name,
    ...(hasVersion ? { version } : {}),
    hasVersion,
  };
}

export function isVersionedModuleKey(
  key: string,
  options?: ParseModuleInfoKeyOptions,
): boolean {
  return parseModuleInfoKey(key, options).hasVersion;
}

interface ParsedEntryIndex {
  keys: string[];
  parsedByKey: Map<string, ParsedModuleInfoKey>;
}

function buildEntryIndex(
  moduleInfo: Record<string, unknown>,
  typePrefixes?: readonly string[],
): ParsedEntryIndex {
  const keys: string[] = [];
  const parsedByKey = new Map<string, ParsedModuleInfoKey>();
  for (const key of Object.keys(moduleInfo)) {
    const value = moduleInfo[key];
    if (!isModuleInfoEntry(value)) {
      continue;
    }
    keys.push(key);
    parsedByKey.set(key, parseModuleInfoKey(key, { typePrefixes }));
  }
  return { keys, parsedByKey };
}

function normalizeModuleName(
  rawName: string,
  typePrefixes?: readonly string[],
): string {
  const parsed = parseModuleInfoKey(rawName, { typePrefixes });
  return parsed.name;
}

function resolveSnapshotKey(
  moduleInfo: Record<string, unknown>,
  index: ParsedEntryIndex,
  moduleName: string,
  version?: string,
  typePrefixes?: readonly string[],
): string | undefined {
  const normalizedName = normalizeModuleName(moduleName, typePrefixes);

  if (version) {
    const directWithRawName = `${moduleName}${SEPARATOR}${version}`;
    if (isModuleInfoEntry(moduleInfo[directWithRawName])) {
      return directWithRawName;
    }

    const directWithNormalizedName = `${normalizedName}${SEPARATOR}${version}`;
    if (isModuleInfoEntry(moduleInfo[directWithNormalizedName])) {
      return directWithNormalizedName;
    }

    for (const key of index.keys) {
      const parsed = index.parsedByKey.get(key)!;
      if (parsed.name === normalizedName && parsed.version === version) {
        return key;
      }
    }
  }

  if (isModuleInfoEntry(moduleInfo[moduleName])) {
    const entry = moduleInfo[moduleName];
    if (
      !version ||
      !isPlainRecord(entry) ||
      !entry['version'] ||
      entry['version'] === version
    ) {
      return moduleName;
    }
  }

  for (const key of index.keys) {
    const parsed = index.parsedByKey.get(key)!;
    if (parsed.name === normalizedName && !parsed.hasVersion) {
      const entry = moduleInfo[key];
      if (
        !version ||
        !isPlainRecord(entry) ||
        !entry['version'] ||
        entry['version'] === version
      ) {
        return key;
      }
    }
  }

  return undefined;
}

function isManifestUrl(value: string): boolean {
  if (!URL_LIKE_PATTERN.test(value)) {
    return false;
  }
  const clean = value.replace(/[#?].*$/, '');
  return clean.endsWith(MANIFEST_EXT);
}

function normalizeAbsoluteUrl(url: string): string | undefined {
  if (!/^https?:\/\//i.test(url)) {
    return undefined;
  }
  try {
    return new URL(url).href;
  } catch {
    return undefined;
  }
}

function urlsMatch(a: string, b: string): boolean {
  if (a === b) {
    return true;
  }
  // runtime-core's assignRemoteInfo prepends `https:` to protocol-relative URLs in Node.
  if (a.startsWith('//') && (b === `https:${a}` || b === `http:${a}`)) {
    return true;
  }
  if (b.startsWith('//') && (a === `https:${b}` || a === `http:${b}`)) {
    return true;
  }
  // Normalize dot segments (e.g. `https://cdn.example/./entry.js` produced by
  // `getResourceUrl` vs `https://cdn.example/entry.js`).
  const candidatesA = a.startsWith('//')
    ? [normalizeAbsoluteUrl(`https:${a}`), normalizeAbsoluteUrl(`http:${a}`)]
    : [normalizeAbsoluteUrl(a)];
  const candidatesB = b.startsWith('//')
    ? [normalizeAbsoluteUrl(`https:${b}`), normalizeAbsoluteUrl(`http:${b}`)]
    : [normalizeAbsoluteUrl(b)];
  for (const normA of candidatesA) {
    if (!normA) {
      continue;
    }
    for (const normB of candidatesB) {
      if (normB && normA === normB) {
        return true;
      }
    }
  }
  return false;
}

function joinPublicPathUrl(base: string, relativePath: string): string {
  const cleanRel = relativePath.replace(/^\.\//, '').replace(/^\/+/, '');
  if (base.endsWith('/')) {
    return `${base}${cleanRel}`;
  }
  return `${base}/${cleanRel}`;
}

function resolveExecutableEntryUrls(
  entry: Record<string, unknown>,
  parsedKey?: ParsedModuleInfoKey,
): string[] {
  if (typeof entry['getPublicPath'] === 'string' && entry['getPublicPath']) {
    return [];
  }
  const urls: string[] = [];
  const add = (url: string | undefined) => {
    if (url && !urls.includes(url)) {
      urls.push(url);
    }
  };
  const addJoined = (base: string | undefined, relPath: string) => {
    if (!base) {
      return;
    }
    // Preserve literal `${base}${relPath}` concatenation produced by `getResourceUrl`
    // alongside the normalized join for callers that pre-normalize relative paths.
    add(`${base}${relPath}`);
    add(joinPublicPathUrl(base, relPath));
  };

  const versionBase =
    typeof entry['version'] === 'string' &&
    URL_LIKE_PATTERN.test(entry['version'])
      ? inferAutoPublicPath(entry['version'])
      : parsedKey?.hasVersion &&
          parsedKey.version &&
          URL_LIKE_PATTERN.test(parsedKey.version)
        ? inferAutoPublicPath(parsedKey.version)
        : undefined;

  const publicPath =
    typeof entry['publicPath'] === 'string' ? entry['publicPath'] : undefined;
  const ssrPublicPath =
    typeof entry['ssrPublicPath'] === 'string'
      ? entry['ssrPublicPath']
      : undefined;

  const addRelative = (relPath: string, preferSsrPublicPath: boolean): void => {
    if (URL_LIKE_PATTERN.test(relPath)) {
      add(relPath);
      return;
    }
    if (
      preferSsrPublicPath &&
      ssrPublicPath &&
      ssrPublicPath !== 'auto' &&
      URL_LIKE_PATTERN.test(ssrPublicPath)
    ) {
      addJoined(ssrPublicPath, relPath);
      return;
    }
    if (
      publicPath === undefined ||
      publicPath === 'auto' ||
      publicPath === ''
    ) {
      addJoined(versionBase, relPath);
      return;
    }
    if (URL_LIKE_PATTERN.test(publicPath)) {
      addJoined(publicPath, relPath);
    }
  };

  const remoteEntry =
    typeof entry['remoteEntry'] === 'string' && entry['remoteEntry']
      ? entry['remoteEntry']
      : undefined;
  const ssrRemoteEntry =
    typeof entry['ssrRemoteEntry'] === 'string' && entry['ssrRemoteEntry']
      ? entry['ssrRemoteEntry']
      : undefined;

  if (remoteEntry && !isManifestUrl(remoteEntry)) {
    addRelative(remoteEntry, false);
    if (!ssrRemoteEntry) {
      // In Node SSR without a dedicated ssrRemoteEntry, runtime-core reuses remoteEntry
      // resolved against ssrPublicPath (via SDK's getResourceUrl).
      addRelative(remoteEntry, true);
    }
  }

  if (ssrRemoteEntry && !isManifestUrl(ssrRemoteEntry)) {
    addRelative(ssrRemoteEntry, true);
  }

  return urls;
}

function resolveKeyByBuildVersion(
  moduleInfo: Record<string, unknown>,
  index: ParsedEntryIndex,
  moduleName: string,
  buildVersion: string,
  typePrefixes?: readonly string[],
  cacheEntry?: FederationModuleCacheEntryLike,
): string | undefined {
  const normalizedName = normalizeModuleName(moduleName, typePrefixes);
  for (const key of index.keys) {
    const parsed = index.parsedByKey.get(key)!;
    if (parsed.name !== normalizedName) {
      continue;
    }
    const entry = moduleInfo[key];
    if (
      isPlainRecord(entry) &&
      entry['buildVersion'] === buildVersion &&
      isCompatibleWithCacheEntry(entry, cacheEntry, parsed)
    ) {
      return key;
    }
  }
  return undefined;
}

function resolveInstanceKey(
  moduleInfo: Record<string, unknown>,
  index: ParsedEntryIndex,
  instance: FederationInstanceLike,
  typePrefixes?: readonly string[],
): string | undefined {
  const name = instance.options?.name || instance.name;
  if (!name) {
    return undefined;
  }

  if (instance.options?.version) {
    const byVersion = resolveSnapshotKey(
      moduleInfo,
      index,
      name,
      instance.options.version,
      typePrefixes,
    );
    if (byVersion) {
      return byVersion;
    }
  }

  if (instance.options?.id) {
    const idPrefix = `${name}${SEPARATOR}`;
    if (instance.options.id.startsWith(idPrefix)) {
      const buildOrVersion = instance.options.id.slice(idPrefix.length);
      if (buildOrVersion) {
        const byIdAsVersion = resolveSnapshotKey(
          moduleInfo,
          index,
          name,
          buildOrVersion,
          typePrefixes,
        );
        if (byIdAsVersion) {
          return byIdAsVersion;
        }
        const byBuildVersion = resolveKeyByBuildVersion(
          moduleInfo,
          index,
          name,
          buildOrVersion,
          typePrefixes,
        );
        if (byBuildVersion) {
          return byBuildVersion;
        }
      }
    }
  }

  return resolveSnapshotKey(moduleInfo, index, name, undefined, typePrefixes);
}

function findMatchedVersionInRemotesInfo(
  entry: unknown,
  remoteName: string,
  typePrefixes?: readonly string[],
): string | undefined {
  if (!isPlainRecord(entry) || !isPlainRecord(entry['remotesInfo'])) {
    return undefined;
  }
  const remotesInfo = entry['remotesInfo'];
  const normalizedTarget = normalizeModuleName(remoteName, typePrefixes);

  const direct = remotesInfo[remoteName];
  if (isPlainRecord(direct) && typeof direct['matchedVersion'] === 'string') {
    return direct['matchedVersion'];
  }

  for (const [depKey, depMeta] of Object.entries(remotesInfo)) {
    if (!isPlainRecord(depMeta)) {
      continue;
    }
    const depNormalized = normalizeModuleName(depKey, typePrefixes);
    const metaName =
      typeof depMeta['name'] === 'string'
        ? normalizeModuleName(depMeta['name'], typePrefixes)
        : undefined;
    if (depNormalized === normalizedTarget || metaName === normalizedTarget) {
      if (typeof depMeta['matchedVersion'] === 'string') {
        return depMeta['matchedVersion'];
      }
    }
  }

  return undefined;
}

function isCompatibleWithCacheEntry(
  entry: unknown,
  cacheEntry: FederationModuleCacheEntryLike | undefined,
  parsedKey?: ParsedModuleInfoKey,
): boolean {
  if (!isPlainRecord(entry) || !cacheEntry?.remoteInfo) {
    return true;
  }
  const {
    version,
    buildVersion,
    entry: cachedEntryUrl,
  } = cacheEntry.remoteInfo;
  if (
    buildVersion &&
    typeof entry['buildVersion'] === 'string' &&
    entry['buildVersion'] &&
    entry['buildVersion'] !== buildVersion
  ) {
    return false;
  }
  if (version) {
    const entryVersion =
      typeof entry['version'] === 'string' && entry['version']
        ? entry['version']
        : undefined;
    const entryRealVersion =
      typeof entry['realVersion'] === 'string' && entry['realVersion']
        ? entry['realVersion']
        : undefined;
    const matchesEntryVersion = Boolean(
      (entryVersion && urlsMatch(entryVersion, version)) ||
      (entryRealVersion && urlsMatch(entryRealVersion, version)),
    );
    if (entryVersion && !matchesEntryVersion) {
      return false;
    }
    if (
      parsedKey?.hasVersion &&
      parsedKey.version &&
      !urlsMatch(parsedKey.version, version) &&
      !matchesEntryVersion
    ) {
      return false;
    }
  }
  if (cachedEntryUrl) {
    const cachedIsManifest = isManifestUrl(cachedEntryUrl);
    if (
      parsedKey?.hasVersion &&
      parsedKey.version &&
      URL_LIKE_PATTERN.test(parsedKey.version)
    ) {
      const keyIsManifest = isManifestUrl(parsedKey.version);
      if (cachedIsManifest) {
        if (!urlsMatch(parsedKey.version, cachedEntryUrl)) {
          return false;
        }
      } else if (!keyIsManifest) {
        // Both are executable entry URLs (not manifest identities): they must match.
        if (!urlsMatch(parsedKey.version, cachedEntryUrl)) {
          return false;
        }
      } else if (
        !version &&
        typeof entry['remoteEntry'] === 'string' &&
        isManifestUrl(entry['remoteEntry']) &&
        resolveExecutableEntryUrls(entry, parsedKey).length === 0
      ) {
        // Pure JS entry load (no manifest version) should not match a bare manifest stub.
        return false;
      }
    }

    if (URL_LIKE_PATTERN.test(cachedEntryUrl)) {
      if (cachedIsManifest) {
        if (
          typeof entry['remoteEntry'] === 'string' &&
          isManifestUrl(entry['remoteEntry']) &&
          !urlsMatch(entry['remoteEntry'], cachedEntryUrl)
        ) {
          return false;
        }
      } else {
        const executableUrls = resolveExecutableEntryUrls(entry, parsedKey);
        if (
          executableUrls.length > 0 &&
          !executableUrls.some((url) => urlsMatch(url, cachedEntryUrl))
        ) {
          return false;
        }
      }
    }
  }
  return true;
}

function resolveRemoteKeyForInstance(
  moduleInfo: Record<string, unknown>,
  index: ParsedEntryIndex,
  instance: FederationInstanceLike,
  hostEntry: unknown,
  cachedName: string,
  cacheEntry: FederationModuleCacheEntryLike | undefined,
  typePrefixes?: readonly string[],
): string | undefined {
  const remoteName = cacheEntry?.remoteInfo?.name || cachedName;

  // 1) Prefer the actual version / entry / buildVersion recorded on the loaded cache entry
  //    before falling back to live host `remotesInfo` pointers (which may have drifted).
  const remoteVersion = cacheEntry?.remoteInfo?.version;
  if (remoteVersion) {
    const byVersion = resolveSnapshotKey(
      moduleInfo,
      index,
      remoteName,
      remoteVersion,
      typePrefixes,
    );
    if (
      byVersion &&
      isCompatibleWithCacheEntry(
        moduleInfo[byVersion],
        cacheEntry,
        index.parsedByKey.get(byVersion),
      )
    ) {
      return byVersion;
    }
  }

  const remoteEntry = cacheEntry?.remoteInfo?.entry;
  if (remoteEntry) {
    const byEntry = resolveSnapshotKey(
      moduleInfo,
      index,
      remoteName,
      remoteEntry,
      typePrefixes,
    );
    if (
      byEntry &&
      isCompatibleWithCacheEntry(
        moduleInfo[byEntry],
        cacheEntry,
        index.parsedByKey.get(byEntry),
      )
    ) {
      return byEntry;
    }
  }

  const buildVersion = cacheEntry?.remoteInfo?.buildVersion;
  if (buildVersion) {
    const byBuildVersion = resolveKeyByBuildVersion(
      moduleInfo,
      index,
      remoteName,
      buildVersion,
      typePrefixes,
      cacheEntry,
    );
    if (byBuildVersion) {
      return byBuildVersion;
    }
  }

  // 2) Fallback to host `remotesInfo.matchedVersion` when compatible with the cached entry.
  const matchedVersion =
    findMatchedVersionInRemotesInfo(hostEntry, remoteName, typePrefixes) ??
    (cachedName !== remoteName
      ? findMatchedVersionInRemotesInfo(hostEntry, cachedName, typePrefixes)
      : undefined);

  if (matchedVersion) {
    const byMatched = resolveSnapshotKey(
      moduleInfo,
      index,
      remoteName,
      matchedVersion,
      typePrefixes,
    );
    if (
      byMatched &&
      isCompatibleWithCacheEntry(
        moduleInfo[byMatched],
        cacheEntry,
        index.parsedByKey.get(byMatched),
      )
    ) {
      return byMatched;
    }
  }

  const configuredRemote = instance.options?.remotes?.find(
    (r) => r.name === remoteName || r.alias === cachedName,
  );
  if (configuredRemote) {
    const configuredVersion =
      configuredRemote.version || configuredRemote.entry;
    if (configuredVersion) {
      const byConfig = resolveSnapshotKey(
        moduleInfo,
        index,
        remoteName,
        configuredVersion,
        typePrefixes,
      );
      if (
        byConfig &&
        isCompatibleWithCacheEntry(
          moduleInfo[byConfig],
          cacheEntry,
          index.parsedByKey.get(byConfig),
        )
      ) {
        return byConfig;
      }
    }
  }

  const fallback = resolveSnapshotKey(
    moduleInfo,
    index,
    remoteName,
    undefined,
    typePrefixes,
  );
  if (
    fallback &&
    isCompatibleWithCacheEntry(
      moduleInfo[fallback],
      cacheEntry,
      index.parsedByKey.get(fallback),
    )
  ) {
    return fallback;
  }
  return undefined;
}

function matchesRemoteFilter(
  remoteFilter: Set<string>,
  instance: FederationInstanceLike,
  hostEntry: unknown,
  cachedName: string,
  cacheEntry: FederationModuleCacheEntryLike | undefined,
  typePrefixes?: readonly string[],
): boolean {
  const candidates = new Set<string>([
    cachedName,
    normalizeModuleName(cachedName, typePrefixes),
  ]);
  const infoName = cacheEntry?.remoteInfo?.name;
  if (infoName) {
    candidates.add(infoName);
    candidates.add(normalizeModuleName(infoName, typePrefixes));
  }

  const configuredRemote = instance.options?.remotes?.find(
    (r) =>
      r.name === infoName || r.name === cachedName || r.alias === cachedName,
  );
  if (configuredRemote?.alias) {
    candidates.add(configuredRemote.alias);
  }
  if (configuredRemote?.name) {
    candidates.add(configuredRemote.name);
    candidates.add(normalizeModuleName(configuredRemote.name, typePrefixes));
  }

  if (isPlainRecord(hostEntry) && isPlainRecord(hostEntry['remotesInfo'])) {
    for (const [depKey, depMeta] of Object.entries(hostEntry['remotesInfo'])) {
      if (!isPlainRecord(depMeta)) {
        continue;
      }
      const depNormalized = normalizeModuleName(depKey, typePrefixes);
      if (candidates.has(depKey) || candidates.has(depNormalized)) {
        if (typeof depMeta['alias'] === 'string') {
          candidates.add(depMeta['alias']);
        }
        if (typeof depMeta['name'] === 'string') {
          candidates.add(depMeta['name']);
        }
      }
    }
  }

  for (const candidate of candidates) {
    if (remoteFilter.has(candidate)) {
      return true;
    }
  }
  return false;
}

function resolvePointerVersionForKey(
  entry: unknown,
  parsed: ParsedModuleInfoKey | undefined,
): string | undefined {
  if (parsed?.hasVersion && parsed.version) {
    return parsed.version;
  }
  if (
    isPlainRecord(entry) &&
    typeof entry['version'] === 'string' &&
    entry['version']
  ) {
    return entry['version'];
  }
  return undefined;
}

interface HostResolvedRemotes {
  byToken: Map<string, string>;
  keys: Set<string>;
}

function recordHostResolvedRemote(
  resolvedByHost: Map<string, HostResolvedRemotes>,
  index: ParsedEntryIndex,
  hostKey: string | undefined,
  instance: FederationInstanceLike,
  hostEntry: unknown,
  cachedName: string,
  cacheEntry: FederationModuleCacheEntryLike | undefined,
  remoteKey: string | undefined,
  typePrefixes?: readonly string[],
): void {
  if (!hostKey || !remoteKey) {
    return;
  }
  let record = resolvedByHost.get(hostKey);
  if (!record) {
    record = { byToken: new Map(), keys: new Set() };
    resolvedByHost.set(hostKey, record);
  }
  record.keys.add(remoteKey);

  const tokens = new Set<string>([
    cachedName,
    normalizeModuleName(cachedName, typePrefixes),
  ]);
  const infoName = cacheEntry?.remoteInfo?.name;
  if (infoName) {
    tokens.add(infoName);
    tokens.add(normalizeModuleName(infoName, typePrefixes));
  }
  const parsedRemote = index.parsedByKey.get(remoteKey);
  if (parsedRemote) {
    tokens.add(parsedRemote.name);
    if (parsedRemote.typePrefix) {
      tokens.add(`${parsedRemote.typePrefix}${SEPARATOR}${parsedRemote.name}`);
    }
  }
  const configuredRemote = instance.options?.remotes?.find(
    (r) =>
      r.name === infoName || r.name === cachedName || r.alias === cachedName,
  );
  if (configuredRemote?.alias) {
    tokens.add(configuredRemote.alias);
  }
  if (configuredRemote?.name) {
    tokens.add(configuredRemote.name);
    tokens.add(normalizeModuleName(configuredRemote.name, typePrefixes));
  }
  if (isPlainRecord(hostEntry) && isPlainRecord(hostEntry['remotesInfo'])) {
    for (const [depKey, depMeta] of Object.entries(hostEntry['remotesInfo'])) {
      if (!isPlainRecord(depMeta)) {
        continue;
      }
      const depNormalized = normalizeModuleName(depKey, typePrefixes);
      if (tokens.has(depKey) || tokens.has(depNormalized)) {
        tokens.add(depKey);
        tokens.add(depNormalized);
        if (typeof depMeta['alias'] === 'string') {
          tokens.add(depMeta['alias']);
        }
        if (typeof depMeta['name'] === 'string') {
          tokens.add(depMeta['name']);
          tokens.add(normalizeModuleName(depMeta['name'], typePrefixes));
        }
      }
    }
  }
  for (const token of tokens) {
    if (token) {
      record.byToken.set(token, remoteKey);
    }
  }
}

function lookupHostResolvedKey(
  hostResolved: HostResolvedRemotes | undefined,
  depKey: string,
  depMeta: unknown,
  typePrefixes?: readonly string[],
): string | undefined {
  if (!hostResolved) {
    return undefined;
  }
  const direct =
    hostResolved.byToken.get(depKey) ??
    hostResolved.byToken.get(normalizeModuleName(depKey, typePrefixes));
  if (direct) {
    return direct;
  }
  if (isPlainRecord(depMeta)) {
    if (typeof depMeta['name'] === 'string') {
      const byName =
        hostResolved.byToken.get(depMeta['name']) ??
        hostResolved.byToken.get(
          normalizeModuleName(depMeta['name'], typePrefixes),
        );
      if (byName) {
        return byName;
      }
    }
    if (typeof depMeta['alias'] === 'string') {
      const byAlias = hostResolved.byToken.get(depMeta['alias']);
      if (byAlias) {
        return byAlias;
      }
    }
  }
  return undefined;
}

function buildEntryWithResolvedRemotesInfo(
  moduleInfo: Record<string, unknown>,
  index: ParsedEntryIndex,
  entry: Record<string, unknown>,
  selectedKeys: Set<string>,
  hostResolved: HostResolvedRemotes | undefined,
  prune: boolean,
  typePrefixes?: readonly string[],
): Record<string, unknown> {
  const existingRemotesInfo = isPlainRecord(entry['remotesInfo'])
    ? entry['remotesInfo']
    : undefined;
  if (!existingRemotesInfo && (!hostResolved || hostResolved.keys.size === 0)) {
    return entry;
  }

  const nextRemotesInfo: Record<string, unknown> = {};
  const matchedResolvedKeys = new Set<string>();
  let changed = prune;

  if (existingRemotesInfo) {
    for (const [depKey, depMeta] of Object.entries(existingRemotesInfo)) {
      const actualRemoteKey = lookupHostResolvedKey(
        hostResolved,
        depKey,
        depMeta,
        typePrefixes,
      );
      if (actualRemoteKey && selectedKeys.has(actualRemoteKey)) {
        matchedResolvedKeys.add(actualRemoteKey);
        const actualVersion = resolvePointerVersionForKey(
          moduleInfo[actualRemoteKey],
          index.parsedByKey.get(actualRemoteKey),
        );
        if (
          actualVersion &&
          isPlainRecord(depMeta) &&
          depMeta['matchedVersion'] !== actualVersion
        ) {
          nextRemotesInfo[depKey] = {
            ...depMeta,
            matchedVersion: actualVersion,
          };
          changed = true;
        } else {
          nextRemotesInfo[depKey] = depMeta;
        }
        continue;
      }

      if (!prune) {
        nextRemotesInfo[depKey] = depMeta;
        continue;
      }

      if (!hostResolved || hostResolved.keys.size === 0) {
        const matchedVersion =
          isPlainRecord(depMeta) &&
          typeof depMeta['matchedVersion'] === 'string'
            ? depMeta['matchedVersion']
            : undefined;
        const resolvedTarget = resolveSnapshotKey(
          moduleInfo,
          index,
          depKey,
          matchedVersion,
          typePrefixes,
        );
        if (resolvedTarget && selectedKeys.has(resolvedTarget)) {
          nextRemotesInfo[depKey] = depMeta;
        }
      }
    }
  }

  if (hostResolved) {
    for (const actualRemoteKey of hostResolved.keys) {
      if (
        matchedResolvedKeys.has(actualRemoteKey) ||
        !selectedKeys.has(actualRemoteKey)
      ) {
        continue;
      }
      const parsed = index.parsedByKey.get(actualRemoteKey);
      const actualVersion = resolvePointerVersionForKey(
        moduleInfo[actualRemoteKey],
        parsed,
      );
      if (!parsed || !actualVersion) {
        continue;
      }
      const depKey = parsed.typePrefix
        ? `${parsed.typePrefix}${SEPARATOR}${parsed.name}`
        : parsed.name;
      if (!(depKey in nextRemotesInfo)) {
        nextRemotesInfo[depKey] = { matchedVersion: actualVersion };
        changed = true;
      }
    }
  }

  if (!changed) {
    return entry;
  }

  return {
    ...entry,
    remotesInfo: nextRemotesInfo,
  };
}

function isConsumerHostEntry(
  entry: unknown,
  parsed: ParsedModuleInfoKey | undefined,
): boolean {
  if (!parsed) {
    return false;
  }
  if (!parsed.hasVersion) {
    return true;
  }
  if (!isPlainRecord(entry)) {
    return false;
  }
  return (
    isPlainRecord(entry['remotesInfo']) &&
    !entry['remoteEntry'] &&
    !entry['ssrRemoteEntry'] &&
    !entry['serviceBaseUrl'] &&
    !(Array.isArray(entry['modules']) && entry['modules'].length > 0)
  );
}

/**
 * Extracts the minimal `GlobalModuleInfo` subset currently used by loaded instances
 * in `globalThis.__FEDERATION__.__INSTANCES__` (with fallback to `__VMOK__`),
 * without requiring changes to `@module-federation/runtime-core`.
 */
export function getLoadedGlobalModuleInfo<
  T extends GlobalModuleInfoLike = GlobalModuleInfo,
>(options?: LoadedGlobalModuleInfoOptions<T>): Partial<T> {
  const fed = options?.federationGlobal ?? getDefaultFederationGlobal();
  if (!fed || !isPlainRecord(fed.moduleInfo)) {
    return {} as Partial<T>;
  }

  const fullModuleInfo = fed.moduleInfo as Record<string, unknown>;
  const instances = Array.isArray(fed.__INSTANCES__) ? fed.__INSTANCES__ : [];
  if (instances.length === 0) {
    return {} as Partial<T>;
  }

  const typePrefixes = options?.typePrefixes ?? DEFAULT_TYPE_PREFIXES;
  const includeTransitive = options?.includeTransitive ?? true;
  const pruneConsumerRemotesInfo = options?.pruneConsumerRemotesInfo ?? true;
  const index = buildEntryIndex(fullModuleInfo, typePrefixes);

  const instanceFilter = options?.instanceNames
    ? new Set(
        options.instanceNames.flatMap((n) => [
          n,
          normalizeModuleName(n, typePrefixes),
        ]),
      )
    : undefined;
  const remoteFilter = options?.remoteNames
    ? new Set(
        options.remoteNames.flatMap((n) => [
          n,
          normalizeModuleName(n, typePrefixes),
        ]),
      )
    : undefined;

  const instanceKeyMap = new Map<FederationInstanceLike, string>();
  const instancesByKey = new Map<string, FederationInstanceLike[]>();
  for (const instance of instances) {
    const resolvedKey = resolveInstanceKey(
      fullModuleInfo,
      index,
      instance,
      typePrefixes,
    );
    if (resolvedKey) {
      instanceKeyMap.set(instance, resolvedKey);
      const list = instancesByKey.get(resolvedKey) ?? [];
      list.push(instance);
      instancesByKey.set(resolvedKey, list);
    }
  }

  const selectedKeys = new Set<string>();
  const consumerKeys = new Set<string>();
  const resolvedByHost = new Map<string, HostResolvedRemotes>();
  const queue: string[] = [];

  const enqueueRemoteKey = (key: string | undefined) => {
    if (
      !key ||
      selectedKeys.has(key) ||
      !isModuleInfoEntry(fullModuleInfo[key])
    ) {
      return;
    }
    selectedKeys.add(key);
    queue.push(key);
  };

  for (const instance of instances) {
    const instName = instance.options?.name || instance.name;
    const normalizedInstName = normalizeModuleName(instName, typePrefixes);

    if (
      instanceFilter &&
      !instanceFilter.has(instName) &&
      !instanceFilter.has(normalizedInstName)
    ) {
      continue;
    }

    const hostKey = instanceKeyMap.get(instance);
    const hostParsed = hostKey ? index.parsedByKey.get(hostKey) : undefined;
    const hostEntry = hostKey ? fullModuleInfo[hostKey] : undefined;
    const isTopLevelConsumer = Boolean(
      hostKey && isConsumerHostEntry(hostEntry, hostParsed),
    );

    if (remoteFilter) {
      const isSelfMatchedByRemoteFilter =
        remoteFilter.has(instName) || remoteFilter.has(normalizedInstName);
      // When filtering to specific remotes, avoid pulling in unrelated cached producer
      // container instances unless explicitly selected by instanceNames or matched by remoteNames.
      const isProducerInstance = Boolean(hostKey && !isTopLevelConsumer);
      if (isProducerInstance && !instanceFilter) {
        if (isSelfMatchedByRemoteFilter) {
          enqueueRemoteKey(hostKey);
        }
        continue;
      }

      if (hostKey) {
        selectedKeys.add(hostKey);
        if (isSelfMatchedByRemoteFilter) {
          queue.push(hostKey);
        } else {
          // Treat the root instance as a filtered consumer host so its remotesInfo is pruned
          // to selectedKeys and unrelated cached remotes/remotesInfo are NOT expanded by BFS.
          consumerKeys.add(hostKey);
        }
      }

      if (instance.moduleCache instanceof Map) {
        for (const [cachedName, cacheEntry] of instance.moduleCache.entries()) {
          if (
            !matchesRemoteFilter(
              remoteFilter,
              instance,
              hostEntry,
              cachedName,
              cacheEntry,
              typePrefixes,
            )
          ) {
            continue;
          }
          const remoteKey = resolveRemoteKeyForInstance(
            fullModuleInfo,
            index,
            instance,
            hostEntry,
            cachedName,
            cacheEntry,
            typePrefixes,
          );
          recordHostResolvedRemote(
            resolvedByHost,
            index,
            hostKey,
            instance,
            hostEntry,
            cachedName,
            cacheEntry,
            remoteKey,
            typePrefixes,
          );
          enqueueRemoteKey(remoteKey);
        }
      }
      continue;
    }

    if (hostKey) {
      selectedKeys.add(hostKey);
      if (isTopLevelConsumer) {
        consumerKeys.add(hostKey);
      } else {
        queue.push(hostKey);
      }
    }

    if (instance.moduleCache instanceof Map) {
      for (const [cachedName, cacheEntry] of instance.moduleCache.entries()) {
        const remoteKey = resolveRemoteKeyForInstance(
          fullModuleInfo,
          index,
          instance,
          hostEntry,
          cachedName,
          cacheEntry,
          typePrefixes,
        );
        recordHostResolvedRemote(
          resolvedByHost,
          index,
          hostKey,
          instance,
          hostEntry,
          cachedName,
          cacheEntry,
          remoteKey,
          typePrefixes,
        );
        enqueueRemoteKey(remoteKey);
      }
    }
  }

  if (includeTransitive) {
    while (queue.length > 0) {
      const currentKey = queue.shift()!;
      const currentEntry = fullModuleInfo[currentKey];

      // Check nested container instance caches first so actual loaded remote versions
      // take precedence over drifted static `remotesInfo` pointers on `currentEntry`.
      const nestedInstances = instancesByKey.get(currentKey);
      if (nestedInstances) {
        for (const nested of nestedInstances) {
          if (!(nested.moduleCache instanceof Map)) {
            continue;
          }
          for (const [cachedName, cacheEntry] of nested.moduleCache.entries()) {
            const resolvedDep = resolveRemoteKeyForInstance(
              fullModuleInfo,
              index,
              nested,
              currentEntry,
              cachedName,
              cacheEntry,
              typePrefixes,
            );
            recordHostResolvedRemote(
              resolvedByHost,
              index,
              currentKey,
              nested,
              currentEntry,
              cachedName,
              cacheEntry,
              resolvedDep,
              typePrefixes,
            );
            enqueueRemoteKey(resolvedDep);
          }
        }
      }

      if (
        isPlainRecord(currentEntry) &&
        isPlainRecord(currentEntry['remotesInfo'])
      ) {
        const currentResolved = resolvedByHost.get(currentKey);
        for (const [depKey, depMeta] of Object.entries(
          currentEntry['remotesInfo'],
        )) {
          if (
            lookupHostResolvedKey(
              currentResolved,
              depKey,
              depMeta,
              typePrefixes,
            )
          ) {
            continue;
          }
          const matchedVersion =
            isPlainRecord(depMeta) &&
            typeof depMeta['matchedVersion'] === 'string'
              ? depMeta['matchedVersion']
              : undefined;
          const resolvedDep = resolveSnapshotKey(
            fullModuleInfo,
            index,
            depKey,
            matchedVersion,
            typePrefixes,
          );
          enqueueRemoteKey(resolvedDep);
        }
      }
    }
  }

  const result: Record<string, unknown> = {};
  for (const key of Object.keys(fullModuleInfo)) {
    if (!selectedKeys.has(key)) {
      continue;
    }
    const entry = fullModuleInfo[key];
    const hostResolved = resolvedByHost.get(key);
    const shouldPrune = pruneConsumerRemotesInfo && consumerKeys.has(key);
    if (isPlainRecord(entry) && (shouldPrune || hostResolved)) {
      result[key] = buildEntryWithResolvedRemotesInfo(
        fullModuleInfo,
        index,
        entry,
        selectedKeys,
        hostResolved,
        shouldPrune,
        typePrefixes,
      );
    } else {
      result[key] = entry;
    }
  }

  return result as Partial<T>;
}

/**
 * Deterministically merges two `GlobalModuleInfo` snapshots without mutating either input:
 * - Keys present on only one side are preserved / added incrementally.
 * - Top-level consumer entries (no version in key) keep non-`remotesInfo` fields from `base`
 *   unchanged and merge `remotesInfo` by priority (higher-priority keys override lower-priority
 *   keys; non-overlapping keys are preserved).
 * - Versioned producer entries atomically take producer fields from the higher-priority source
 *   and, when either side carries `remotesInfo` (a producer that also acts as a consumer),
 *   merge `remotesInfo` by priority.
 * - Custom non-module top-level entries use `mergeCustomEntry` when provided, or otherwise
 *   take the higher-priority value.
 */
export function mergeGlobalModuleInfo<
  T extends GlobalModuleInfoLike = GlobalModuleInfo,
>(
  base: T | undefined,
  incoming: Partial<T> | GlobalModuleInfoLike | undefined,
  options?: MergeGlobalModuleInfoOptions,
): T {
  const baseRecord = isPlainRecord(base)
    ? (base as Record<string, unknown>)
    : {};
  const incomingRecord = isPlainRecord(incoming)
    ? (incoming as Record<string, unknown>)
    : {};

  const priority = options?.priority ?? 'incoming';
  const typePrefixes = options?.typePrefixes ?? DEFAULT_TYPE_PREFIXES;
  const mergeCustomEntry = options?.mergeCustomEntry;
  const hasExplicitConsumerKeys = options?.consumerKeys !== undefined;
  const explicitConsumerKeySet = hasExplicitConsumerKeys
    ? new Set<string>()
    : undefined;
  if (explicitConsumerKeySet && options?.consumerKeys) {
    for (const rawConsumerKey of options.consumerKeys) {
      if (!rawConsumerKey) {
        continue;
      }
      explicitConsumerKeySet.add(rawConsumerKey);
      const parsedConsumerKey = parseModuleInfoKey(rawConsumerKey, {
        typePrefixes,
      });
      const unprefixed = parsedConsumerKey.hasVersion
        ? `${parsedConsumerKey.name}${SEPARATOR}${parsedConsumerKey.version}`
        : parsedConsumerKey.name;
      explicitConsumerKeySet.add(unprefixed);
    }
  }

  const result: Record<string, unknown> = {};
  const allKeys = new Set<string>([
    ...Object.keys(baseRecord),
    ...Object.keys(incomingRecord),
  ]);

  for (const key of allKeys) {
    const hasBase =
      Object.prototype.hasOwnProperty.call(baseRecord, key) &&
      baseRecord[key] !== undefined;
    const hasIncoming =
      Object.prototype.hasOwnProperty.call(incomingRecord, key) &&
      incomingRecord[key] !== undefined;

    if (hasBase && !hasIncoming) {
      result[key] = baseRecord[key];
      continue;
    }
    if (!hasBase && hasIncoming) {
      result[key] = incomingRecord[key];
      continue;
    }
    if (!hasBase && !hasIncoming) {
      continue;
    }

    const baseVal = baseRecord[key];
    const incomingVal = incomingRecord[key];
    const lowVal = priority === 'incoming' ? baseVal : incomingVal;
    const highVal = priority === 'incoming' ? incomingVal : baseVal;

    const isModuleEntry =
      isModuleInfoEntry(baseVal) || isModuleInfoEntry(incomingVal);
    if (!isModuleEntry) {
      result[key] = mergeCustomEntry
        ? mergeCustomEntry(key, lowVal, highVal)
        : highVal;
      continue;
    }

    const parsed = parseModuleInfoKey(key, { typePrefixes });
    const unprefixedKey = parsed.hasVersion
      ? `${parsed.name}${SEPARATOR}${parsed.version}`
      : parsed.name;
    const isExplicitConsumer = Boolean(
      explicitConsumerKeySet &&
      (explicitConsumerKeySet.has(key) ||
        explicitConsumerKeySet.has(unprefixedKey)),
    );
    const lowRemotesInfo =
      isPlainRecord(lowVal) && isPlainRecord(lowVal['remotesInfo'])
        ? lowVal['remotesInfo']
        : undefined;
    const highRemotesInfo =
      isPlainRecord(highVal) && isPlainRecord(highVal['remotesInfo'])
        ? highVal['remotesInfo']
        : undefined;
    const mergedRemotesInfo =
      lowRemotesInfo || highRemotesInfo
        ? {
            ...(lowRemotesInfo ?? {}),
            ...(highRemotesInfo ?? {}),
          }
        : undefined;
    const hasNonEmptyRemotesInfo = Boolean(
      mergedRemotesInfo && Object.keys(mergedRemotesInfo).length > 0,
    );

    if (
      isExplicitConsumer ||
      (!hasExplicitConsumerKeys && !parsed.hasVersion && hasNonEmptyRemotesInfo)
    ) {
      // Top-level / explicit consumer host: keep base non-remotesInfo fields unchanged,
      // and merge remotesInfo by priority when present.
      const consumerBase = isPlainRecord(baseVal)
        ? baseVal
        : isPlainRecord(highVal)
          ? highVal
          : {};
      result[key] =
        mergedRemotesInfo !== undefined
          ? {
              ...consumerBase,
              remotesInfo: mergedRemotesInfo,
            }
          : { ...consumerBase };
      continue;
    }

    if (
      isRemotesPointerOnlyEntry(highVal) &&
      isPlainRecord(lowVal) &&
      hasProducerArtifactFields(lowVal)
    ) {
      // Higher-priority side only carries consumer `remotesInfo` pointers (e.g. a slimmed
      // host entry for a versioned host that also produces modules): preserve the producer
      // artifact fields from `lowVal` while merging `remotesInfo` with `highVal` winning.
      result[key] = {
        ...lowVal,
        ...(mergedRemotesInfo !== undefined
          ? { remotesInfo: mergedRemotesInfo }
          : {}),
      };
      continue;
    }

    // Versioned producer (which may also act as a consumer if it has remotesInfo),
    // or an unversioned single-slot provider:
    // atomically take producer fields from the higher-priority source and merge remotesInfo by priority.
    if (isPlainRecord(highVal)) {
      result[key] = mergedRemotesInfo
        ? {
            ...highVal,
            remotesInfo: mergedRemotesInfo,
          }
        : { ...highVal };
    } else {
      result[key] = highVal;
    }
  }

  return result as T;
}
