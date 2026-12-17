import type {
  BridgeSSRRequest,
  BridgeSSRMessage,
  BridgeSSRMessageResult,
} from '../types';
import { channel } from '../ssr-stream/message-channel.server';
import {
  BRIDGE_PRODUCER_PROTOCOL,
  CONTENT_TYPE,
  BUFFER_HEADER,
  createBridgeMessageSequenceValidator,
  error,
  deferred,
  limits,
  frames,
  validateServiceMeta,
  validateServiceRequest,
  type Meta,
} from './protocol';
export interface BridgeServiceFetchOptions {
  url: string;
  /** @deprecated The producer selects its current deployment per response. */
  buildVersion?: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
  credentials?: RequestCredentials;
  headers?: Record<string, string>;
  serviceHeaders?: Record<string, string>;
  maxFrameBytes?: number;
  maxBufferedBytes?: number;
}
/** Service messages are already framed and isolated by their producer. */
export async function fetchBridgeService(
  info: BridgeSSRRequest,
  options: BridgeServiceFetchOptions,
): Promise<BridgeSSRMessageResult> {
  validateServiceRequest(info);
  const endpoint = new URL(options.url);
  if (!['http:', 'https:'].includes(endpoint.protocol))
    throw new Error('Bridge service URL must use HTTP or HTTPS.');
  const bound = limits(options);
  const aborter = new AbortController();
  const initial = deferred<BridgeSSRMessageResult>();
  const budget = { bytes: 0, limit: bound.buffer };
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let settled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cleanup = () => {
    clearTimeout(timer);
    info.signal.removeEventListener('abort', onAbort);
  };
  const abort = (reason: unknown = new Error('Bridge service cancelled.')) => {
    if (settled) return;
    settled = true;
    const failure = error(reason);
    cleanup();
    aborter.abort(failure);
    void reader?.cancel(failure).catch(() => {});
    messages.fail(failure);
    initial.reject(failure);
  };
  const messages = channel<BridgeSSRMessage>(budget, abort);
  const onAbort = () => abort(info.signal.reason);
  info.signal.addEventListener('abort', onAbort, { once: true });
  if (info.signal.aborted) onAbort();
  const timeoutMs = options.timeoutMs ?? 30000;
  {
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0)
      abort(new Error('Bridge service timeout must be positive.'));
    else if (!settled)
      timer = setTimeout(
        () => abort(new Error('Bridge service request timed out.')),
        timeoutMs,
      );
  }
  const transfer = (async () => {
    try {
      if (settled) return;
      const response = await (options.fetch ?? fetch)(endpoint, {
        method: 'POST',
        ...(options.credentials !== undefined
          ? { credentials: options.credentials }
          : {}),
        // Application headers stay inside the body; never forward Host cookies
        // or credentials as service HTTP request headers unless explicitly configured.
        headers: {
          ...options.headers,
          ...options.serviceHeaders,
          'content-type': 'application/json',
          accept: CONTENT_TYPE,
          [BUFFER_HEADER]: String(bound.buffer),
        },
        signal: aborter.signal,
        // Cloudflare Workers rejects redirect: 'error'; 'manual' prevents following
        // redirects while non-200 and opaqueredirect responses are rejected below.
        redirect: 'manual',
        body: JSON.stringify(
          {
            protocol: BRIDGE_PRODUCER_PROTOCOL,
            request: {
              instanceId: info.instanceId,
              identifierPrefix: info.identifierPrefix,
              url: info.url,
              headers: info.headers,
              nonce: info.nonce,
              ...(info.acceptMode ? { acceptMode: info.acceptMode } : {}),
              moduleName: info.moduleName,
              basename: info.basename,
              memoryRoute: info.memoryRoute,
              props: info.props,
            },
          },
          (_key, value) => {
            if (
              typeof value === 'function' ||
              typeof value === 'symbol' ||
              typeof value === 'bigint' ||
              (typeof value === 'number' && !Number.isFinite(value))
            )
              throw Error('Service props must be JSON serializable.');
            return value;
          },
        ),
      });
      if (settled) {
        void response.body?.cancel(aborter.signal.reason).catch(() => {});
        return;
      }
      if (
        response.type === 'opaqueredirect' ||
        (response.status >= 300 && response.status < 400)
      ) {
        void response.body?.cancel().catch(() => {});
        throw new Error('Bridge service redirects are not allowed.');
      }
      if (response.status !== 200) {
        void response.body?.cancel().catch(() => {});
        throw Object.assign(
          new Error(`Bridge service returned HTTP ${response.status}.`),
          { status: response.status },
        );
      }
      if (
        !response.headers.get('content-type')?.startsWith(CONTENT_TYPE) ||
        !response.body
      ) {
        void response.body?.cancel().catch(() => {});
        throw new Error('Bridge service did not return an NDJSON stream.');
      }
      reader = response.body.getReader();
      const encoder = new TextEncoder();
      let meta: Meta | undefined;
      let sequence:
        | ReturnType<typeof createBridgeMessageSequenceValidator>
        | undefined;
      for await (const frame of frames(reader, bound.frame)) {
        if (!meta) {
          validateServiceMeta(frame, info.identifierPrefix);
          meta = frame;
          sequence = createBridgeMessageSequenceValidator({
            mode: meta.mode,
            hydration: meta.hydration,
            buildVersion: meta.buildVersion,
            clientName: meta.client?.name,
            label: 'service',
          });
          initial.resolve({
            protocol: BRIDGE_PRODUCER_PROTOCOL,
            ...(meta.mode ? { mode: meta.mode } : {}),
            stylesheets: meta.stylesheets,
            client: meta.client,
            hydration: meta.hydration,
            messages: messages.stream,
            abort,
          });
          continue;
        }
        const validated = sequence!.accept(frame);
        if (validated.type !== 'done') {
          messages.push(
            validated,
            encoder.encode(JSON.stringify(validated)).byteLength,
          );
        }
      }
      if (!sequence) throw new Error('Truncated Bridge service response.');
      sequence.finish();
      cleanup();
      messages.push({ type: 'done' }, 15);
      messages.close();
      settled = true;
    } catch (reason) {
      abort(reason);
    } finally {
      reader?.releaseLock();
    }
  })();
  info.work?.track(transfer);
  return initial.promise;
}
