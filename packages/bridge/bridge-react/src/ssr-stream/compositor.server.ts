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
import { bridgeIdentifierPrefix } from './identity.server';
import { normalizeBridgeSSR } from './producer.server';
import { createReactStreamScriptIsolator } from './script-isolation.server';
import {
  bridgeErrorFrame,
  escapeHTMLAttribute,
  serializeBridgeFrame,
  type BridgeStreamFrame,
} from './protocol';

export interface BridgeSSRControllerOptions {
  request: Request;
  nonce?: string;
  shellEndMarker: string;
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
type Job = {
  reservation: BridgeSSRReservation;
  controller: AbortController;
  prefix: string;
  stylesheets: string[];
  activated: boolean;
  ready: Promise<BridgeSSRMessageResult | undefined>;
  done?: Promise<void>;
  clear(): void;
};

function withAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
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

function createHostNamespace(): string {
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.randomUUID === 'function'
  ) {
    return `host-${crypto.randomUUID()}`;
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return `host-${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

/** Framework-independent WinterTC Web Stream composition of one Host stream and its Bridge roots. */
export function createBridgeSSRController(options: BridgeSSRControllerOptions) {
  if (!options.shellEndMarker || !options.identifierPrefix) {
    throw Error(
      'Bridge SSR requires a Host shell marker and identifier prefix',
    );
  }
  const timeoutMs = options.timeoutMs ?? 30000;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) {
    throw Error('Bridge SSR timeout must be a positive integer');
  }
  const jobs = new Map<string, Job>();
  let stopped = false;
  let started = false;
  let startJob: ((id: string, job: Job) => void) | undefined;
  let closeOutput: ((reason?: unknown) => void) | undefined;
  const headers = Object.fromEntries(options.request.headers.entries());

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
      const fromRequest = () => controller.abort(options.request.signal.reason);
      options.request.signal.addEventListener('abort', fromRequest, {
        once: true,
      });
      if (options.request.signal.aborted) fromRequest();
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
          url: options.request.url,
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
      const job: Job = {
        reservation,
        controller,
        prefix,
        stylesheets: [],
        activated: false,
        ready,
        clear() {
          clearTimeout(timer);
          options.request.signal.removeEventListener('abort', fromRequest);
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

  const abort = (reason: unknown = Error('Bridge SSR request aborted')) => {
    if (stopped) return;
    stopped = true;
    options.request.signal.removeEventListener('abort', abortRequest);
    for (const job of jobs.values()) {
      job.controller.abort(reason);
      job.clear();
    }
    closeOutput?.(reason);
  };
  const abortRequest = () => abort(options.request.signal.reason);
  options.request.signal.addEventListener('abort', abortRequest, {
    once: true,
  });
  if (options.request.signal.aborted) abortRequest();

  return {
    context,
    abort,
    getBootstrap() {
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
      const bootstrapSource = bridgeStreamBootstrap.toString();
      // Bundlers such as Wrangler/esbuild with keepNames:true inject __name(...)
      // into serialized functions; supply a local no-op helper when present.
      const invoke = /\b__name\s*\(/.test(bootstrapSource)
        ? `(function(){var __name=function(f){return f};(${bootstrapSource})(${encoded})})()`
        : `(${bootstrapSource})(${encoded})`;
      return `${styles}<script${attribute}>${invoke}</script>`;
    },
    processReadableStream(
      input: ReadableStream<Uint8Array>,
    ): ReadableStream<Uint8Array> {
      if (stopped) throw Error('Bridge SSR request is closed');
      if (started)
        throw Error('Bridge SSR can compose a Host stream only once');
      started = true;

      const encoder = new TextEncoder();
      const decoder = new TextDecoder('utf-8');
      const closed = new AbortController();
      const namespace = createHostNamespace();
      const isolate = createReactStreamScriptIsolator(
        namespace,
        options.identifierPrefix,
      );
      let releaseShell!: () => void;
      const shellReady = new Promise<void>((resolve) => {
        releaseShell = resolve;
      });
      let outputController!: ReadableStreamDefaultController<Uint8Array>;
      let outputClosed = false;
      let inputReader: ReadableStreamDefaultReader<Uint8Array> | undefined;
      const drainWaiters: Array<{
        resolve: () => void;
        reject: (reason: unknown) => void;
      }> = [];

      const wakeDrain = (error?: unknown) => {
        while (drainWaiters.length) {
          const waiter = drainWaiters.shift()!;
          if (error !== undefined) waiter.reject(error);
          else waiter.resolve();
        }
      };

      const destroyOutput = (reason?: unknown) => {
        if (outputClosed) return;
        outputClosed = true;
        const failure =
          reason instanceof Error
            ? reason
            : Error(reason ? String(reason) : 'Host response closed');
        options.request.signal.removeEventListener('abort', abortRequest);
        closed.abort(failure);
        releaseShell();
        abort(failure);
        wakeDrain(failure);
        try {
          outputController.error(failure);
        } catch {
          // Stream already closed or cancelled.
        }
        if (inputReader) void inputReader.cancel(failure).catch(() => {});
        else void input.cancel(failure).catch(() => {});
      };
      closeOutput = destroyOutput;

      const output = new ReadableStream<Uint8Array>({
        start(streamController) {
          outputController = streamController;
        },
        pull() {
          wakeDrain();
        },
        cancel(reason) {
          destroyOutput(reason ?? Error('Host response closed'));
        },
      });

      const write = async (chunk: string | Uint8Array) => {
        if (outputClosed || closed.signal.aborted)
          throw Error('Host response closed');
        const bytes = typeof chunk === 'string' ? encoder.encode(chunk) : chunk;
        outputController.enqueue(bytes);
        if ((outputController.desiredSize ?? 1) <= 0 && !outputClosed) {
          await new Promise<void>((resolve, reject) => {
            drainWaiters.push({ resolve, reject });
          });
        }
      };

      const emit = (id: string, frame: BridgeStreamFrame) => {
        const attribute = options.nonce
          ? ` nonce="${escapeHTMLAttribute(options.nonce)}"`
          : '';
        return write(
          `<script${attribute}>window.__MF_BRIDGE_SSR__.accept.apply(window.__MF_BRIDGE_SSR__,${serializeBridgeFrame(id, frame)})</script>`,
        );
      };

      startJob = (id, job) => {
        job.done = (async () => {
          let reader: ReadableStreamDefaultReader<BridgeSSRMessage> | undefined;
          let complete = false;
          try {
            await shellReady;
            if (stopped || outputClosed) return;
            const result = await job.ready;
            if (!result) {
              complete = true;
              return;
            }
            reader = result.messages.getReader();
            await emit(id, {
              type: 'meta',
              identifierPrefix: job.prefix,
              stylesheets: [
                ...new Set([...job.stylesheets, ...(result.stylesheets || [])]),
              ],
              client: result.client,
              ...(result.hydration === 'progressive'
                ? { hydration: 'progressive' as const }
                : {}),
            });
            while (true) {
              const next = await withAbort(
                reader.read(),
                job.controller.signal,
              );
              if (next.done) break;
              if (complete) throw Error('Bridge message after completion');
              await emit(id, next.value);
              if (next.value.type === 'done') complete = true;
            }
            if (!complete) throw Error('Incomplete Bridge producer messages');
          } catch (error) {
            complete = false;
            // Preparation failures still belong to the ordinary consumer fallback.
            // Only a selected Bridge application has a stream session to fail.
            if (job.activated && !stopped && !outputClosed) {
              try {
                options.onError?.(error, id);
              } catch {
                // Diagnostic callbacks must not prevent the recovery frame.
              }
              await emit(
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
        void job.done.catch((error: Error) => destroyOutput(error));
      };

      for (const [id, job] of jobs) startJob(id, job);

      const pendingPieces: string[] = [];
      const splitter = createHostPieceSplitter(
        options.shellEndMarker,
        undefined,
        (piece) => {
          pendingPieces.push(piece);
        },
      );
      inputReader = input.getReader();

      const pump = (async () => {
        try {
          while (true) {
            const next = await withAbort(inputReader.read(), closed.signal);
            if (next.done) break;
            splitter.write(decoder.decode(next.value, { stream: true }));
            while (pendingPieces.length) {
              await write(isolate(pendingPieces.shift()!));
              releaseShell();
            }
          }
          splitter.end(decoder.decode());
          while (pendingPieces.length) {
            await write(isolate(pendingPieces.shift()!));
            releaseShell();
          }
          // The Host may finish before a reserved loader resolves. Continue serving
          // its eventual Bridge output, including jobs discovered while it settles.
          let count: number;
          do {
            count = jobs.size;
            await Promise.all(Array.from(jobs.values(), (job) => job.done));
          } while (jobs.size !== count);
          if (!outputClosed) {
            stopped = true;
            outputClosed = true;
            options.request.signal.removeEventListener('abort', abortRequest);
            outputController.close();
          }
        } catch (error) {
          destroyOutput(error);
        } finally {
          inputReader?.releaseLock();
        }
      })();
      options.work?.track(pump);

      return output;
    },
  };
}
