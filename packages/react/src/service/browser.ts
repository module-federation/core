import {
  getResourceUrl,
  isStaticResourcesEqual,
  type ModuleInfo,
} from '@module-federation/sdk';
import { bridgeStreamBootstrap } from '../ssr-stream/bootstrap';
import type {
  BridgeBrowserSession,
  BridgeStreamBrowserRuntime,
} from '../ssr-stream/protocol';
import { bridgeIdentifierPrefix } from '../ssr-stream/identity';
import type { BridgeSSRRequest } from '../types';
import type {
  BrowserServicePreloadAssets,
  BrowserServiceRequest,
} from './config';
import { fetchBridgeService } from './fetch';
import type { BridgeServiceClient } from './protocol';
import { bridgeErrorFrame } from '../ssr-stream/protocol';

const DEFAULT_PREFETCH_TTL_MS = 15_000;
const MAX_PREFETCH_ENTRIES = 16;
const EARLY_PREFETCH_GLOBAL_KEY = '__MF_BRIDGE_PREFETCH__';
const INSTANCE_PREFETCH_STORE_SYMBOL = Symbol.for(
  'module-federation/bridge-service-prefetch-store',
);

let sequence = 0;

export interface BridgeServicePrefetchRequest {
  /** Page URL sent to the Service Producer (defaults to `location.href`). */
  url?: string;
  basename?: string;
  memoryRoute?: BridgeSSRRequest['memoryRoute'];
  props?: Record<string, unknown>;
  headers?: Record<string, string>;
  nonce?: string;
  acceptMode?: BridgeSSRRequest['acceptMode'];
}

export interface BridgeServicePrefetchOptions {
  /** Service HTTP endpoint URL (same-origin ingress path or cross-origin Producer URL). */
  url: string;
  /** Target MF module ID (for example `'weather/App'` or alias `'forecast/App'`). */
  moduleName: string;
  /** Explicit cross-origin authorization flag; defaults to allowing explicit prefetch URLs unless `false`. */
  direct?: boolean;
  request?: BridgeServicePrefetchRequest;
  /** Shorthand for `request.props` when `request.props` is omitted. */
  props?: Record<string, unknown>;
  /** Shorthand for `request.basename` when `request.basename` is omitted. */
  basename?: string;
  /** Shorthand for `request.memoryRoute` when `request.memoryRoute` is omitted. */
  memoryRoute?: BridgeSSRRequest['memoryRoute'];
  credentials?: RequestCredentials;
  headers?: Record<string, string>;
  timeoutMs?: number;
  /** Short-lived unclaimed cache TTL in milliseconds. @default 15000 */
  ttlMs?: number;
  /** Optional AbortSignal to cancel an unclaimed or in-flight prefetch. */
  signal?: AbortSignal;
  fetch?: typeof fetch;
  preloadAssets?: BrowserServicePreloadAssets;
}

export interface BridgeServicePrefetchHandle {
  key: string;
  sessionId: string;
  session: BridgeBrowserSession;
  done: Promise<void>;
  abort(reason?: unknown): void;
}

/** Handoff record created by optional early HTML `<head>` inline bootstrap scripts. */
export interface EarlyBridgeServicePrefetchRecord {
  url: string;
  moduleName: string;
  direct?: boolean;
  timeoutMs?: number;
  credentials?: RequestCredentials;
  headers?: Record<string, string>;
  fetch?: typeof fetch;
  signal?: AbortSignal;
  identity?: string;
  adopted?: boolean;
  transferComplete?: boolean;
  detach?: () => void;
  ttlMs?: number;
  createdAt?: number;
  renderId: string;
  identifierPrefix: string;
  request?: BridgeServicePrefetchRequest;
  controller: AbortController;
  response: Promise<Response>;
  timer?: ReturnType<typeof setTimeout>;
}

interface PrefetchRequestIdentity {
  key: string;
  acceptMode: 'html+flight' | 'flight';
  credentials: RequestCredentials;
  transportHeaders: Array<[string, string]>;
  requestHeaders: Array<[string, string]>;
  customFetch?: typeof fetch;
}

interface PrefetchEntry {
  key: string;
  identity: PrefetchRequestIdentity;
  sessionId: string;
  runtime: BridgeStreamBrowserRuntime;
  session: BridgeBrowserSession;
  done: Promise<void>;
  nonce?: string;
  aborter: AbortController;
  expiresAt: number;
  ttlTimer?: ReturnType<typeof setTimeout>;
  externalSignal?: AbortSignal;
  onExternalAbort?: () => void;
  claimed: boolean;
  aborted: boolean;
  failed: boolean;
  handle: BridgeServicePrefetchHandle;
}

export interface ServicePrefetchStore {
  getEntries(): Set<PrefetchEntry>;
  hasEntries(): boolean;
  clear(reason?: unknown): void;
}

export function createServicePrefetchStore(): ServicePrefetchStore {
  let entries: Set<PrefetchEntry> | undefined;
  return {
    getEntries() {
      return (entries ??= new Set<PrefetchEntry>());
    },
    hasEntries() {
      return Boolean(entries && entries.size > 0);
    },
    clear(reason: unknown = new Error('Bridge service prefetches cleared.')) {
      if (!entries) return;
      for (const entry of [...entries.values()]) {
        evictUnclaimedPrefetch(entries, entry, reason);
      }
      entries.clear();
    },
  };
}

type InstanceWithServicePrefetchStore = {
  [INSTANCE_PREFETCH_STORE_SYMBOL]?: ServicePrefetchStore;
};

/**
 * Retrieve (or lazily initialize) the browser-only Service prefetch store
 * attached directly as a non-enumerable `Symbol.for(...)` slot on the
 * `FederationHost` instance so `./service/plugin` and explicit `serviceApp()`
 * share in-flight prefetches even across dual module copies (e.g. `earlyRuntime`)
 * while naturally GC'ing with the instance.
 */
export function getInstanceServicePrefetchStore(
  instance: object | null | undefined,
): ServicePrefetchStore | undefined {
  if (
    typeof window === 'undefined' ||
    !instance ||
    typeof instance !== 'object'
  ) {
    return undefined;
  }
  const host = instance as InstanceWithServicePrefetchStore;
  let store = host[INSTANCE_PREFETCH_STORE_SYMBOL];
  if (!store) {
    store = createServicePrefetchStore();
    Object.defineProperty(host, INSTANCE_PREFETCH_STORE_SYMBOL, {
      value: store,
      enumerable: false,
      configurable: true,
      writable: true,
    });
  }
  return store;
}

let defaultPrefetchStore: ServicePrefetchStore | undefined;
function getDefaultPrefetchStore(): ServicePrefetchStore {
  return (defaultPrefetchStore ??= createServicePrefetchStore());
}

function normalizeHeaderEntries(
  headers: Record<string, string> | undefined,
): Array<[string, string]> {
  if (!headers) return [];
  const deduped = new Map<string, string>();
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined) continue;
    deduped.set(name.toLowerCase(), String(value));
  }
  return [...deduped.entries()].sort(([a], [b]) => a.localeCompare(b));
}

function headerEntriesEqual(
  left: Array<[string, string]>,
  right: Array<[string, string]>,
): boolean {
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i++) {
    if (left[i][0] !== right[i][0] || left[i][1] !== right[i][1]) return false;
  }
  return true;
}

function buildPrefetchRequestIdentity(params: {
  key: string;
  acceptMode?: BridgeSSRRequest['acceptMode'];
  credentials?: RequestCredentials;
  transportHeaders?: Record<string, string>;
  requestHeaders?: Record<string, string>;
  customFetch?: typeof fetch;
}): PrefetchRequestIdentity {
  return {
    key: params.key,
    acceptMode: params.acceptMode === 'flight' ? 'flight' : 'html+flight',
    credentials: params.credentials ?? 'same-origin',
    transportHeaders: normalizeHeaderEntries(params.transportHeaders),
    requestHeaders: normalizeHeaderEntries(params.requestHeaders),
    customFetch: params.customFetch,
  };
}

function isSamePrefetchRequest(
  left: PrefetchRequestIdentity,
  right: PrefetchRequestIdentity,
): boolean {
  return (
    left.key === right.key &&
    left.acceptMode === right.acceptMode &&
    left.credentials === right.credentials &&
    left.customFetch === right.customFetch &&
    headerEntriesEqual(left.transportHeaders, right.transportHeaders) &&
    headerEntriesEqual(left.requestHeaders, right.requestHeaders)
  );
}

function findMatchingPrefetchEntry(
  store: ServicePrefetchStore,
  identity: PrefetchRequestIdentity,
): PrefetchEntry | undefined {
  if (!store.hasEntries()) return undefined;
  for (const entry of store.getEntries()) {
    if (isSamePrefetchRequest(entry.identity, identity)) {
      return entry;
    }
  }
  return undefined;
}

function hasPreloadedOrLoadedAsset(
  tag: 'link' | 'script',
  attr: 'href' | 'src',
  url: string,
): boolean {
  const elements = document.getElementsByTagName(tag);
  for (let i = 0; i < elements.length; i++) {
    const existing = elements[i].getAttribute(attr);
    if (existing && isStaticResourcesEqual(existing, url)) return true;
  }
  return false;
}

function startParallelAssetPreloads(
  preload: BrowserServicePreloadAssets | undefined,
  nonce?: string,
) {
  if (!preload || typeof document === 'undefined' || !document.head) return;
  const emitLink = (
    href: string,
    rel: 'preload' | 'modulepreload',
    asType?: 'script' | 'style',
  ) => {
    if (!href) return;
    if (hasPreloadedOrLoadedAsset('link', 'href', href)) return;
    if (asType !== 'style' && hasPreloadedOrLoadedAsset('script', 'src', href))
      return;
    const link = document.createElement('link');
    link.rel = rel;
    if (asType) link.as = asType;
    link.href = href;
    if (nonce) link.nonce = nonce;
    link.onerror = () => link.remove();
    document.head.appendChild(link);
  };
  for (const href of preload.styles || []) emitLink(href, 'preload', 'style');
  for (const href of preload.scripts || []) emitLink(href, 'preload', 'script');
  for (const href of preload.moduleScripts || [])
    emitLink(href, 'modulepreload');
}

function canResolveSnapshotUrl(snapshot: ModuleInfo, asset: string): boolean {
  if (/^(?:https?:)?\/\//i.test(asset)) return true;
  if ('getPublicPath' in snapshot && Boolean(snapshot.getPublicPath))
    return true;
  if (
    'publicPath' in snapshot &&
    typeof snapshot.publicPath === 'string' &&
    snapshot.publicPath !== '' &&
    snapshot.publicPath !== 'auto'
  ) {
    return true;
  }
  if (
    'version' in snapshot &&
    typeof snapshot.version === 'string' &&
    /^(?:https?:)?\/\//i.test(snapshot.version)
  ) {
    return true;
  }
  if (
    'remoteEntry' in snapshot &&
    typeof snapshot.remoteEntry === 'string' &&
    /^(?:https?:)?\/\//i.test(snapshot.remoteEntry)
  ) {
    return true;
  }
  return false;
}

function deriveClientPreloadAssets(
  client: BridgeServiceClient | undefined,
): BrowserServicePreloadAssets | undefined {
  const snapshot = client?.snapshot;
  if (!client || !snapshot) return undefined;
  const browserSnapshot =
    'ssrPublicPath' in snapshot
      ? { ...snapshot, ssrPublicPath: undefined }
      : snapshot;
  const scripts: string[] = [];
  const moduleScripts: string[] = [];
  if (
    'remoteEntry' in browserSnapshot &&
    typeof browserSnapshot.remoteEntry === 'string' &&
    browserSnapshot.remoteEntry &&
    canResolveSnapshotUrl(browserSnapshot, browserSnapshot.remoteEntry)
  ) {
    const entryUrl = getResourceUrl(
      browserSnapshot,
      browserSnapshot.remoteEntry,
    );
    if (entryUrl) {
      if (browserSnapshot.remoteEntryType === 'module')
        moduleScripts.push(entryUrl);
      else scripts.push(entryUrl);
    }
  }
  if ('modules' in browserSnapshot && Array.isArray(browserSnapshot.modules)) {
    const target =
      client.expose === '.' || client.expose === './'
        ? '.'
        : client.expose.replace(/^\.\//, '');
    const metadata = browserSnapshot.modules.find(
      (item) =>
        item.modulePath === client.expose ||
        (item.modulePath === '.' || item.modulePath === './'
          ? '.'
          : item.modulePath?.replace(/^\.\//, '')) === target ||
        (item.moduleName === '.' || item.moduleName === './'
          ? '.'
          : item.moduleName?.replace(/^\.\//, '')) === target,
    );
    for (const asset of metadata?.assets?.js?.sync || []) {
      if (!canResolveSnapshotUrl(browserSnapshot, asset)) continue;
      const url = getResourceUrl(browserSnapshot, asset);
      if (url && !scripts.includes(url)) scripts.push(url);
    }
  }
  if (!scripts.length && !moduleScripts.length) return undefined;
  return {
    ...(scripts.length ? { scripts } : {}),
    ...(moduleScripts.length ? { moduleScripts } : {}),
  };
}

function normalizeBasenameKey(basename: string | undefined): string {
  if (!basename) return '';
  const trimmed = basename.trim();
  if (!trimmed) return '';
  if (trimmed === '/') return '/';
  return (trimmed.startsWith('/') ? trimmed : `/${trimmed}`).replace(
    /\/+$/,
    '',
  );
}

function canonicalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalizeValue);
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      const entry = record[key];
      if (entry !== undefined) sorted[key] = canonicalizeValue(entry);
    }
    return sorted;
  }
  return value;
}

function stableJson(value: unknown): string {
  return JSON.stringify(canonicalizeValue(value));
}

function buildServicePrefetchKey(params: {
  endpointHref: string;
  moduleName: string;
  pageUrl: string;
  basename?: string;
  memoryRoute?: BridgeSSRRequest['memoryRoute'];
  props?: Record<string, unknown>;
}): string {
  const parsedPage = new URL(params.pageUrl, location.href);
  const pageKey = `${parsedPage.origin}${parsedPage.pathname}${parsedPage.search}`;
  return JSON.stringify([
    params.endpointHref,
    params.moduleName,
    pageKey,
    normalizeBasenameKey(params.basename),
    params.memoryRoute ? stableJson(params.memoryRoute) : '',
    stableJson(params.props ?? {}),
  ]);
}

function resolveDocumentNonce(explicitNonce?: string): string | undefined {
  const rawNonce =
    explicitNonce ||
    (typeof document !== 'undefined'
      ? document.querySelector<HTMLScriptElement>('script[nonce]')?.nonce
      : undefined);
  return rawNonce && rawNonce !== 'undefined' ? rawNonce : undefined;
}

function detachExternalSignal(entry: PrefetchEntry) {
  if (entry.externalSignal && entry.onExternalAbort) {
    entry.externalSignal.removeEventListener('abort', entry.onExternalAbort);
    entry.externalSignal = undefined;
    entry.onExternalAbort = undefined;
  }
}

function evictUnclaimedPrefetch(
  entries: Set<PrefetchEntry>,
  entry: PrefetchEntry,
  reason: unknown,
) {
  if (entry.claimed || entry.aborted) return;
  entry.aborted = true;
  clearTimeout(entry.ttlTimer);
  detachExternalSignal(entry);
  entries.delete(entry);
  entry.runtime.release(entry.sessionId);
  entry.aborter.abort(reason);
}

function startPrefetchSession(
  store: ServicePrefetchStore,
  options: BridgeServicePrefetchOptions,
  adopted?: EarlyBridgeServicePrefetchRecord,
): BridgeServicePrefetchHandle {
  const endpoint = new URL(options.url, location.href);
  if (options.direct === false && endpoint.origin !== location.origin) {
    throw Error('Browser Service ingress must be same-origin.');
  }
  const pageUrl = new URL(options.request?.url || location.href, location.href)
    .href;
  const basename = options.request?.basename ?? options.basename;
  const memoryRoute = options.request?.memoryRoute ?? options.memoryRoute;
  const props = options.request?.props ?? options.props ?? {};
  const key = buildServicePrefetchKey({
    endpointHref: endpoint.href,
    moduleName: options.moduleName,
    pageUrl,
    basename,
    memoryRoute,
    props,
  });
  const identity = buildPrefetchRequestIdentity({
    key,
    acceptMode: options.request?.acceptMode,
    credentials: options.credentials,
    transportHeaders: options.headers,
    requestHeaders: options.request?.headers,
    customFetch: adopted ? adopted.fetch : options.fetch,
  });

  const prefetchEntries = store.getEntries();
  const now = Date.now();
  const existing = findMatchingPrefetchEntry(store, identity);
  if (existing) {
    if (
      !existing.claimed &&
      !existing.aborted &&
      !existing.failed &&
      now <= existing.expiresAt
    ) {
      if (adopted && adopted.controller !== existing.aborter) {
        clearTimeout(adopted.timer);
        adopted.controller.abort(
          new Error('Duplicate early Bridge service prefetch coalesced.'),
        );
      }
      return existing.handle;
    }
    evictUnclaimedPrefetch(
      prefetchEntries,
      existing,
      new Error('Bridge service prefetch expired.'),
    );
  }

  while (prefetchEntries.size >= MAX_PREFETCH_ENTRIES) {
    const oldest = prefetchEntries.values().next().value;
    if (!oldest) break;
    evictUnclaimedPrefetch(
      prefetchEntries,
      oldest,
      new Error('Bridge service prefetch evicted by capacity limit.'),
    );
  }

  const rawTtl = options.ttlMs ?? DEFAULT_PREFETCH_TTL_MS;
  const ttlMs =
    Number.isFinite(rawTtl) && rawTtl > 0 ? rawTtl : DEFAULT_PREFETCH_TTL_MS;
  const createdAt =
    adopted?.createdAt && adopted.createdAt > 0 ? adopted.createdAt : now;
  const remainingTtl = Math.max(1, createdAt + ttlMs - now);

  if (adopted?.timer) clearTimeout(adopted.timer);
  const nonce = resolveDocumentNonce(options.request?.nonce);
  startParallelAssetPreloads(options.preloadAssets, nonce);
  bridgeStreamBootstrap({ nonce });
  const runtime = window.__MF_BRIDGE_SSR__ as BridgeStreamBrowserRuntime;

  const renderId = adopted?.renderId || `mf-prefetch-${++sequence}`;
  const sessionId = `${renderId}-receive-${++sequence}`;
  const identifierPrefix =
    adopted?.identifierPrefix || bridgeIdentifierPrefix(renderId, 'mf-client');
  runtime.expect(sessionId, true);
  const session = runtime.get(sessionId)!;
  const aborter = adopted?.controller || new AbortController();

  const entry: PrefetchEntry = {
    key,
    identity,
    sessionId,
    runtime,
    session,
    done: Promise.resolve(),
    nonce,
    aborter,
    expiresAt: now + remainingTtl,
    claimed: false,
    aborted: false,
    failed: false,
    handle: undefined as unknown as BridgeServicePrefetchHandle,
  };

  entry.ttlTimer = setTimeout(() => {
    evictUnclaimedPrefetch(
      prefetchEntries,
      entry,
      new Error('Bridge service prefetch expired.'),
    );
  }, remainingTtl);

  if (options.signal) {
    const onExternalAbort = () => {
      const reason =
        options.signal?.reason ||
        new Error('Bridge service prefetch cancelled.');
      if (!entry.claimed) {
        evictUnclaimedPrefetch(prefetchEntries, entry, reason);
      } else if (!entry.aborted) {
        entry.aborted = true;
        entry.aborter.abort(reason);
      }
    };
    entry.externalSignal = options.signal;
    entry.onExternalAbort = onExternalAbort;
    if (options.signal.aborted) {
      onExternalAbort();
    } else {
      options.signal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const transportFetch: typeof fetch | undefined = adopted
    ? ((() => adopted.response) as unknown as typeof fetch)
    : options.fetch;

  const done = (async () => {
    const result = await fetchBridgeService(
      {
        url: pageUrl,
        basename,
        memoryRoute,
        props,
        headers: options.request?.headers,
        acceptMode: options.request?.acceptMode,
        moduleName: options.moduleName,
        nonce,
        instanceId: renderId,
        identifierPrefix,
        signal: aborter.signal,
      },
      {
        url: endpoint.href,
        timeoutMs: options.timeoutMs,
        credentials: options.credentials,
        headers: options.headers,
        fetch: transportFetch,
      },
    );
    startParallelAssetPreloads(deriveClientPreloadAssets(result.client), nonce);
    const reader = result.messages.getReader();
    try {
      runtime.accept(sessionId, {
        type: 'meta',
        ...(result.mode ? { mode: result.mode } : {}),
        identifierPrefix,
        client: result.client,
        stylesheets: result.stylesheets,
        ...(result.hydration === 'progressive' || result.hydration === 'flight'
          ? { hydration: result.hydration }
          : {}),
      });
      while (true) {
        const next = await reader.read();
        if (next.done) break;
        if (aborter.signal.aborted) throw aborter.signal.reason;
        runtime.accept(sessionId, next.value);
      }
    } finally {
      reader.releaseLock();
      detachExternalSignal(entry);
    }
  })();

  void done.catch((error) => {
    if (!entry.claimed) {
      // Unclaimed background failure: evict cleanly so a later mount retries a fresh POST.
      entry.failed = true;
      clearTimeout(entry.ttlTimer);
      detachExternalSignal(entry);
      prefetchEntries.delete(entry);
      runtime.release(sessionId);
      if (!aborter.signal.aborted) {
        aborter.abort(error);
      }
      return;
    }
    if (!aborter.signal.aborted) {
      runtime.accept(sessionId, bridgeErrorFrame(error, String(error)));
      aborter.abort(error);
    }
  });

  entry.done = done;
  entry.handle = {
    key,
    sessionId,
    session,
    done,
    abort(reason = new Error('Bridge service prefetch cancelled.')) {
      if (!entry.claimed) {
        evictUnclaimedPrefetch(prefetchEntries, entry, reason);
      } else if (!entry.aborted) {
        entry.aborted = true;
        entry.aborter.abort(reason);
      }
    },
  };

  if (!entry.aborted && !entry.failed) {
    prefetchEntries.add(entry);
  }
  return entry.handle;
}

/** Adopt any raw `<head>` inline bootstrap prefetches queued on `window.__MF_BRIDGE_PREFETCH__`. */
export function adoptEarlyBridgeServicePrefetches(
  store: ServicePrefetchStore = getDefaultPrefetchStore(),
): void {
  if (typeof window === 'undefined') return;
  const globalStore = window as unknown as Record<string, unknown>;
  const earlyRecords = globalStore[EARLY_PREFETCH_GLOBAL_KEY];
  if (!Array.isArray(earlyRecords) || !earlyRecords.length) return;
  const drained = earlyRecords.splice(
    0,
    earlyRecords.length,
  ) as EarlyBridgeServicePrefetchRecord[];
  if (earlyRecords.length === 0) {
    delete globalStore[EARLY_PREFETCH_GLOBAL_KEY];
  }
  for (const record of drained) {
    if (
      !record ||
      typeof record.url !== 'string' ||
      typeof record.moduleName !== 'string' ||
      typeof record.renderId !== 'string' ||
      typeof record.identifierPrefix !== 'string' ||
      !record.controller ||
      !record.response
    ) {
      continue;
    }
    record.adopted = true;
    record.detach?.();
    if (record.controller.signal.aborted || record.signal?.aborted) {
      clearTimeout(record.timer);
      if (!record.controller.signal.aborted) {
        record.controller.abort(record.signal?.reason);
      }
      continue;
    }
    let effectiveTimeoutMs = record.timeoutMs;
    if (!record.transferComplete) {
      const baseTimeoutMs = record.timeoutMs ?? 30_000;
      if (
        Number.isSafeInteger(baseTimeoutMs) &&
        baseTimeoutMs > 0 &&
        record.createdAt &&
        record.createdAt > 0
      ) {
        const elapsed = Date.now() - record.createdAt;
        if (elapsed >= baseTimeoutMs) {
          clearTimeout(record.timer);
          record.controller.abort(
            new Error('Bridge service request timed out.'),
          );
          continue;
        }
        effectiveTimeoutMs = Math.max(1, Math.floor(baseTimeoutMs - elapsed));
      }
    }
    try {
      startPrefetchSession(
        store,
        {
          url: record.url,
          moduleName: record.moduleName,
          direct: record.direct,
          timeoutMs: effectiveTimeoutMs,
          credentials: record.credentials,
          headers: record.headers,
          fetch: record.fetch,
          signal: record.signal,
          ttlMs: record.ttlMs,
          request: record.request,
        },
        record,
      );
    } catch {
      clearTimeout(record.timer);
      record.controller.abort();
    }
  }
}

/**
 * Fire an early streaming Service SSR `POST` request and buffer its NDJSON stream
 * before `<ReactRemote />` mounts (for example in an early route matcher or `preEntry`).
 */
export function prefetchBridgeService(
  options: BridgeServicePrefetchOptions,
  store: ServicePrefetchStore = getDefaultPrefetchStore(),
): BridgeServicePrefetchHandle {
  adoptEarlyBridgeServicePrefetches(store);
  return startPrefetchSession(store, options);
}

/** Abort and clear all unclaimed prefetched Service sessions. */
export function clearPrefetchedBridgeServices(
  reason: unknown = new Error('Bridge service prefetches cleared.'),
  store?: ServicePrefetchStore,
): void {
  if (typeof window !== 'undefined') {
    const globalStore = window as unknown as Record<string, unknown>;
    const earlyRecords = globalStore[EARLY_PREFETCH_GLOBAL_KEY];
    if (Array.isArray(earlyRecords)) {
      for (const record of earlyRecords.splice(
        0,
        earlyRecords.length,
      ) as EarlyBridgeServicePrefetchRecord[]) {
        record?.detach?.();
        clearTimeout(record?.timer);
        record?.controller?.abort(reason);
      }
      delete globalStore[EARLY_PREFETCH_GLOBAL_KEY];
    }
    delete globalStore.__MF_BRIDGE_PREFETCH_KEYS__;
  }
  if (store) {
    store.clear(reason);
  } else {
    defaultPrefetchStore?.clear(reason);
  }
}

/** Called after the Host commits an empty container. Network reading stays
 * independent of the ready promise that gates the existing hydrate lifecycle. */
export function receiveBridgeService(
  element: HTMLElement,
  instanceId: string,
  request: Omit<BridgeSSRRequest, 'identifierPrefix' | 'instanceId'>,
  options: BrowserServiceRequest,
  store?: ServicePrefetchStore,
) {
  const endpoint = new URL(options.url, location.href);
  if (!options.direct && endpoint.origin !== location.origin)
    throw Error('Browser Service ingress must be same-origin.');

  const primaryStore = store ?? getDefaultPrefetchStore();
  adoptEarlyBridgeServicePrefetches(primaryStore);

  const key = buildServicePrefetchKey({
    endpointHref: endpoint.href,
    moduleName: options.moduleName,
    pageUrl: request.url,
    basename: request.basename,
    memoryRoute: request.memoryRoute,
    props: request.props,
  });
  const identity = buildPrefetchRequestIdentity({
    key,
    acceptMode: request.acceptMode,
    credentials: options.credentials,
    transportHeaders: options.headers,
    requestHeaders: request.headers,
    customFetch: options.fetch,
  });

  let matchedStore = primaryStore;
  let prefetched = findMatchingPrefetchEntry(primaryStore, identity);
  if (
    !prefetched &&
    store &&
    defaultPrefetchStore &&
    defaultPrefetchStore !== store
  ) {
    prefetched = findMatchingPrefetchEntry(defaultPrefetchStore, identity);
    if (prefetched) matchedStore = defaultPrefetchStore;
  }

  if (prefetched) {
    const entries = matchedStore.getEntries();
    if (
      !prefetched.claimed &&
      !prefetched.aborted &&
      !prefetched.failed &&
      Date.now() <= prefetched.expiresAt
    ) {
      prefetched.claimed = true;
      entries.delete(prefetched);
      clearTimeout(prefetched.ttlTimer);
      const nonce = prefetched.nonce || resolveDocumentNonce(request.nonce);
      startParallelAssetPreloads(options.preloadAssets, nonce);
      element.id = prefetched.sessionId;
      const session = prefetched.runtime.claim(prefetched.sessionId, element);
      if (session) {
        const onClaimerAbort = () => {
          prefetched.aborted = true;
          prefetched.aborter.abort(request.signal.reason);
        };
        if (request.signal.aborted) {
          onClaimerAbort();
        } else {
          request.signal.addEventListener('abort', onClaimerAbort, {
            once: true,
          });
          void prefetched.done
            .catch(() => {})
            .finally(() =>
              request.signal.removeEventListener('abort', onClaimerAbort),
            );
        }
        return {
          runtime: prefetched.runtime,
          session,
          done: prefetched.done,
          release: () => {
            request.signal.removeEventListener('abort', onClaimerAbort);
            prefetched.runtime.release(prefetched.sessionId, element);
          },
        };
      }
    } else {
      evictUnclaimedPrefetch(
        entries,
        prefetched,
        new Error('Bridge service prefetch expired.'),
      );
    }
  }

  const nonce = resolveDocumentNonce(request.nonce);
  startParallelAssetPreloads(options.preloadAssets, nonce);
  bridgeStreamBootstrap({ nonce });
  const runtime = window.__MF_BRIDGE_SSR__ as BridgeStreamBrowserRuntime;
  const renderId = `${instanceId}-mount-${++sequence}`;
  const sessionId = `${renderId}-receive-${++sequence}`;
  element.id = sessionId;
  runtime.expect(sessionId, true);
  const session = runtime.claim(sessionId, element)!;
  const identifierPrefix = bridgeIdentifierPrefix(renderId, 'mf-client');
  const done = (async () => {
    const result = await fetchBridgeService(
      {
        ...request,
        moduleName: options.moduleName,
        nonce,
        instanceId: renderId,
        identifierPrefix,
      },
      { ...options, url: endpoint.href },
    );
    const reader = result.messages.getReader();
    try {
      runtime.accept(sessionId, {
        type: 'meta',
        ...(result.mode ? { mode: result.mode } : {}),
        identifierPrefix,
        client: result.client,
        stylesheets: result.stylesheets,
        ...(result.hydration === 'progressive' || result.hydration === 'flight'
          ? { hydration: result.hydration }
          : {}),
      });
      while (true) {
        const next = await reader.read();
        if (next.done) break;
        if (request.signal.aborted) throw request.signal.reason;
        runtime.accept(sessionId, next.value);
      }
    } finally {
      reader.releaseLock();
    }
  })();
  // Observe independently of hydration. Late failures still recover the document.
  void done.catch((error) => {
    if (!request.signal.aborted)
      runtime.accept(sessionId, bridgeErrorFrame(error, String(error)));
  });
  return {
    runtime,
    session,
    done,
    release: () => runtime.release(sessionId, element),
  };
}
