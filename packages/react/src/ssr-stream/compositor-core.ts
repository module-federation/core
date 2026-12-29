import type { BridgeSSRContextValue, BridgeSSRReservation } from '../ssr';
import type {
  BridgeProviderInstance,
  BridgeSSRRenderParams,
  BridgeSSRMessage,
  BridgeSSRMessageResult,
  BridgeSSRRequest,
} from '../types';
import { bridgeStreamBootstrap } from './bootstrap';
import { createHostPieceSplitter } from './host-stream';
import { bridgeIdentifierPrefix } from './identity';
import type { BridgeServerPlatform } from './platform';
import { createNormalizeBridgeSSR } from './producer.server';
import { createReactStreamScriptIsolator } from './script-isolation.server';
import {
  bridgeErrorFrame,
  escapeHTMLAttribute,
  serializeBridgeFrame,
  type BridgeStreamFrame,
} from './protocol';

export interface BridgeSSRControllerOptions {
  request?: Request;
  signal?: AbortSignal;
  nonce?: string;
  shellEndMarker?: string;
  identifierPrefix: string;
  timeoutMs?: number;
  /** Retain original producer tasks after cancellation until they settle. */
  work?: BridgeSSRRequest['work'];
  /** Report the original producer failure on the server without exposing it in HTML. */
  onError?: (error: unknown, instanceId: string) => void;
}

type Activation = {
  factory: () => BridgeProviderInstance | Promise<BridgeProviderInstance>;
  params: BridgeSSRRenderParams;
};

export type BridgeSSRJob = {
  reservation: BridgeSSRReservation;
  controller: AbortController;
  prefix: string;
  stylesheets: string[];
  activated: boolean;
  ready: Promise<BridgeSSRMessageResult | undefined>;
  done?: Promise<void>;
  clear(): void;
};

export function withAbort<T>(
  promise: Promise<T>,
  signal: AbortSignal,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () =>
      reject(signal.reason || Error('Bridge rendering aborted'));
    if (signal.aborted) {
      // The caller may already have started work. Observe its eventual rejection.
      void promise.catch(() => {});
      abort();
      return;
    }
    signal.addEventListener('abort', abort, { once: true });
    promise
      .then(resolve, reject)
      .finally(() => signal.removeEventListener('abort', abort));
  });
}

declare const __BRIDGE_STREAM_BOOTSTRAP_SOURCE__: string | undefined;

function resolveBootstrapSource(inlined: string | undefined): string {
  return inlined || bridgeStreamBootstrap.toString();
}

export function createHostPieceWriter(
  session: { createHostIsolator(): (html: string) => string },
  shellEndMarker: string,
  utf8ByteLength: (text: string) => number,
  write: (chunk: string) => Promise<void>,
  releaseShell: () => void,
) {
  const isolate = session.createHostIsolator();
  const pendingPieces: string[] = [];
  const splitter = createHostPieceSplitter(
    shellEndMarker,
    undefined,
    (piece) => {
      pendingPieces.push(piece);
    },
    utf8ByteLength,
  );
  const flush = async () => {
    while (pendingPieces.length) {
      await write(isolate(pendingPieces.shift()!));
      releaseShell();
    }
  };
  return {
    async write(text: string) {
      splitter.write(text);
      await flush();
    },
    async end(tail: string) {
      splitter.end(tail);
      await flush();
    },
  };
}

export function formatBridgeFrameScript(
  id: string,
  frame: BridgeStreamFrame,
  nonce?: string,
): string {
  const attribute = nonce ? ` nonce="${escapeHTMLAttribute(nonce)}"` : '';
  return `<script${attribute}>window.__MF_BRIDGE_SSR__.accept.apply(window.__MF_BRIDGE_SSR__,${serializeBridgeFrame(id, frame)})</script>`;
}

/** Shared Bridge SSR session state machine independent of Node vs Web stream transport. */
export function createBridgeSSRSession(
  options: BridgeSSRControllerOptions,
  platform: BridgeServerPlatform,
) {
  if (options.shellEndMarker === '' || !options.identifierPrefix) {
    throw Error(
      'Bridge SSR requires an identifier prefix and a nonempty shell marker when provided',
    );
  }
  const timeoutMs = options.timeoutMs ?? 30000;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) {
    throw Error('Bridge SSR timeout must be a positive integer');
  }
  const normalizeBridgeSSR = createNormalizeBridgeSSR(platform);
  const jobs = new Map<string, BridgeSSRJob>();
  let stopped = false;
  let stopReason: unknown;
  let started = false;
  let startJob: ((id: string, job: BridgeSSRJob) => void) | undefined;
  let onAbortTransport: ((reason?: unknown) => void) | undefined;
  const headers =
    options.request && Object.fromEntries(options.request.headers.entries());
  const signals = [
    ...new Set(
      [options.request?.signal, options.signal].filter(
        (signal): signal is AbortSignal => Boolean(signal),
      ),
    ),
  ];

  const context: BridgeSSRContextValue = {
    reserve(id) {
      const existing = jobs.get(id);
      if (existing) return existing.reservation;
      if (stopped) throw Error('Bridge SSR request is closed');
      const controller = new AbortController();
      const signal = controller.signal;
      const prefix = bridgeIdentifierPrefix(id);
      let resolveActivation!: (value: Activation | undefined) => void;
      let activated = false;
      let skipped = false;
      const activation = new Promise<Activation | undefined>((resolve) => {
        resolveActivation = resolve;
      });
      const timer = setTimeout(
        () => controller.abort(Error('Bridge SSR timed out')),
        timeoutMs,
      );
      let session: BridgeSSRMessageResult | undefined;
      const abortSession = () => session?.abort(signal.reason);
      signal.addEventListener('abort', abortSession, { once: true });
      const reservation: BridgeSSRReservation = {
        signal,
        wait: (promise) =>
          withAbort(options.work?.track(promise) ?? promise, signal),
        activate(factory, params) {
          if (activated || skipped || signal.aborted) return;
          activated = true;
          job.activated = true;
          resolveActivation({ factory, params });
        },
        skip() {
          if (activated || skipped) return;
          skipped = true;
          resolveActivation(undefined);
          job.clear();
        },
        fail(error) {
          controller.abort(error);
        },
      };
      const render = withAbort(activation, signal).then(async (value) => {
        if (!value) return undefined;
        const provider = await value.factory();
        if (signal.aborted) throw signal.reason;
        // Existing CSR providers remain usable. They never create a browser session.
        if (!provider.renderStream) return undefined;
        const request = {
          ...value.params,
          instanceId: id,
          identifierPrefix: prefix,
          url: options.request?.url ?? 'http://localhost/',
          headers,
          nonce: options.nonce,
          signal,
          work: options.work,
        };
        const raw = await provider.renderStream(request);
        const result = await normalizeBridgeSSR(raw, request);
        session = result;
        if (signal.aborted) result.abort(signal.reason);
        return result;
      });
      const ready = withAbort(options.work?.track(render) ?? render, signal);
      void ready.catch(() => {});
      const job: BridgeSSRJob = {
        reservation,
        controller,
        prefix,
        stylesheets: [],
        activated: false,
        ready,
        clear() {
          clearTimeout(timer);
          signal.removeEventListener('abort', abortSession);
        },
      };
      jobs.set(id, job);
      startJob?.(id, job);
      return reservation;
    },
    registerStyles(id, hrefs) {
      const job = jobs.get(id);
      if (job) job.stylesheets = [...new Set(hrefs)];
    },
    register(id, factory, params) {
      context.reserve(id).activate(factory, params);
    },
  };

  const detachRequestAbort = () => {
    for (const signal of signals)
      signal.removeEventListener('abort', abortRequest);
  };
  const abort = (reason: unknown = Error('Bridge SSR request aborted')) => {
    if (stopped) return;
    stopped = true;
    stopReason = reason;
    detachRequestAbort();
    for (const job of jobs.values()) {
      job.controller.abort(reason);
      job.clear();
    }
    jobs.clear();
    onAbortTransport?.(reason);
  };
  const abortRequest = () =>
    abort(signals.find((signal) => signal.aborted)?.reason);
  for (const signal of signals)
    signal.addEventListener('abort', abortRequest, { once: true });
  if (signals.some((signal) => signal.aborted)) abortRequest();

  const getBootstrap = () => {
    // Unknown preparations are not expected Bridge sessions. Late discoveries
    // start a browser session only when their first message arrives.
    const encoded = JSON.stringify({
      timeoutMs,
      nonce: options.nonce,
    }).replace(/</g, '\\u003c');
    const attribute = options.nonce
      ? ` nonce="${escapeHTMLAttribute(options.nonce)}"`
      : '';
    const hrefs = [
      ...new Set(Array.from(jobs.values()).flatMap((job) => job.stylesheets)),
    ];
    const styles = hrefs
      .map(
        (href) =>
          `<link rel="stylesheet" href="${escapeHTMLAttribute(href)}"${attribute}>`,
      )
      .join('');
    const bootstrapSource = resolveBootstrapSource(
      typeof __BRIDGE_STREAM_BOOTSTRAP_SOURCE__ === 'string'
        ? __BRIDGE_STREAM_BOOTSTRAP_SOURCE__
        : undefined,
    );
    // Bundlers such as Wrangler/esbuild with keepNames:true inject __name(...)
    // into serialized functions; supply a local no-op helper when present.
    const invoke = /\b__name\s*\(/.test(bootstrapSource)
      ? `(function(){var __name=function(f){return f};(${bootstrapSource})(${encoded})})()`
      : `(${bootstrapSource})(${encoded})`;
    return `${styles}<script${attribute}>${invoke}</script>`;
  };

  const beginTransport = (transport: {
    shellReady: Promise<void>;
    emit: (id: string, frame: BridgeStreamFrame) => Promise<void>;
    isClosed: () => boolean;
    onFatal: (error: Error) => void;
    onAbort: (reason?: unknown) => void;
  }) => {
    if (stopped) throw stopReason ?? Error('Bridge SSR request is closed');
    if (started) throw Error('Bridge SSR can compose a Host stream only once');
    started = true;
    onAbortTransport = transport.onAbort;

    startJob = (id, job) => {
      job.done = (async () => {
        let reader: ReadableStreamDefaultReader<BridgeSSRMessage> | undefined;
        let complete = false;
        try {
          await transport.shellReady;
          if (stopped || transport.isClosed()) return;
          const result = await job.ready;
          if (!result) {
            complete = true;
            return;
          }
          reader = result.messages.getReader();
          await transport.emit(id, {
            type: 'meta',
            ...(result.mode ? { mode: result.mode } : {}),
            identifierPrefix: job.prefix,
            stylesheets: [
              ...new Set([...job.stylesheets, ...(result.stylesheets || [])]),
            ],
            client: result.client,
            ...(result.hydration === 'progressive' ||
            result.hydration === 'flight'
              ? { hydration: result.hydration }
              : {}),
          });
          while (true) {
            const next = await withAbort(reader.read(), job.controller.signal);
            if (next.done) break;
            if (complete) throw Error('Bridge message after completion');
            await transport.emit(id, next.value);
            if (next.value.type === 'done') complete = true;
          }
          if (!complete) throw Error('Incomplete Bridge producer messages');
        } catch (error) {
          complete = false;
          // Preparation failures still belong to the ordinary consumer fallback.
          // Only a selected Bridge application has a stream session to fail.
          if (job.activated && !stopped && !transport.isClosed()) {
            try {
              options.onError?.(error, id);
            } catch {
              // Diagnostic callbacks must not prevent the recovery frame.
            }
            await transport.emit(
              id,
              bridgeErrorFrame(error, 'Bridge server rendering failed'),
            );
          }
        } finally {
          if (!complete)
            job.controller.abort(Error('Bridge rendering stopped'));
          if (reader) {
            await reader.cancel().catch(() => {});
            reader.releaseLock();
          }
          job.clear();
        }
      })();
      options.work?.track(job.done);
      void job.done.catch((error: Error) => transport.onFatal(error));
    };

    for (const [id, job] of jobs) startJob(id, job);
  };

  const drainJobs = async () => {
    let count: number;
    do {
      count = jobs.size;
      await Promise.all(Array.from(jobs.values(), (job) => job.done));
    } while (jobs.size !== count);
  };

  const createHostIsolator = () =>
    createReactStreamScriptIsolator(
      `host-${platform.randomUUID()}`,
      options.identifierPrefix,
      platform.encodeHex,
    );

  const finish = () => {
    stopped = true;
    jobs.clear();
    detachRequestAbort();
  };

  return {
    context,
    abort,
    getBootstrap,
    beginTransport,
    drainJobs,
    createHostIsolator,
    finish,
    detachRequestAbort,
  };
}
