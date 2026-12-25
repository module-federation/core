import type { ModuleFederation } from '@module-federation/enhanced/runtime';
import {
  getServiceUrl,
  type SlimProviderModuleInfo,
  type SlimGlobalModuleInfo,
} from '@module-federation/sdk';
import { httpOrigin, overrideBridgeServiceOrigin } from './service-origin';
import { selectBridgeServiceForwardHeaders } from './forward-headers';
import { resolveBridgeServiceBinding, type BridgeServices } from './config';
import {
  BRIDGE_PRODUCER_PROTOCOL,
  BUFFER_HEADER,
  CONTENT_TYPE,
  DEFAULT_FRAME_BYTES,
  getAbortReason,
  throwIfAborted,
  validateServiceRequest,
} from './protocol';

type ServiceProxyRemote = { name: string; alias?: string };
type Snapshot = SlimGlobalModuleInfo[string];
function hasServiceModules(
  snapshot: Snapshot,
): snapshot is SlimProviderModuleInfo & {
  modules: NonNullable<SlimProviderModuleInfo['modules']>;
} {
  return Boolean(
    snapshot && 'modules' in snapshot && Array.isArray(snapshot.modules),
  );
}

export interface BridgeServiceProxyOptions {
  basePath?: string;
  publicOrigin?: string;
  trustedOrigins?: readonly string[];
  /** Enable only behind a proxy that overwrites these headers. */
  trustForwardedHeaders?: boolean;
  allowForwardHeaders?: readonly string[];
  instance?: ModuleFederation;
  moduleInfo?: SlimGlobalModuleInfo | (() => SlimGlobalModuleInfo);
  remotes?:
    | readonly ServiceProxyRemote[]
    | (() => readonly ServiceProxyRemote[]);
  /** Optional server-side discovery for the registered remotes, not a URL supplied by a client. */
  resolveSnapshot?: (
    id: string,
    remote: ServiceProxyRemote,
    context: { signal: AbortSignal },
  ) => Promise<{
    remoteSnapshot?: Snapshot;
    expose?: string;
  }>;
  services?: BridgeServices | (() => BridgeServices);
  serviceOrigin?: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

function parseRoute(pathname: string, prefix: string): string {
  const decoded = decodeURIComponent(pathname.slice(prefix.length));
  const parts = decoded.replace(/^\//, '').split('/');
  if (
    !decoded ||
    /[%\\?#:\s\u0000-\u001f\u007f]/.test(decoded) ||
    parts.some((part) => !part || part === '.' || part === '..')
  )
    throw Error('Invalid Service path');
  return decoded.replace(/\/@root$/, '');
}

async function readEnvelope(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) throw Error('Missing Service body');
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const chunks: string[] = [];
  const abort = () => void reader.cancel(request.signal.reason).catch(() => {});
  request.signal.addEventListener('abort', abort, { once: true });
  try {
    let length = 0;
    while (true) {
      throwIfAborted(request.signal);
      const part = await reader.read();
      if (part.done) break;
      length += part.value.byteLength;
      if (length > DEFAULT_FRAME_BYTES)
        throw Error('Service body exceeds limit');
      chunks.push(decoder.decode(part.value, { stream: true }));
    }
    throwIfAborted(request.signal);
    const input = JSON.parse(chunks.join('') + decoder.decode());
    if (input?.protocol !== BRIDGE_PRODUCER_PROTOCOL)
      throw Error('Invalid Service protocol');
    validateServiceRequest(input.request);
    return input.request;
  } catch (error) {
    void reader.cancel(error).catch(() => {});
    throw error;
  } finally {
    request.signal.removeEventListener('abort', abort);
    reader.releaseLock();
  }
}

const DEFAULT_PROXY_TIMEOUT_MS = 30_000;

const reply = (status: number, message: string) =>
  new Response(message, {
    status,
    headers: { 'cache-control': 'no-store' },
  });

function raceWithSignal<T>(
  promise: Promise<T>,
  signal: AbortSignal,
  onLateResolve?: (value: T) => void,
): Promise<T> {
  if (signal.aborted) {
    void promise.then(
      (value) => onLateResolve?.(value),
      () => {},
    );
    return Promise.reject(signal.reason);
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      void promise.then(
        (value) => onLateResolve?.(value),
        () => {},
      );
      reject(signal.reason);
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        if (signal.aborted) {
          onLateResolve?.(value);
          reject(signal.reason);
        } else {
          resolve(value);
        }
      },
      (error) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

/** Same-origin, server-side Service ingress. Only the bounded JSON request is parsed;
 * upstream NDJSON / Flight bytes are passed through without decoding or buffering. */
export function createBridgeServiceProxyHandler(
  options: BridgeServiceProxyOptions = {},
): (request: Request) => Promise<Response> {
  const prefix = `/${(options.basePath ?? '/_modern/mf/service').replace(/^\/+|\/+$/g, '')}/`;
  const publicOrigin = options.publicOrigin && httpOrigin(options.publicOrigin);
  const trustedOrigins = (options.trustedOrigins ?? []).map(httpOrigin);
  const serviceOrigin =
    options.serviceOrigin && httpOrigin(options.serviceOrigin);
  return async (request) => {
    const url = new URL(request.url);
    if (!url.pathname.startsWith(prefix))
      return reply(404, 'Service route not found');
    if (request.method !== 'POST') return reply(405, 'Method not allowed');
    let id: string;
    try {
      id = parseRoute(url.pathname, prefix);
    } catch {
      return reply(400, 'Invalid Service path');
    }
    let origins: string[];
    try {
      const proto =
        options.trustForwardedHeaders &&
        request.headers.get('x-forwarded-proto');
      const host =
        options.trustForwardedHeaders &&
        (request.headers.get('x-forwarded-host') ||
          request.headers.get('host'));
      origins = [
        publicOrigin ||
          (proto && host ? httpOrigin(`${proto}://${host}`) : url.origin),
        ...trustedOrigins,
      ];
      const origin = request.headers.get('origin');
      const referer = request.headers.get('referer');
      const site = request.headers.get('sec-fetch-site');
      if (
        site === 'cross-site' ||
        !(origin !== null
          ? origins.includes(origin)
          : referer !== null
            ? origins.includes(new URL(referer).origin)
            : site === 'same-origin')
      ) {
        return reply(403, 'Invalid Service request origin');
      }
    } catch {
      return reply(403, 'Invalid Service request origin');
    }

    const remotes =
      options.remotes !== undefined
        ? typeof options.remotes === 'function'
          ? options.remotes()
          : options.remotes
        : options.instance
          ? options.instance.options.remotes
          : [];
    const match = remotes
      .flatMap((remote) =>
        [remote.name, remote.alias].flatMap((name) =>
          name && (id === name || id.startsWith(`${name}/`))
            ? [{ remote, name }]
            : [],
        ),
      )
      .sort((a, b) => b.name.length - a.name.length)[0];
    if (!match) return reply(400, 'Unconfigured Service remote');

    const snapshots =
      (typeof options.moduleInfo === 'function'
        ? options.moduleInfo()
        : options.moduleInfo) ?? {};
    const snapshotsByName = new Map<string, Snapshot>();
    for (const [key, snapshot] of Object.entries(snapshots)) {
      if (!hasServiceModules(snapshot)) continue;
      const name = key.split(':')[0];
      if (key === name || !snapshotsByName.has(name))
        snapshotsByName.set(name, snapshot);
      else if (!Object.hasOwn(snapshots, name))
        snapshotsByName.set(name, undefined);
    }

    let input;
    try {
      input = await readEnvelope(request);
      if (input.moduleName !== id && input.moduleName !== `${id}/@root`)
        throw Error('Module mismatch');
      if (!origins.includes(new URL(input.url).origin))
        throw Error('Page URL mismatch');
    } catch {
      throwIfAborted(request.signal);
      return reply(400, 'Invalid Service module or page URL');
    }

    let timer: ReturnType<typeof setTimeout> | undefined;
    let onClientAbort: (() => void) | undefined;
    let timedOut = false;
    const cleanup = () => {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      if (onClientAbort) {
        request.signal.removeEventListener('abort', onClientAbort);
        onClientAbort = undefined;
      }
    };

    try {
      const services =
        typeof options.services === 'function'
          ? options.services()
          : options.services;
      const policy = resolveBridgeServiceBinding(services, id, match.remote);
      const timeoutMs =
        policy.timeoutMs ?? options.timeoutMs ?? DEFAULT_PROXY_TIMEOUT_MS;
      if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
        throw Error('Service timeout must be positive');
      }
      const upstreamController = new AbortController();
      let activeStreamError: ((reason: unknown) => void) | undefined;
      onClientAbort = () => {
        cleanup();
        upstreamController.abort(request.signal.reason);
        activeStreamError?.(request.signal.reason);
      };
      request.signal.addEventListener('abort', onClientAbort, { once: true });
      if (request.signal.aborted) {
        onClientAbort();
        throw getAbortReason(request.signal);
      }
      timer = setTimeout(() => {
        timer = undefined;
        timedOut = true;
        const timeoutError = Error('Service request timed out');
        cleanup();
        upstreamController.abort(timeoutError);
        activeStreamError?.(timeoutError);
      }, timeoutMs);
      const upstreamSignal = upstreamController.signal;

      const expose =
        id === match.name ? '.' : `./${id.slice(match.name.length + 1)}`;
      const resolved = options.resolveSnapshot
        ? await raceWithSignal(
            Promise.resolve(
              options.resolveSnapshot(id, match.remote, {
                signal: upstreamSignal,
              }),
            ),
            upstreamSignal,
          )
        : options.instance
          ? (
              await raceWithSignal(
                Promise.resolve(
                  options.instance.remoteHandler.getRemoteModuleAndOptions({
                    id,
                    signal: upstreamSignal,
                  }),
                ),
                upstreamSignal,
              )
            ).remoteMatchInfo
          : undefined;
      throwIfAborted(upstreamSignal);
      const snapshot =
        resolved?.remoteSnapshot ?? snapshotsByName.get(match.remote.name);
      const resolvedExpose = resolved?.expose ?? expose;
      const meta =
        hasServiceModules(snapshot) &&
        snapshot.modules.find(
          (item) =>
            item.modulePath === resolvedExpose ||
            item.moduleName === resolvedExpose.replace(/^\.\//, ''),
        );
      if (
        !hasServiceModules(snapshot) ||
        !meta ||
        meta.render !== 'bridge' ||
        !meta.servicePath
      ) {
        cleanup();
        return reply(404, 'Service expose not found');
      }
      const base = snapshot.serviceBaseUrl;
      // Validate the declared base/path even when overriding the deployment origin.
      const declared = getServiceUrl(base, meta.servicePath);
      const allowedHeaders =
        policy.allowForwardHeaders !== undefined
          ? policy.allowForwardHeaders
          : options.allowForwardHeaders;
      const forwarded = selectBridgeServiceForwardHeaders(
        request.headers,
        [
          ...(Array.isArray(snapshot.serviceForwardHeaders)
            ? snapshot.serviceForwardHeaders
            : []),
          ...(policy.forwardHeaders ?? []),
        ],
        allowedHeaders,
      );
      const info = {
        ...input,
        moduleName: policy.moduleName,
        headers: forwarded,
        signal: upstreamSignal,
      };
      const url = overrideBridgeServiceOrigin(
        declared,
        policy.serviceOrigin ?? serviceOrigin,
      );
      const customFetch = policy.resolveFetch
        ? await raceWithSignal(
            Promise.resolve(
              policy.resolveFetch({
                id,
                remoteName: match.remote.name,
                expose: resolvedExpose,
                url,
                request: info,
              }),
            ),
            upstreamSignal,
          )
        : undefined;
      throwIfAborted(upstreamSignal);
      const { signal, ...body } = info;
      const headers = new Headers({
        ...forwarded,
        ...policy.serviceHeaders,
        'content-type': 'application/json',
        accept: CONTENT_TYPE,
      });
      const buffer = request.headers.get(BUFFER_HEADER);
      if (
        buffer &&
        /^[1-9]\d*$/.test(buffer) &&
        Number.isSafeInteger(Number(buffer))
      )
        headers.set(BUFFER_HEADER, buffer);
      const fetchPromise = (
        customFetch ??
        policy.fetch ??
        options.fetch ??
        fetch
      )(url, {
        method: 'POST',
        redirect: 'manual',
        signal,
        headers,
        body: JSON.stringify({
          protocol: BRIDGE_PRODUCER_PROTOCOL,
          request: body,
        }),
      });
      const upstream = await raceWithSignal(
        fetchPromise,
        upstreamSignal,
        (late) => {
          void late.body?.cancel(upstreamSignal.reason).catch(() => {});
        },
      );
      if (
        upstream.type === 'opaqueredirect' ||
        (upstream.status >= 300 && upstream.status < 400)
      ) {
        cleanup();
        void upstream.body?.cancel().catch(() => {});
        return reply(502, 'Service redirects are not allowed');
      }
      const type = upstream.headers
        .get('content-type')
        ?.split(';')[0]
        .trim()
        .toLowerCase();
      if (type !== CONTENT_TYPE && type !== 'text/x-component') {
        cleanup();
        void upstream.body?.cancel().catch(() => {});
        return reply(
          upstream.status >= 400 ? upstream.status : 502,
          'Service request failed',
        );
      }
      const responseHeaders = new Headers({
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      });
      const hop = upstream.headers
        .get('connection')
        ?.toLowerCase()
        .split(',')
        .map((value) => value.trim());
      for (const name of ['content-type', 'x-mf-bridge-cache', 'vary']) {
        const value = upstream.headers.get(name);
        if (value !== null && !hop?.includes(name))
          responseHeaders.set(name, value);
      }
      if (!upstream.body) {
        cleanup();
        return new Response(upstream.body, {
          status: upstream.status,
          headers: responseHeaders,
        });
      }
      if (request.signal.aborted) {
        cleanup();
        void upstream.body.cancel(request.signal.reason).catch(() => {});
        throw request.signal.reason;
      }
      if (timedOut) {
        cleanup();
        void upstream.body.cancel(upstreamSignal.reason).catch(() => {});
        return reply(504, 'Service request timed out');
      }
      const reader = upstream.body.getReader();
      let streamSettled = false;
      let streamController!: ReadableStreamDefaultController<Uint8Array>;
      const releaseReader = () => {
        try {
          reader.releaseLock();
        } catch {
          // Reader already released or has an active cancel/read.
        }
      };
      const failStream = (reason: unknown) => {
        if (streamSettled) return;
        streamSettled = true;
        activeStreamError = undefined;
        cleanup();
        try {
          streamController.error(reason);
        } catch {
          // Output stream already errored or closed.
        }
        void reader
          .cancel(reason)
          .catch(() => {})
          .finally(releaseReader);
      };
      activeStreamError = failStream;
      const proxiedBody = new ReadableStream<Uint8Array>({
        start(controller) {
          streamController = controller;
          if (upstreamSignal.aborted) {
            failStream(upstreamSignal.reason);
          }
        },
        async pull(controller) {
          if (streamSettled) return;
          try {
            const next = await reader.read();
            if (streamSettled) return;
            if (next.done) {
              streamSettled = true;
              activeStreamError = undefined;
              cleanup();
              releaseReader();
              controller.close();
              return;
            }
            controller.enqueue(next.value);
          } catch (error) {
            failStream(
              request.signal.aborted
                ? request.signal.reason
                : timedOut
                  ? upstreamSignal.reason
                  : error,
            );
          }
        },
        async cancel(reason) {
          if (streamSettled) return;
          streamSettled = true;
          activeStreamError = undefined;
          cleanup();
          upstreamController.abort(reason);
          try {
            await reader.cancel(reason);
          } catch {
            // Ignore upstream cancellation failures.
          } finally {
            releaseReader();
          }
        },
      });
      return new Response(proxiedBody, {
        status: upstream.status,
        headers: responseHeaders,
      });
    } catch {
      cleanup();
      if (request.signal.aborted) throw request.signal.reason;
      if (timedOut) return reply(504, 'Service request timed out');
      return reply(502, 'Service request failed');
    }
  };
}
