import type { getInstance } from '@module-federation/enhanced/runtime';
import {
  getDataFetchInfo,
  getDataFetchItem,
  getDataFetchMap,
  getDataFetchMapKey,
  initDataFetchMap,
} from '../utils';
import logger from '../logger';
import { helpers } from '@module-federation/enhanced/runtime';
import {
  getServiceUrl,
  isStaticResourcesEqual,
  type ModuleInfo,
} from '@module-federation/sdk';
import { MF_DATA_FETCH_STATUS, MF_DATA_FETCH_TYPE } from '../constant';
import {
  collectBrowserServicePreloadAssets,
  resolveBrowserService,
  type BrowserServicePreloadAssets,
  type BrowserServiceRequest,
} from '../../service/config';
import { bridgeIdentifierPrefix } from '../../ssr-stream/identity';
import type { BridgeSSRRequest } from '../../types';
import type { DataFetchParams } from '../types';

const EARLY_SERVICE_PREFETCH_KEY = '__MF_BRIDGE_PREFETCH__';
const SERVICE_PREFETCH_HOOK_KEY = Symbol.for(
  'module-federation/bridge-service-prefetch',
);
const DEFAULT_SERVICE_PREFETCH_TTL_MS = 15_000;

function normalizeBaseKey(raw?: string): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed === '/') return '/';
  return (trimmed.startsWith('/') ? trimmed : `/${trimmed}`).replace(
    /\/+$/,
    '',
  );
}

function stableJson(value: unknown): string {
  if (Array.isArray(value))
    return `[${value.map((v) => stableJson(v) ?? 'null').join(',')}]`;
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const entries = Object.keys(record)
      .sort()
      .filter((k) => record[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${stableJson(record[k])}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value);
}

function normalizeHeadersKey(headers?: Record<string, string>): string {
  if (!headers) return '';
  const map: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    if (v !== undefined) map[k.toLowerCase()] = String(v);
  }
  return stableJson(map);
}

function buildQueuedServiceIdentity(
  endpointHref: string,
  moduleName: string,
  pageUrl: string,
  credentials: RequestCredentials | undefined,
  headers: Record<string, string> | undefined,
  request: {
    basename?: string;
    memoryRoute?: BridgeSSRRequest['memoryRoute'];
    props?: Record<string, unknown>;
  },
): string {
  const parsed = new URL(pageUrl, window.location.href);
  return JSON.stringify([
    endpointHref,
    moduleName,
    `${parsed.origin}${parsed.pathname}${parsed.search}`,
    normalizeBaseKey(request.basename),
    request.memoryRoute ? stableJson(request.memoryRoute) : '',
    stableJson(request.props ?? {}),
    credentials ?? 'same-origin',
    normalizeHeadersKey(headers),
  ]);
}

function emitServicePreloadLinks(
  preload: BrowserServicePreloadAssets | undefined,
  nonce: string | undefined,
): void {
  if (!preload || typeof document === 'undefined' || !document.head) return;
  const hasTag = (tag: 'link' | 'script', attr: 'href' | 'src', url: string) =>
    Array.from(document.getElementsByTagName(tag)).some((el) => {
      const existing = el.getAttribute(attr);
      return Boolean(existing && isStaticResourcesEqual(existing, url));
    });
  const emit = (
    href: string,
    rel: 'preload' | 'modulepreload',
    asType?: 'script' | 'style',
  ) => {
    if (!href || hasTag('link', 'href', href)) return;
    if (asType !== 'style' && hasTag('script', 'src', href)) return;
    const link = document.createElement('link');
    link.rel = rel;
    if (asType) link.as = asType;
    link.href = href;
    if (nonce) link.nonce = nonce;
    link.onerror = () => link.remove();
    document.head.appendChild(link);
  };
  for (const href of preload.styles || []) emit(href, 'preload', 'style');
  for (const href of preload.scripts || []) emit(href, 'preload', 'script');
  for (const href of preload.moduleScripts || []) emit(href, 'modulepreload');
}

function cloneSerializable<T>(value: T): T {
  if (value === undefined) return value;
  return JSON.parse(
    JSON.stringify(value, (_key, item) => {
      if (
        typeof item === 'function' ||
        typeof item === 'symbol' ||
        typeof item === 'bigint' ||
        (typeof item === 'number' && !Number.isFinite(item))
      ) {
        throw Error('Service props must be JSON serializable.');
      }
      return item;
    }),
  ) as T;
}

function queueEarlyServicePrefetch(
  service: BrowserServiceRequest,
  preloadAssets: BrowserServicePreloadAssets | undefined,
  signal: AbortSignal | undefined,
  request: {
    url: string;
    basename?: string;
    memoryRoute?: BridgeSSRRequest['memoryRoute'];
    props?: Record<string, unknown>;
  },
): { done: Promise<void>; abort: (reason?: unknown) => void } | undefined {
  const win = window as unknown as Record<string, any>;
  if (signal?.aborted) return undefined;
  if (typeof (service.fetch || window.fetch) !== 'function') return undefined;
  const timeoutMs = service.timeoutMs ?? 30_000;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) return undefined;

  let endpoint: URL;
  try {
    endpoint = new URL(service.url, window.location.href);
  } catch {
    return undefined;
  }
  if (service.direct === false && endpoint.origin !== window.location.origin) {
    return undefined;
  }

  const rawNonce = (
    typeof document !== 'undefined'
      ? document.querySelector<HTMLScriptElement>('script[nonce]')
      : null
  )?.nonce;
  const nonce = rawNonce && rawNonce !== 'undefined' ? rawNonce : undefined;
  emitServicePreloadLinks(preloadAssets, nonce);

  const pageUrl = new URL(request.url, window.location.href).href;
  const props = cloneSerializable(request.props ?? {});
  const memoryRoute = cloneSerializable(request.memoryRoute);
  const headers =
    service.headers !== undefined ? { ...service.headers } : undefined;
  const snapshotRequest = {
    url: pageUrl,
    ...(request.basename !== undefined ? { basename: request.basename } : {}),
    ...(memoryRoute !== undefined ? { memoryRoute } : {}),
    ...(nonce ? { nonce } : {}),
    props,
  };
  const identity = buildQueuedServiceIdentity(
    endpoint.href,
    service.moduleName,
    pageUrl,
    service.credentials,
    headers,
    snapshotRequest,
  );
  const queue: any[] = (win[EARLY_SERVICE_PREFETCH_KEY] ||= []);
  const now = Date.now();
  const makeHandle = (record: any) => ({
    done: Promise.resolve(record.response).then(
      () => undefined,
      () => undefined,
    ),
    abort(reason?: unknown) {
      const idx = queue.indexOf(record);
      if (idx !== -1) queue.splice(idx, 1);
      if (typeof record.detach === 'function') {
        record.detach();
      } else {
        clearTimeout(record.timer);
      }
      if (!record.controller.signal.aborted) {
        record.controller.abort(reason);
      }
    },
  });

  for (const existing of queue) {
    if (
      !existing ||
      existing.controller?.signal?.aborted ||
      (existing.fetch ?? undefined) !== (service.fetch ?? undefined)
    ) {
      continue;
    }
    const existingTtl =
      typeof existing.ttlMs === 'number' && existing.ttlMs > 0
        ? existing.ttlMs
        : DEFAULT_SERVICE_PREFETCH_TTL_MS;
    if (existing.createdAt && now > existing.createdAt + existingTtl) continue;
    let existingIdentity: string | undefined =
      typeof existing.identity === 'string' ? existing.identity : undefined;
    if (!existingIdentity) {
      let existingEndpointHref: string;
      try {
        existingEndpointHref = new URL(existing.url, window.location.href).href;
      } catch {
        continue;
      }
      existingIdentity = buildQueuedServiceIdentity(
        existingEndpointHref,
        existing.moduleName,
        existing.request?.url || window.location.href,
        existing.credentials,
        existing.headers,
        existing.request || {},
      );
    }
    if (existingIdentity === identity) {
      return makeHandle(existing);
    }
  }

  const seq = (win.__MF_BRIDGE_PREFETCH_SEQ__ =
    (win.__MF_BRIDGE_PREFETCH_SEQ__ || 0) + 1);
  const renderId = `mf-early-${seq}`;
  const identifierPrefix = bridgeIdentifierPrefix(renderId, 'mf-client');
  const controller = new AbortController();

  const fetchInit: RequestInit = {
    method: 'POST',
    ...(service.credentials !== undefined
      ? { credentials: service.credentials }
      : {}),
    headers: {
      ...headers,
      'content-type': 'application/json',
      accept: 'application/x-ndjson',
      'x-mf-bridge-buffer-bytes': '4194304',
    },
    redirect: 'manual',
    signal: controller.signal,
    body: JSON.stringify({
      protocol: 'module-federation/bridge-ssr/producer/v1',
      request: {
        instanceId: renderId,
        identifierPrefix,
        ...snapshotRequest,
        moduleName: service.moduleName,
      },
    }),
  };
  const rawResponse = service.fetch
    ? service.fetch(endpoint.href, fetchInit)
    : window.fetch(endpoint.href, fetchInit);

  let detachSignal: (() => void) | undefined;
  let cancelProbe: (() => void) | undefined;
  let timeoutTimer: ReturnType<typeof setTimeout> | undefined;

  const record: any = {
    url: endpoint.href,
    moduleName: service.moduleName,
    direct: Boolean(service.direct),
    ...(service.timeoutMs !== undefined
      ? { timeoutMs: service.timeoutMs }
      : {}),
    ...(service.credentials !== undefined
      ? { credentials: service.credentials }
      : {}),
    ...(headers !== undefined ? { headers } : {}),
    ...(service.fetch !== undefined ? { fetch: service.fetch } : {}),
    ...(signal ? { signal } : {}),
    identity,
    ttlMs: DEFAULT_SERVICE_PREFETCH_TTL_MS,
    createdAt: now,
    renderId,
    identifierPrefix,
    request: snapshotRequest,
    controller,
  };
  const detach = () => {
    clearTimeout(record.timer);
    clearTimeout(timeoutTimer);
    timeoutTimer = undefined;
    detachSignal?.();
    detachSignal = undefined;
    cancelProbe?.();
    cancelProbe = undefined;
  };
  record.detach = detach;
  const evict = () => {
    const idx = queue.indexOf(record);
    if (idx !== -1) queue.splice(idx, 1);
    detach();
  };
  record.timer = setTimeout(() => {
    evict();
    if (!controller.signal.aborted) controller.abort();
  }, DEFAULT_SERVICE_PREFETCH_TTL_MS);
  timeoutTimer = setTimeout(() => {
    evict();
    if (!controller.signal.aborted) {
      controller.abort(new Error('Bridge service request timed out.'));
    }
  }, timeoutMs);

  const wrappedResponse = rawResponse.then(
    (res) => {
      if (record.adopted) return res;
      const contentType = res?.headers?.get?.('content-type');
      if (
        !res ||
        res.type === 'opaqueredirect' ||
        (typeof res.status === 'number' ? res.status !== 200 : !res.ok) ||
        (typeof contentType === 'string' &&
          !contentType.startsWith('application/x-ndjson'))
      ) {
        evict();
        void res?.body?.cancel?.().catch?.(() => {});
        return res;
      }
      if (!res.body || typeof res.body.tee !== 'function') {
        clearTimeout(timeoutTimer);
        timeoutTimer = undefined;
        record.transferComplete = true;
        return res;
      }
      const [probe, body] = res.body.tee();
      const reader = probe.getReader();
      cancelProbe = () => {
        void reader.cancel().catch(() => {});
      };
      let bufferedBytes = 0;
      void (async () => {
        try {
          while (!record.adopted && !controller.signal.aborted) {
            const next = await reader.read();
            if (record.adopted || controller.signal.aborted) break;
            if (next.done) {
              clearTimeout(timeoutTimer);
              timeoutTimer = undefined;
              record.transferComplete = true;
              break;
            }
            bufferedBytes += next.value?.byteLength ?? 0;
            if (bufferedBytes > 4194304) {
              evict();
              if (!controller.signal.aborted) {
                controller.abort(
                  new Error('Bridge service buffer limit exceeded.'),
                );
              }
              break;
            }
          }
        } catch {
          if (!record.adopted) {
            evict();
            if (!controller.signal.aborted) controller.abort();
          }
        } finally {
          cancelProbe = undefined;
          try {
            reader.releaseLock();
          } catch {}
        }
      })();
      return typeof Response === 'function'
        ? new Response(body, {
            status: res.status,
            statusText: res.statusText,
            headers: res.headers,
          })
        : ({ ...res, body } as Response);
    },
    (err) => {
      if (!record.adopted) evict();
      throw err;
    },
  );
  wrappedResponse.catch(() => {});
  record.response = wrappedResponse;

  if (signal) {
    const onAbort = () => {
      evict();
      if (!controller.signal.aborted) {
        controller.abort(signal.reason);
      }
    };
    if (signal.aborted) {
      onAbort();
      return undefined;
    }
    detachSignal = () => signal.removeEventListener('abort', onAbort);
    // Keep listening past response headers so aborting during body streaming
    // cancels the underlying transfer and evicts the record until adopted.
    signal.addEventListener('abort', onAbort, { once: true });
  }
  queue.push(record);
  return makeHandle(record);
}

export type PrefetchOptions = {
  id: string;
  instance: ReturnType<typeof getInstance>;
  dataFetchParams?: Partial<DataFetchParams>;
  /**
   * Preload target expose sync JS & CSS assets in parallel.
   * @default true
   */
  preloadComponentResource?: boolean;
  /**
   * Target navigation URL forwarded to `fetchData(params, ctx)` as `ctx.url`
   * (and to Service App SSR prefetch requests as `request.url`).
   * Defaults to `window.location.href` when omitted (e.g. initial-load prefetch).
   */
  url?: string;
  /**
   * Host mount basename prefix (e.g. `'/shop'`) forwarded to `fetchData(params, ctx)`
   * and to Service App SSR prefetch requests so the stream claim key matches `<ReactRemote />`.
   */
  basename?: string;
  /** Optional business props forwarded to Service App SSR prefetch requests (must match `<ReactRemote props={...} />`). */
  props?: Record<string, unknown>;
  /** Optional memory route configuration forwarded to Service App SSR prefetch requests. */
  memoryRoute?: BridgeSSRRequest['memoryRoute'];
  /** Skip Service App streaming SSR prefetch and fall back to client asset/data prefetching. */
  noSSR?: boolean;
  /** Optional AbortSignal forwarded to Service App SSR prefetch requests. */
  signal?: AbortSignal;
};

function normalizeExposeKey(expose: string): string {
  if (!expose || expose === '.' || expose === './') return '.';
  return expose.startsWith('./') ? expose : `./${expose.replace(/^\/+/, '')}`;
}

function getCandidateDataExposes(expose: string, isBrowser: boolean): string[] {
  const normalized = normalizeExposeKey(expose);
  const serverExpose = normalized === '.' ? './data' : `${normalized}.data`;
  const clientExpose = `${serverExpose}.client`;
  return isBrowser ? [clientExpose, serverExpose] : [serverExpose];
}

function inspectSnapshotForDataExpose(
  remoteSnapshot: unknown,
  expose: string,
  isBrowser: boolean,
): {
  hasModuleList: boolean;
  target?: Record<string, any>;
  dataExpose?: string;
  isBridge: boolean;
} {
  if (
    !remoteSnapshot ||
    typeof remoteSnapshot !== 'object' ||
    !('modules' in remoteSnapshot) ||
    !Array.isArray((remoteSnapshot as { modules?: unknown }).modules)
  ) {
    return { hasModuleList: false, isBridge: false };
  }
  const modules = (remoteSnapshot as { modules: Array<Record<string, any>> })
    .modules;
  const normalized = normalizeExposeKey(expose);
  const target = modules.find(
    (m) =>
      normalizeExposeKey(String(m?.modulePath || m?.moduleName || '')) ===
      normalized,
  );
  const isBridge = target?.render === 'bridge';
  const candidates = getCandidateDataExposes(expose, isBrowser);
  for (const candidate of candidates) {
    const matched = modules.find(
      (m) =>
        normalizeExposeKey(String(m?.modulePath || m?.moduleName || '')) ===
        candidate,
    );
    if (matched) {
      return { hasModuleList: true, target, dataExpose: candidate, isBridge };
    }
  }
  return { hasModuleList: true, target, isBridge };
}

export async function prefetch(options: PrefetchOptions) {
  const { instance, id, dataFetchParams } = options;
  const preloadComponentResource = options.preloadComponentResource !== false;

  if (!id) {
    logger.error('id is required for prefetch!');
    return;
  }
  if (!instance) {
    logger.error('instance is required for prefetch!');
    return;
  }
  const matchedRemoteInfo = helpers.utils.matchRemoteWithNameAndExpose(
    instance.options.remotes,
    id,
  );
  if (!matchedRemoteInfo) {
    logger.error(`Can not found '${id}' in instance.options.remotes!`);
    return;
  }
  const { remote, expose } = matchedRemoteInfo;
  const { remoteSnapshot, globalSnapshot } =
    await instance.snapshotHandler.loadRemoteSnapshotInfo({
      moduleInfo: remote,
      id,
    });

  const isBrowser = typeof window !== 'undefined';
  const resolvedUrl =
    options.url ||
    (isBrowser && window.location?.href ? window.location.href : undefined);
  const snapshotMatch = inspectSnapshotForDataExpose(
    remoteSnapshot,
    expose,
    isBrowser,
  );
  const targetMetadata = snapshotMatch.target;
  const hasServicePath = Boolean(
    targetMetadata &&
    Object.prototype.hasOwnProperty.call(targetMetadata, 'servicePath'),
  );
  const isCsrBypass = (() => {
    if (!isBrowser || !resolvedUrl) return false;
    try {
      return Boolean(
        new URL(resolvedUrl, window.location?.href).searchParams.get('csr'),
      );
    } catch {
      return false;
    }
  })();

  // Mirror `<ReactRemote />`: when the expose advertises `servicePath`, start the
  // streaming Service SSR/RSC POST prefetch (with parallel client asset preload)
  // so mounting `<ReactRemote />` automatically claims the buffered stream.
  if (isBrowser && hasServicePath && !options.noSSR && !isCsrBypass) {
    const snapshotObj = remoteSnapshot as
      | (ModuleInfo & { serviceBaseUrl?: string })
      | undefined;
    const resolvedService = resolveBrowserService(instance, id, {
      directUrl:
        typeof targetMetadata?.servicePath === 'string'
          ? getServiceUrl(
              snapshotObj?.serviceBaseUrl,
              targetMetadata.servicePath,
            )
          : undefined,
    });
    if (!resolvedService) {
      return;
    }
    const preloadAssets = preloadComponentResource
      ? collectBrowserServicePreloadAssets(snapshotObj, targetMetadata)
      : undefined;
    const serviceRequest = {
      url: resolvedUrl || window.location.href,
      ...(options.basename !== undefined ? { basename: options.basename } : {}),
      ...(options.memoryRoute !== undefined
        ? { memoryRoute: options.memoryRoute }
        : {}),
      ...(options.props !== undefined ? { props: options.props } : {}),
    };
    // Reuse the full `prefetchBridgeService` when `service/browser` is already loaded
    // (preserving dedupe with already-adopted sessions); otherwise queue a lightweight
    // raw `fetch` record onto `window.__MF_BRIDGE_PREFETCH__` without pulling the ~30 kB
    // streaming DOM runtime into `bridge-react/prefetch` or `mf-early-runtime.js`.
    const loadedPrefetch = (globalThis as Record<PropertyKey, unknown>)[
      SERVICE_PREFETCH_HOOK_KEY
    ] as ((opts: Record<string, unknown>) => unknown) | undefined;
    if (typeof loadedPrefetch === 'function') {
      return loadedPrefetch({
        ...resolvedService,
        ...(preloadAssets ? { preloadAssets } : {}),
        ...(options.signal ? { signal: options.signal } : {}),
        request: serviceRequest,
      });
    }
    return queueEarlyServicePrefetch(
      resolvedService,
      preloadAssets,
      options.signal,
      serviceRequest,
    );
  }

  if (preloadComponentResource) {
    const remoteInfo = helpers.utils.getRemoteInfo(remote);

    Promise.resolve(
      instance.remoteHandler.hooks.lifecycle.generatePreloadAssets.emit({
        origin: instance,
        preloadOptions: {
          remote,
          preloadConfig: {
            nameOrAlias: remote.name,
            exposes: [expose],
          },
        },
        remote,
        remoteInfo,
        globalSnapshot,
        remoteSnapshot,
      }),
    ).then((assets) => {
      if (assets) {
        helpers.utils.preloadAssets(remoteInfo, instance, assets);
      }
    });
  }

  const prefetchContext = {
    isPrefetch: true as const,
    ...(resolvedUrl ? { url: resolvedUrl } : {}),
    ...(options.basename !== undefined ? { basename: options.basename } : {}),
  };

  initDataFetchMap();
  const dataFetchMap = getDataFetchMap();
  const dataFetchInfo = getDataFetchInfo({
    name: remote.name,
    alias: remote.alias,
    id,
    remoteSnapshot,
  });
  const dataFetchMapKey = getDataFetchMapKey(
    dataFetchInfo,
    {
      name: instance.name,
      version: instance.options.version,
    },
    dataFetchParams as DataFetchParams | undefined,
  );

  // Fast path: load remoteEntry via `module.getEntry()` WITHOUT calling `init(shareScope)`
  // and invoke `<expose>.data(.client)` directly so prefetch works before any component renders
  // and works for both Bridge apps (`render: 'bridge'`) and React components.
  const remoteHandler = instance.remoteHandler as unknown as
    | {
        getRemoteModuleAndOptions?: (opts: { id: string }) => Promise<{
          module: {
            getEntry: (expose?: string) => Promise<{
              get?: (expose: string) => unknown;
            }>;
          };
        }>;
      }
    | undefined;

  if (typeof remoteHandler?.getRemoteModuleAndOptions === 'function') {
    if (!snapshotMatch.hasModuleList || snapshotMatch.dataExpose) {
      const candidates = snapshotMatch.dataExpose
        ? [snapshotMatch.dataExpose]
        : getCandidateDataExposes(expose, isBrowser);
      try {
        const { module } = await remoteHandler.getRemoteModuleAndOptions({
          id,
        });
        const remoteEntryExports = await module.getEntry(candidates[0]);
        if (
          remoteEntryExports &&
          typeof remoteEntryExports.get === 'function'
        ) {
          for (const dataExpose of candidates) {
            try {
              const factory = await remoteEntryExports.get(dataExpose);
              const mod = (
                typeof factory === 'function' ? await factory() : factory
              ) as { fetchData?: (...args: any[]) => unknown } | undefined;
              if (mod && typeof mod.fetchData === 'function') {
                const callParams =
                  !snapshotMatch.isBridge && dataFetchMapKey
                    ? {
                        ...dataFetchParams,
                        _id: dataFetchMapKey,
                        isDowngrade: false,
                      }
                    : dataFetchParams
                      ? { ...dataFetchParams }
                      : undefined;
                const dataPromise = Promise.resolve().then(() =>
                  mod.fetchData!(callParams, prefetchContext),
                );
                dataPromise.catch(() => {});

                // For non-bridge React components, also seed the in-flight promise slot
                // so mounting `<LazyComponent />` reuses the exact prefetched promise.
                if (
                  !snapshotMatch.isBridge &&
                  dataFetchMap &&
                  dataFetchMapKey &&
                  !dataFetchMap[dataFetchMapKey]?.[1]?.[0]
                ) {
                  const existingItem =
                    dataFetchMap[dataFetchMapKey] ||
                    getDataFetchItem(dataFetchMapKey);
                  const getterTuple = existingItem?.[0] || [
                    async () => mod.fetchData as any,
                    MF_DATA_FETCH_TYPE.FETCH_CLIENT,
                    Promise.resolve(mod.fetchData as any),
                  ];
                  dataFetchMap[dataFetchMapKey] = [
                    getterTuple,
                    [dataPromise],
                    MF_DATA_FETCH_STATUS.LOADING,
                  ];
                  dataPromise.then(
                    () => {
                      if (dataFetchMap[dataFetchMapKey]) {
                        dataFetchMap[dataFetchMapKey][2] =
                          MF_DATA_FETCH_STATUS.LOADED;
                      }
                    },
                    () => {
                      if (dataFetchMap[dataFetchMapKey]) {
                        dataFetchMap[dataFetchMapKey][1] = undefined;
                        dataFetchMap[dataFetchMapKey][2] =
                          MF_DATA_FETCH_STATUS.AWAIT;
                      }
                    },
                  );
                }
                return dataPromise;
              }
            } catch {
              // try next candidate expose
            }
          }
        }
      } catch {
        // fallback to legacy dataFetchMap path below if getEntry isn't mocked/available
      }
    }
  }

  if (!dataFetchMap || !dataFetchMapKey) {
    return;
  }

  const dataFetchItem =
    dataFetchMap[dataFetchMapKey] || getDataFetchItem(dataFetchMapKey);
  if (!dataFetchItem) {
    return;
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const [getDataFetchGetter, _type, getDataFetchPromise] = dataFetchItem[0];

  let _getDataFetchPromise = getDataFetchPromise;
  if (!getDataFetchPromise) {
    if (!getDataFetchGetter) {
      return;
    }
    _getDataFetchPromise = getDataFetchGetter();
  }

  const dataPromise = _getDataFetchPromise!.then((dataFetchFn) => {
    return (dataFetchFn as (...args: any[]) => Promise<unknown>)(
      {
        ...dataFetchParams,
        _id: dataFetchMapKey,
        isDowngrade: false,
      },
      prefetchContext,
    );
  });
  dataPromise.catch(() => {});
  return dataPromise;
}
