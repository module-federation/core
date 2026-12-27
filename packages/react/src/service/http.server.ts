import {
  BRIDGE_PRODUCER_PROTOCOL,
  createNormalizeBridgeSSR,
} from '../ssr-stream/producer.server';
import { channel } from '../ssr-stream/message-channel.server';
import type { BridgeServerPlatform } from '../ssr-stream/platform';
import { edgePlatform } from '../ssr-stream/platform.edge';
import type {
  BridgeSSRRequest,
  BridgeSSRResult,
  BridgeSSRMessage,
  BridgeSSRMessageResult,
} from '../types';
import {
  compileBridgeServiceHeaderMatcher,
  createBridgeServiceCacheForPlatform,
  normalizeBridgeServiceHeaderPatterns,
  type BridgeServiceCacheOptions,
} from './cache.server';
import {
  CONTENT_TYPE,
  DEFAULT_BUFFER_BYTES,
  BUFFER_HEADER,
  assertSerializedMessageField,
  createBridgeMessageSequenceValidator,
  error,
  deferred,
  limits,
  requiredSerializedMessageField,
  throwIfAborted,
  validateStylesheets,
  validateServiceRequest,
  type Frame,
} from './protocol';
import { getHttpErrorStatus } from '../ssr-stream/protocol';

export type { BridgeServiceCacheOptions } from './cache.server';

export type BridgeServiceCorsOptions = boolean | string | string[];

export interface BridgeServiceAuthorizeResult {
  /** Optional tenant / role / permission partition key mixed into the render cache key. */
  cacheScope?: string;
}

export type BridgeServiceAuthorizeOutcome =
  | void
  | Response
  | BridgeServiceAuthorizeResult;

export interface BridgeServiceHandlerOptions {
  buildVersion: string | ((requested: string) => string | Promise<string>);
  onError?: (error: Error) => void;
  authorize?: (
    request: Request,
  ) => BridgeServiceAuthorizeOutcome | Promise<BridgeServiceAuthorizeOutcome>;
  /**
   * Optional CORS policy for pure static CSR hosts using `direct: true`:
   * - `true`: allow any origin (`Access-Control-Allow-Origin: *`)
   * - `string` or `string[]`: allow only the listed HTTP(S) origins (`Vary: Origin`)
   * Disabled (`false` / `undefined`) by default; same-origin server ingress is recommended when a Host server exists.
   */
  cors?: BridgeServiceCorsOptions;
  /**
   * Optional case-insensitive allowlist of outer HTTP request headers (exact names,
   * prefix wildcards ending with `'*'`, or a predicate function) merged into
   * `BridgeSSRRequest.headers` when missing from the POST JSON body.
   */
  forwardHeaders?: readonly string[] | ((name: string) => boolean);
  /** Validate deployment-specific module and page constraints before cache lookup. */
  validate?: (
    info: BridgeSSRRequest,
    request: Request,
  ) => void | Response | Promise<void | Response>;
  render(
    info: BridgeSSRRequest,
  ): Promise<BridgeSSRResult | BridgeSSRMessageResult>;
  /** Forward HTTP failures from a transparent ingress before a result exists. */
  forwardHttpErrors?: boolean;
  /** Reuse completed renders for identical inputs within this handler. */
  cache?: BridgeServiceCacheOptions;
  maxFrameBytes?: number;
  maxBufferedBytes?: number;
}

function normalizeCorsAllowlist(
  cors: BridgeServiceCorsOptions | undefined,
): '*' | Set<string> | undefined {
  if (!cors) return undefined;
  if (cors === true) return '*';
  const rawList = Array.isArray(cors) ? cors : [cors];
  if (!rawList.length) return undefined;
  const origins = new Set<string>();
  for (const entry of rawList) {
    if (entry === '*') return '*';
    let parsed: URL;
    try {
      parsed = new URL(entry);
    } catch {
      throw new Error(`Invalid Bridge service CORS origin '${entry}'.`);
    }
    if (
      !['http:', 'https:'].includes(parsed.protocol) ||
      parsed.origin !== entry
    ) {
      throw new Error(
        `Bridge service CORS origin '${entry}' must be an HTTP(S) origin without a path.`,
      );
    }
    origins.add(parsed.origin);
  }
  return origins;
}

function evaluateCorsRequest(
  request: Request,
  policy: '*' | Set<string> | undefined,
):
  | { allowed: true; headers: Record<string, string> }
  | { allowed: false; headers: Record<string, string> } {
  if (!policy) return { allowed: true, headers: {} };
  if (policy === '*') {
    return {
      allowed: true,
      headers: {
        'access-control-allow-origin': '*',
        'access-control-expose-headers': 'x-mf-bridge-cache',
      },
    };
  }
  const requestOrigin = request.headers.get('origin');
  if (!requestOrigin) {
    // Non-browser server-to-server requests do not send an Origin header.
    return { allowed: true, headers: { vary: 'Origin' } };
  }
  if (!policy.has(requestOrigin)) {
    return { allowed: false, headers: { vary: 'Origin' } };
  }
  return {
    allowed: true,
    headers: {
      'access-control-allow-origin': requestOrigin,
      'access-control-allow-credentials': 'true',
      'access-control-expose-headers': 'x-mf-bridge-cache',
      vary: 'Origin',
    },
  };
}

const VALID_HEADER_TOKEN_LIST_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z,\s]+$/;

function resolveCorsPreflightHeaders(
  request: Request,
  corsHeaders: Record<string, string>,
): Record<string, string> {
  const baseAllowed = ['content-type', 'accept', BUFFER_HEADER];
  const requested = request.headers.get('access-control-request-headers');
  if (!requested || !VALID_HEADER_TOKEN_LIST_RE.test(requested)) {
    return {
      ...corsHeaders,
      'access-control-allow-methods': 'POST, OPTIONS',
      'access-control-allow-headers': baseAllowed.join(', '),
      'access-control-max-age': '86400',
    };
  }
  const seen = new Set(baseAllowed);
  for (const rawToken of requested.split(',')) {
    const token = rawToken.trim().toLowerCase();
    if (token && !seen.has(token)) seen.add(token);
  }
  const vary = corsHeaders.vary
    ? `${corsHeaders.vary}, Access-Control-Request-Headers`
    : 'Access-Control-Request-Headers';
  return {
    ...corsHeaders,
    vary,
    'access-control-allow-methods': 'POST, OPTIONS',
    'access-control-allow-headers': [...seen].join(', '),
    'access-control-max-age': '86400',
  };
}

function withCorsHeaders(
  response: Response,
  corsHeaders: Record<string, string>,
): Response {
  const entries = Object.entries(corsHeaders);
  if (!entries.length) return response;
  const headers = new Headers(response.headers);
  for (const [key, value] of entries) {
    if (key.toLowerCase() === 'vary') {
      const existing = headers.get('vary');
      if (!existing) {
        headers.set('vary', value);
      } else {
        const tokens = existing
          .split(',')
          .map((item) => item.trim().toLowerCase());
        if (!tokens.includes('*') && !tokens.includes(value.toLowerCase())) {
          headers.set('vary', `${existing}, ${value}`);
        }
      }
      continue;
    }
    if (!headers.has(key)) {
      headers.set(key, value);
    }
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function resolveForwardHeaderMatcher(
  forwardHeaders: BridgeServiceHandlerOptions['forwardHeaders'],
): ((name: string) => boolean) | undefined {
  if (forwardHeaders === undefined) return undefined;
  if (typeof forwardHeaders === 'function') {
    return (name: string) => Boolean(forwardHeaders(name.toLowerCase()));
  }
  const patterns = normalizeBridgeServiceHeaderPatterns(
    forwardHeaders,
    'forwardHeaders',
  );
  if (!patterns || !patterns.length) return undefined;
  return compileBridgeServiceHeaderMatcher(patterns);
}

function skipJsonWhitespace(raw: string, index: number): number {
  let i = index;
  while (i < raw.length) {
    const code = raw.charCodeAt(i);
    if (code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d) {
      i++;
    } else {
      break;
    }
  }
  return i;
}

function skipJsonString(raw: string, start: number): number {
  let i = start + 1;
  while (i < raw.length) {
    const ch = raw[i];
    if (ch === '\\') {
      i += 2;
    } else if (ch === '"') {
      return i + 1;
    } else {
      i++;
    }
  }
  return i;
}

function skipJsonValue(raw: string, start: number): number {
  let i = skipJsonWhitespace(raw, start);
  if (i >= raw.length) return i;
  const ch = raw[i];
  if (ch === '"') return skipJsonString(raw, i);
  if (ch === '{' || ch === '[') {
    let depth = 1;
    i++;
    while (i < raw.length && depth > 0) {
      const curr = raw[i];
      if (curr === '"') {
        i = skipJsonString(raw, i);
      } else if (curr === '{' || curr === '[') {
        depth++;
        i++;
      } else if (curr === '}' || curr === ']') {
        depth--;
        i++;
      } else {
        i++;
      }
    }
    return i;
  }
  while (i < raw.length) {
    const code = raw.charCodeAt(i);
    if (
      code === 0x2c ||
      code === 0x7d ||
      code === 0x5d ||
      code === 0x20 ||
      code === 0x09 ||
      code === 0x0a ||
      code === 0x0d
    ) {
      break;
    }
    i++;
  }
  return i;
}

function scanJsonObjectMembers(
  raw: string,
  objectStart: number,
): {
  end: number;
  members: Array<{
    key: string;
    keyStart: number;
    valStart: number;
    valEnd: number;
  }>;
} | null {
  let i = skipJsonWhitespace(raw, objectStart);
  if (raw[i] !== '{') return null;
  i = skipJsonWhitespace(raw, i + 1);
  const members: Array<{
    key: string;
    keyStart: number;
    valStart: number;
    valEnd: number;
  }> = [];
  if (raw[i] === '}') return { end: i, members };
  while (i < raw.length) {
    i = skipJsonWhitespace(raw, i);
    if (raw[i] !== '"') return null;
    const keyStart = i;
    const keyEnd = skipJsonString(raw, i);
    const key = JSON.parse(raw.slice(keyStart, keyEnd)) as string;
    i = skipJsonWhitespace(raw, keyEnd);
    if (raw[i] !== ':') return null;
    const valStart = skipJsonWhitespace(raw, i + 1);
    const valEnd = skipJsonValue(raw, valStart);
    members.push({ key, keyStart, valStart, valEnd });
    i = skipJsonWhitespace(raw, valEnd);
    if (raw[i] === ',') {
      i++;
      continue;
    }
    if (raw[i] === '}') {
      return { end: i, members };
    }
    return null;
  }
  return null;
}

/**
 * Strip only `request.headers` from a validated serialized JSON envelope while
 * keeping all other raw JSON tokens (such as `-0` or overflowing numeric
 * literals in `request.props`) byte-for-byte intact.
 */
function stripRequestHeadersFromSerializedInput(raw: string): string {
  const top = scanJsonObjectMembers(raw, 0);
  if (!top) return raw;
  const requestMembers = top.members.filter((m) => m.key === 'request');
  if (!requestMembers.length) return raw;
  const target = requestMembers[requestMembers.length - 1];
  const reqObj = scanJsonObjectMembers(raw, target.valStart);
  if (!reqObj) return raw;
  if (!reqObj.members.some((m) => m.key === 'headers')) return raw;
  const kept = reqObj.members
    .filter((m) => m.key !== 'headers')
    .map((m) => raw.slice(m.keyStart, m.valEnd));
  return `${raw.slice(0, target.valStart)}{${kept.join(',')}}${raw.slice(reqObj.end + 1)}`;
}

/** Server-local ownership supplied by the HTTP application, never by the body. */
export interface BridgeServiceRequestContext {
  work?: BridgeSSRRequest['work'];
  /** Optional cache partition scope injected by an outer authenticating middleware. */
  cacheScope?: string;
}

/** Build a platform-specialized Service HTTP handler (native Buffer/OpenSSL on Node, Web APIs on Edge). */
export function createBridgeServiceHandlerForPlatform(
  platform: BridgeServerPlatform,
) {
  const createCache = createBridgeServiceCacheForPlatform(platform);
  const normalizeBridgeSSR = createNormalizeBridgeSSR(platform);

  return function createBridgeServiceHandler(
    options: BridgeServiceHandlerOptions,
  ) {
    const bound = limits(options);
    if (!options.buildVersion)
      throw new Error('Bridge service buildVersion is required.');
    const corsPolicy = normalizeCorsAllowlist(options.cors);
    const forwardHeaderMatcher = resolveForwardHeaderMatcher(
      options.forwardHeaders,
    );
    const cache = options.cache && createCache(options.cache);
    return async (
      request: Request,
      context: BridgeServiceRequestContext = {},
    ): Promise<Response> => {
      if (
        context.cacheScope !== undefined &&
        typeof context.cacheScope !== 'string'
      ) {
        throw new Error('Bridge service context.cacheScope must be a string.');
      }
      const cors = evaluateCorsRequest(request, corsPolicy);
      if (corsPolicy && request.method === 'OPTIONS') {
        throwIfAborted(request.signal);
        if (!cors.allowed) {
          return new Response('Invalid Bridge service CORS origin', {
            status: 403,
            headers: cors.headers,
          });
        }
        return new Response(null, {
          status: 204,
          headers: resolveCorsPreflightHeaders(request, cors.headers),
        });
      }
      if (!cors.allowed) {
        return new Response('Invalid Bridge service CORS origin', {
          status: 403,
          headers: cors.headers,
        });
      }
      const corsHeaders = cors.headers;
      const authOutcome = await options.authorize?.(request);
      if (authOutcome instanceof Response) {
        return withCorsHeaders(authOutcome, corsHeaders);
      }
      let authorizeCacheScope: string | undefined;
      if (authOutcome !== undefined) {
        if (
          !authOutcome ||
          typeof authOutcome !== 'object' ||
          (authOutcome.cacheScope !== undefined &&
            typeof authOutcome.cacheScope !== 'string')
        ) {
          throw new Error(
            'Bridge service authorize() must return void, a Response, or { cacheScope?: string }.',
          );
        }
        authorizeCacheScope = authOutcome.cacheScope;
      }
      throwIfAborted(request.signal);
      if (request.method !== 'POST')
        return new Response('Method not allowed', {
          status: 405,
          headers: corsHeaders,
        });
      const bufferHeader = request.headers.get(BUFFER_HEADER);
      const maxReplayBytes =
        bufferHeader === null ? DEFAULT_BUFFER_BYTES : Number(bufferHeader);
      if (
        bufferHeader !== null &&
        (!/^[1-9]\d*$/.test(bufferHeader) ||
          !Number.isSafeInteger(maxReplayBytes))
      )
        return new Response('Invalid Bridge service buffer limit', {
          status: 400,
          headers: corsHeaders,
        });
      let input: any;
      let serializedInput = '';
      try {
        const reader = request.body?.getReader();
        if (!reader) throw new Error('Missing request body.');
        const chunks: Uint8Array[] = [];
        let size = 0;
        const abortBody = () => {
          void reader.cancel(request.signal.reason).catch(() => {});
        };
        request.signal.addEventListener('abort', abortBody, { once: true });
        try {
          throwIfAborted(request.signal);
          while (true) {
            const next = await reader.read();
            throwIfAborted(request.signal);
            if (next.done) break;
            size += next.value.byteLength;
            if (size > bound.frame)
              throw new Error('Bridge service request exceeds limit.');
            chunks.push(next.value);
          }
          serializedInput = new TextDecoder('utf-8', { fatal: true }).decode(
            platform.concatBytes(chunks, size),
          );
          input = JSON.parse(serializedInput);
        } catch (reason) {
          void reader.cancel(reason).catch(() => {});
          throw reason;
        } finally {
          request.signal.removeEventListener('abort', abortBody);
          reader.releaseLock();
        }
        if (input?.protocol !== BRIDGE_PRODUCER_PROTOCOL)
          throw new Error('Invalid Bridge service request.');
        validateServiceRequest(input.request);
      } catch {
        throwIfAborted(request.signal);
        return new Response('Invalid Bridge service request', {
          status: 400,
          headers: corsHeaders,
        });
      }
      const bodyHeaders = input.request.headers as
        | Record<string, string>
        | undefined;
      const addedOuterHeaders: Array<[string, string]> = [];
      if (forwardHeaderMatcher) {
        const bodyLowerKeys = new Set(
          bodyHeaders
            ? Object.keys(bodyHeaders).map((key) => key.toLowerCase())
            : [],
        );
        request.headers.forEach((value, rawName) => {
          const lower = rawName.toLowerCase();
          if (forwardHeaderMatcher(lower) && !bodyLowerKeys.has(lower)) {
            addedOuterHeaders.push([lower, value]);
          }
        });
        addedOuterHeaders.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      }
      let effectiveHeaders = bodyHeaders;
      if (addedOuterHeaders.length) {
        const merged: Record<string, string> = { ...(bodyHeaders || {}) };
        for (const [name, value] of addedOuterHeaders) {
          merged[name] = value;
        }
        effectiveHeaders = merged;
      }
      const effectiveRequest: BridgeSSRRequest =
        effectiveHeaders !== undefined
          ? { ...input.request, headers: effectiveHeaders }
          : input.request;
      const invalid = await options.validate?.(
        { ...effectiveRequest, signal: request.signal, work: context.work },
        request,
      );
      if (invalid) return withCorsHeaders(invalid, corsHeaders);
      throwIfAborted(request.signal);
      const buildVersion =
        typeof options.buildVersion === 'function'
          ? await options.buildVersion('')
          : options.buildVersion;
      throwIfAborted(request.signal);
      if (!buildVersion)
        throw Error('Service deployment has no build identity.');
      // Keep all render inputs, including instance identity, headers and nonce.
      // A cache hit is a replay of this exact render, not a new instance with IDs
      // rewritten in its opaque HTML or hydration data.
      // Re-serializing parsed JSON would collapse observable values such as -0
      // and overflowing numeric literals into 0/null for arbitrary producers.
      const hasCacheScope =
        context.cacheScope !== undefined || authorizeCacheScope !== undefined;
      const effectiveCacheScope = hasCacheScope
        ? JSON.stringify([
            context.cacheScope ?? null,
            authorizeCacheScope ?? null,
          ])
        : undefined;
      let cacheKey: string | undefined;
      if (cache) {
        if (
          cache.varyHeaders === undefined &&
          !addedOuterHeaders.length &&
          effectiveCacheScope === undefined
        ) {
          cacheKey = cache.key(`${buildVersion}\0${serializedInput}`);
        } else {
          const varyMatcher = cache.matchesVaryHeader;
          const variedHeaderPairs: Array<[string, string]> = [];
          if (effectiveHeaders) {
            for (const [rawName, value] of Object.entries(effectiveHeaders)) {
              const lower = rawName.toLowerCase();
              if (!varyMatcher || varyMatcher(lower)) {
                variedHeaderPairs.push([lower, value]);
              }
            }
            variedHeaderPairs.sort(([aKey, aVal], [bKey, bVal]) =>
              aKey < bKey
                ? -1
                : aKey > bKey
                  ? 1
                  : aVal < bVal
                    ? -1
                    : aVal > bVal
                      ? 1
                      : 0,
            );
          }
          const normalizedInput =
            bodyHeaders !== undefined
              ? stripRequestHeadersFromSerializedInput(serializedInput)
              : serializedInput;
          cacheKey = cache.key(
            `${buildVersion}\0scope:${effectiveCacheScope ?? 'none'}\0headers:${JSON.stringify(variedHeaderPairs)}\0${normalizedInput}`,
          );
        }
      }
      // Wire bytes conservatively bound all decoded HTML and update bytes. Only
      // replay a transcript that fits even before the consumer starts reading.
      // Larger renders retain the live transport's existing buffering behavior.
      const cached = cacheKey && cache?.get(cacheKey, maxReplayBytes);
      const responseHeaders = {
        ...corsHeaders,
        'content-type': `${CONTENT_TYPE}; charset=utf-8`,
        // The POST body selects the representation. An intermediary's ordinary
        // URL cache cannot safely reuse it; the render cache above is independent.
        'cache-control': 'no-store',
        'x-accel-buffering': 'no',
        ...(cache ? { 'x-mf-bridge-cache': cached ? 'hit' : 'miss' } : {}),
      };
      if (cached) {
        let index = 0;
        let controller: ReadableStreamDefaultController<Uint8Array>;
        const cleanup = () =>
          request.signal.removeEventListener('abort', abort);
        const abort = () => {
          cleanup();
          controller.error(request.signal.reason);
        };
        const replay = new ReadableStream<Uint8Array>(
          {
            start(value) {
              controller = value;
              request.signal.addEventListener('abort', abort, { once: true });
              if (request.signal.aborted) abort();
            },
            pull(value) {
              if (index < cached.length) value.enqueue(cached[index++]);
              if (index === cached.length) {
                cleanup();
                value.close();
              }
            },
            cancel: cleanup,
          },
          { highWaterMark: 0 },
        );
        return new Response(replay, { headers: responseHeaders });
      }
      let recording: Uint8Array[] | undefined = cache ? [] : undefined;
      let recordedBytes = 0;
      const aborter = new AbortController();
      const interrupted = deferred<never>();
      let result: BridgeSSRResult | BridgeSSRMessageResult | undefined;
      let messageReader:
        | ReadableStreamDefaultReader<BridgeSSRMessage>
        | undefined;
      let ended = false;
      const cleanup = () =>
        request.signal.removeEventListener('abort', onAbort);
      const abort = (
        reason: unknown = new Error('Bridge service client disconnected.'),
      ) => {
        if (ended) return;
        ended = true;
        recording = undefined;
        cleanup();
        aborter.abort(reason);
        interrupted.reject(reason);
        try {
          result?.abort(reason);
        } catch {
          /* Keep releasing transport readers. */
        }
        if (messageReader) void messageReader.cancel(reason).catch(() => {});
        else if (result && 'messages' in result)
          void result.messages.cancel(reason).catch(() => {});
        else if (result) {
          void (result as { stream?: ReadableStream<Uint8Array> }).stream
            ?.cancel(reason)
            .catch(() => {});
          void result.hydration?.updates.cancel(reason).catch(() => {});
          void result.flight?.cancel(reason).catch(() => {});
        }
        output.fail(error(reason));
        if (!request.signal.aborted) options.onError?.(error(reason));
      };
      const output = channel<Uint8Array>(
        { bytes: 0, limit: bound.buffer },
        abort,
      );
      const onAbort = () => abort(request.signal.reason);
      request.signal.addEventListener('abort', onAbort, { once: true });
      if (request.signal.aborted) onAbort();
      const send = (frame: Frame) => {
        const text = JSON.stringify(frame);
        const bytes = platform.encodeUtf8(`${text}\n`);
        if (bytes.byteLength - 1 > bound.frame)
          throw new Error('Bridge service frame exceeds limit.');
        // Opaque producer values may be undefined, functions, symbols, or expose
        // toJSON(). Check their actual wire representation before recording it;
        // JSON can silently omit a required field without throwing.
        if (requiredSerializedMessageField(frame.type)) {
          assertSerializedMessageField(frame.type, JSON.parse(text), 'service');
        }
        output.push(bytes, bytes.byteLength);
        if (recording && cache) {
          recordedBytes += bytes.byteLength;
          if (recordedBytes > cache.maxEntryBytes) recording = undefined;
          else recording.push(new Uint8Array(bytes));
        }
      };
      try {
        if (ended) throw error(request.signal.reason);
        const info: BridgeSSRRequest = {
          ...effectiveRequest,
          signal: aborter.signal,
          work: context.work,
        };
        const rendering = options.render(info);
        const renderedCleanup = rendering.then(
          (value) => {
            if (ended) {
              if (!('protocol' in value)) {
                for (const snapshot of new Set([
                  value.snapshot,
                  value.hydration?.snapshot,
                ])) {
                  if (snapshot) {
                    void snapshot.catch(() => {});
                    context.work?.track(snapshot);
                  }
                }
              }
              try {
                value.abort(aborter.signal.reason);
              } catch {
                /* Already aborted. */
              }
            }
          },
          () => {},
        );
        context.work?.track(rendering);
        context.work?.track(renderedCleanup);
        result = await Promise.race([rendering, interrupted.promise]);
        if (!('protocol' in result)) void result.snapshot?.catch(() => {});
        if (!('protocol' in result))
          void result.hydration?.snapshot.catch(() => {});
        if (ended) {
          result.abort(aborter.signal.reason);
          throw error(aborter.signal.reason);
        }
        validateStylesheets(result.stylesheets);
        const normalizing = normalizeBridgeSSR(result, info, {
          maxFrameBytes: Math.min(2 * 1024 * 1024, bound.frame),
          maxBufferedBytes: bound.buffer,
        });
        context.work?.track(normalizing);
        result = await Promise.race([normalizing, interrupted.promise]);
        if (ended) throw error(aborter.signal.reason);
        const resolvedBuildVersion =
          result.client?.snapshot.buildVersion || buildVersion;
        const sequence = createBridgeMessageSequenceValidator({
          mode: result.mode,
          hydration: result.hydration,
          buildVersion: resolvedBuildVersion,
          clientName: result.client?.name,
          label: 'producer',
        });
        send({
          type: 'meta',
          protocol: BRIDGE_PRODUCER_PROTOCOL,
          ...(result.mode ? { mode: result.mode } : {}),
          buildVersion: resolvedBuildVersion,
          client: result.client,
          identifierPrefix: input.request.identifierPrefix,
          hydration: result.hydration,
          stylesheets: result.stylesheets,
        });
        messageReader = result.messages.getReader();
        const source = result;
        const pumping = (async () => {
          try {
            while (true) {
              const next = await Promise.race([
                messageReader!.read(),
                interrupted.promise,
              ]);
              if (next.done) break;
              const message = sequence.accept(next.value);
              if (message.type !== 'done') {
                send(message);
              }
            }
            sequence.finish();
            send({ type: 'done' });
            // Cache only a complete, successful transcript of producer-prepared messages.
            if (cache && cacheKey && recording) cache.set(cacheKey, recording);
            recording = undefined;
            ended = true;
            cleanup();
            output.close();
            try {
              source.abort();
            } catch {
              // Renderer cleanup cannot invalidate a completed response or cache.
            }
          } catch (reason) {
            abort(reason);
          } finally {
            messageReader?.releaseLock();
          }
        })();
        context.work?.track(pumping);
        return new Response(output.stream, {
          headers: responseHeaders,
        });
      } catch (reason) {
        const status =
          options.forwardHttpErrors &&
          !result &&
          !ended &&
          !request.signal.aborted
            ? getHttpErrorStatus(reason)
            : undefined;
        abort(reason);
        if (status)
          return new Response(`Bridge service returned HTTP ${status}.`, {
            status,
            headers: { ...corsHeaders, 'cache-control': 'no-store' },
          });
        return new Response('Bridge service rendering failed', {
          status: 500,
          headers: corsHeaders,
        });
      }
    };
  };
}

/** Default WinterTC-safe Service HTTP handler factory. */
export const createBridgeServiceHandler =
  createBridgeServiceHandlerForPlatform(edgePlatform);
