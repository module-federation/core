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
  ) => Promise<{
    remoteSnapshot?: Snapshot;
    expose?: string;
  }>;
  services?: BridgeServices | (() => BridgeServices);
  serviceOrigin?: string;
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
      request.signal.throwIfAborted();
      const part = await reader.read();
      if (part.done) break;
      length += part.value.byteLength;
      if (length > DEFAULT_FRAME_BYTES)
        throw Error('Service body exceeds limit');
      chunks.push(decoder.decode(part.value, { stream: true }));
    }
    request.signal.throwIfAborted();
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

const reply = (status: number, message: string) =>
  new Response(message, {
    status,
    headers: { 'cache-control': 'no-store' },
  });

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

    const global =
      options.moduleInfo ??
      (!options.instance && !options.remotes
        ? (
            globalThis as {
              __FEDERATION__?: { moduleInfo?: SlimGlobalModuleInfo };
            }
          ).__FEDERATION__?.moduleInfo
        : undefined);
    const snapshots = (typeof global === 'function' ? global() : global) ?? {};
    const snapshotsByName = new Map<string, Snapshot>();
    for (const [key, snapshot] of Object.entries(snapshots)) {
      if (!hasServiceModules(snapshot)) continue;
      const name = key.split(':')[0];
      if (key === name || !snapshotsByName.has(name))
        snapshotsByName.set(name, snapshot);
      else if (!Object.hasOwn(snapshots, name))
        snapshotsByName.set(name, undefined);
    }
    const remotes = [
      ...(typeof options.remotes === 'function'
        ? options.remotes()
        : (options.remotes ?? [])),
      ...(options.instance?.options.remotes ?? []),
      ...Array.from(snapshotsByName.keys(), (name) => ({
        name,
        alias: undefined,
      })),
    ];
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

    let input;
    try {
      input = await readEnvelope(request);
      if (input.moduleName !== id && input.moduleName !== `${id}/@root`)
        throw Error('Module mismatch');
      if (!origins.includes(new URL(input.url).origin))
        throw Error('Page URL mismatch');
    } catch {
      request.signal.throwIfAborted();
      return reply(400, 'Invalid Service module or page URL');
    }

    try {
      const expose =
        id === match.name ? '.' : `./${id.slice(match.name.length + 1)}`;
      const resolved = options.resolveSnapshot
        ? await options.resolveSnapshot(id, match.remote)
        : options.instance
          ? (
              await options.instance.remoteHandler.getRemoteModuleAndOptions({
                id,
              })
            ).remoteMatchInfo
          : undefined;
      request.signal.throwIfAborted();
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
      )
        return reply(404, 'Service expose not found');
      const base = snapshot.serviceBaseUrl;
      // Validate the declared base/path even when overriding the deployment origin.
      const declared = getServiceUrl(base, meta.servicePath);
      const services =
        typeof options.services === 'function'
          ? options.services()
          : options.services;
      const policy = resolveBridgeServiceBinding(services, id, match.remote);
      const forwarded = selectBridgeServiceForwardHeaders(
        request.headers,
        [
          ...(Array.isArray(snapshot.serviceForwardHeaders)
            ? snapshot.serviceForwardHeaders
            : []),
          ...(policy.forwardHeaders ?? []),
        ],
        [
          ...(options.allowForwardHeaders ?? []),
          ...(policy.allowForwardHeaders ?? []),
        ],
      );
      const info = {
        ...input,
        moduleName: policy.moduleName,
        headers: forwarded,
        signal: request.signal,
      };
      const url = overrideBridgeServiceOrigin(
        declared,
        policy.serviceOrigin ?? serviceOrigin,
      );
      const customFetch = await policy.resolveFetch?.({
        id,
        remoteName: match.remote.name,
        expose: resolvedExpose,
        url,
        request: info,
      });
      request.signal.throwIfAborted();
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
      const upstream = await (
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
      if (
        upstream.type === 'opaqueredirect' ||
        (upstream.status >= 300 && upstream.status < 400)
      ) {
        void upstream.body?.cancel().catch(() => {});
        return reply(502, 'Service redirects are not allowed');
      }
      const type = upstream.headers
        .get('content-type')
        ?.split(';')[0]
        .trim()
        .toLowerCase();
      if (type !== CONTENT_TYPE && type !== 'text/x-component') {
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
      return new Response(upstream.body, {
        status: upstream.status,
        headers: responseHeaders,
      });
    } catch (error) {
      if (request.signal.aborted) throw request.signal.reason;
      return reply(502, 'Service request failed');
    }
  };
}
