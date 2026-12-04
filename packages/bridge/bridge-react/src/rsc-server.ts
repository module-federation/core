import * as React from 'react';
import type { BridgeOperationContext } from '@module-federation/bridge-shared';
import type {
  BridgeProvider,
  BridgeSSRMessage,
  BridgeSSRMessageResult,
  BridgeSSRRequest,
} from './types';
import { federationRuntime } from './provider/plugin';
import {
  BRIDGE_RSC_SNAPSHOT_PROTOCOL,
  RscShell,
  type RscPayload,
} from './provider/rsc-shell';
import { BRIDGE_PRODUCER_PROTOCOL } from './service/protocol';
import {
  encodeFlightChunk,
  sliceFlightBytes,
} from './ssr-stream/flight-encoding';
import { channel } from './ssr-stream/message-channel.server';
import { normalizeBridgeSSR } from './ssr-stream/producer.server';
import { utf8ByteLength } from './ssr-stream/utf8';

export { BRIDGE_RSC_SNAPSHOT_PROTOCOL, RscShell } from './provider/rsc-shell';
export type { RscPayload } from './provider/rsc-shell';

export interface BridgeRscServerContext extends BridgeSSRRequest {
  /** ID of the `<template id={shellMarker} />` emitted at the end of the RSC shell. */
  shellMarker: string;
}

export interface BridgeRscHtmlRenderResult {
  stream: ReadableStream<Uint8Array>;
  abort?: (reason?: unknown) => void;
}

export interface BridgeRscServerProviderParams {
  /** Mark this expose as a Service App for static MF manifest discovery. */
  isService?: boolean;
  /**
   * Render the producer's Server Component tree into a Web ReadableStream of Flight bytes.
   */
  renderRscStream: (
    info: BridgeSSRRequest,
  ) => ReadableStream<Uint8Array> | Promise<ReadableStream<Uint8Array>>;
  /**
   * Decode a Flight stream into a React node / thenable for producer-side SSR HTML rendering.
   * Skipped automatically when `info.acceptMode === 'flight'`.
   */
  decodeRscStream: (
    stream: ReadableStream<Uint8Array>,
    info: BridgeSSRRequest,
  ) => RscPayload;
  /**
   * Render the decoded RSC shell element into a Web ReadableStream of HTML bytes.
   * Skipped automatically when `info.acceptMode === 'flight'`.
   */
  renderHtmlStream: (
    element: React.ReactElement,
    info: BridgeRscServerContext,
  ) => Promise<BridgeRscHtmlRenderResult>;
  /** Optional stylesheets (absolute URLs) to include in Bridge metadata. */
  stylesheets?:
    | string[]
    | ((info: BridgeSSRRequest) => string[] | Promise<string[]>);
  maxFrameBytes?: number;
  maxBufferedBytes?: number;
}

function createEmptyUpdatesStream(): ReadableStream<unknown> {
  return new ReadableStream<unknown>({
    start(controller) {
      controller.close();
    },
  });
}

function createAbortableBranch(source: ReadableStream<Uint8Array>): {
  stream: ReadableStream<Uint8Array>;
  cancel: (reason?: unknown) => Promise<void>;
} {
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
  let closed = false;
  const cancelSource = async (reason?: unknown) => {
    if (reader) {
      const active = reader;
      reader = undefined;
      await active.cancel(reason).catch(() => {});
      try {
        active.releaseLock();
      } catch {
        // Already released.
      }
    } else {
      await source.cancel(reason).catch(() => {});
    }
  };
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
    },
    async pull(c) {
      if (closed) return;
      reader ||= source.getReader();
      try {
        const next = await reader.read();
        if (closed) return;
        if (next.done) {
          closed = true;
          const active = reader;
          reader = undefined;
          active.releaseLock();
          c.close();
        } else {
          c.enqueue(next.value);
        }
      } catch (error) {
        if (!closed) {
          closed = true;
          c.error(error);
        }
      }
    },
    async cancel(reason) {
      if (closed) return;
      closed = true;
      await cancelSource(reason);
    },
  });
  return {
    stream,
    async cancel(reason?: unknown) {
      if (closed) return;
      closed = true;
      try {
        controller?.error(reason);
      } catch {
        // Stream may already be closed or errored.
      }
      await cancelSource(reason);
    },
  };
}

function createFlightOnlyResult(
  flightStream: ReadableStream<Uint8Array>,
  info: BridgeSSRRequest,
  options: {
    stylesheets?: string[];
    maxFrameBytes?: number;
    maxBufferedBytes?: number;
  },
): BridgeSSRMessageResult {
  const maxFrameBytes = options.maxFrameBytes ?? 2 * 1024 * 1024;
  const maxBufferedBytes = options.maxBufferedBytes ?? 4 * 1024 * 1024;
  if (
    ![maxFrameBytes, maxBufferedBytes].every(
      (value) => Number.isSafeInteger(value) && value > 0,
    )
  ) {
    throw new Error('Bridge producer byte limits must be positive integers');
  }

  let rejectInterrupted!: (reason: unknown) => void;
  const interrupted = new Promise<never>((_, reject) => {
    rejectInterrupted = reject;
  });
  void interrupted.catch(() => {});

  let flightReader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let started = false;
  let stopped = false;
  let aborted = false;

  const cleanup = () => info.signal.removeEventListener('abort', onAbort);
  const abort = (
    reason: unknown = new Error('Bridge RSC producer cancelled'),
  ) => {
    if (aborted) return;
    aborted = true;
    stopped = true;
    cleanup();
    const failure =
      reason instanceof Error ? reason : new Error(String(reason));
    rejectInterrupted(failure);
    output.fail(failure);
    if (flightReader) void flightReader.cancel(failure).catch(() => {});
    else void flightStream.cancel(failure).catch(() => {});
  };
  const onAbort = () => abort(info.signal.reason);

  const output = channel<BridgeSSRMessage>(
    { bytes: 0, limit: maxBufferedBytes },
    abort,
    () => {
      if (started || stopped) return;
      started = true;
      const task = produce();
      info.work?.track(task);
    },
  );

  info.signal.addEventListener('abort', onAbort, { once: true });
  if (info.signal.aborted) onAbort();

  const wait = <T>(promise: Promise<T>) =>
    Promise.race([info.work?.track(promise) ?? promise, interrupted]);

  async function produce() {
    try {
      const maxSliceBytes = Math.max(1, Math.floor(maxFrameBytes / 2));
      flightReader = flightStream.getReader();
      while (true) {
        const next = await wait(flightReader.read());
        if (next.done) break;
        if (!next.value || next.value.byteLength === 0) continue;
        for (const slice of sliceFlightBytes(next.value, maxSliceBytes)) {
          if (stopped) throw new Error('Bridge producer is closed');
          const encoded = encodeFlightChunk(slice);
          const message: BridgeSSRMessage = {
            type: 'flight',
            data: encoded.data,
            ...(encoded.encoding ? { encoding: encoded.encoding } : {}),
          };
          output.push(message, utf8ByteLength(JSON.stringify(message)));
        }
      }
      if (stopped) throw new Error('Bridge producer is closed');
      output.push({ type: 'done' }, 15);
      stopped = true;
      cleanup();
      output.close();
    } catch (reason) {
      abort(reason);
    } finally {
      flightReader?.releaseLock();
    }
  }

  return {
    protocol: BRIDGE_PRODUCER_PROTOCOL,
    mode: 'rsc',
    hydration: 'flight',
    stylesheets: options.stylesheets,
    messages: output.stream,
    abort,
  };
}

/**
 * Pure WinterTC (zero node:*, zero Buffer) Bridge RSC Server Provider.
 *
 * - Default (`acceptMode` omitted or `'html+flight'`): tees the Flight stream,
 *   renders initial streaming SSR HTML on one branch and multiplexes raw Flight
 *   chunks on the second branch over the same NDJSON stream.
 * - Client refresh / CSR mount (`acceptMode === 'flight'`): streams Flight
 *   chunks directly without producer-side HTML SSR.
 */
export function createBridgeRscServerComponent<T = Record<string, unknown>>(
  params: BridgeRscServerProviderParams,
): BridgeProvider<T, Promise<void>> {
  return () => {
    const instance = federationRuntime.instance;
    return {
      async render() {
        throw new Error(
          'A server Bridge RSC provider cannot mount into a DOM.',
        );
      },
      destroy() {
        throw new Error(
          'A server Bridge RSC provider cannot destroy a DOM root.',
        );
      },
      async renderStream(
        info: BridgeSSRRequest,
      ): Promise<BridgeSSRMessageResult> {
        if (info.signal.aborted) throw info.signal.reason;
        const operationContext: BridgeOperationContext = {
          side: 'producer',
          framework: 'react',
          operation: 'render',
          reason: 'direct',
        };
        const stylesheets =
          typeof params.stylesheets === 'function'
            ? await params.stylesheets(info)
            : params.stylesheets;
        if (info.signal.aborted) throw info.signal.reason;

        const flightStream = await params.renderRscStream(info);
        if (info.signal.aborted) {
          void flightStream.cancel(info.signal.reason).catch(() => {});
          throw info.signal.reason;
        }

        if (info.acceptMode === 'flight') {
          instance?.bridgeHook?.lifecycle?.afterBridgeRender?.emit(info, {
            context: operationContext,
          });
          return createFlightOnlyResult(flightStream, info, {
            stylesheets,
            maxFrameBytes: params.maxFrameBytes,
            maxBufferedBytes: params.maxBufferedBytes,
          });
        }

        const [rawHtmlFlightStream, wireFlightStream] = flightStream.tee();
        const htmlFlightBranch = createAbortableBranch(rawHtmlFlightStream);
        const shellMarker = `${info.identifierPrefix}shell`;
        let htmlResult: BridgeRscHtmlRenderResult;
        try {
          const payload = params.decodeRscStream(htmlFlightBranch.stream, info);
          const shellElement = React.createElement(RscShell, {
            payload,
            marker: shellMarker,
          });
          htmlResult = await params.renderHtmlStream(shellElement, {
            ...info,
            shellMarker,
          });
        } catch (error) {
          void htmlFlightBranch.cancel(error);
          void wireFlightStream.cancel(error).catch(() => {});
          throw error;
        }

        instance?.bridgeHook?.lifecycle?.afterBridgeRender?.emit(info, {
          context: operationContext,
        });

        return normalizeBridgeSSR(
          {
            mode: 'rsc',
            stylesheets,
            stream: htmlResult.stream,
            flight: wireFlightStream,
            hydration: {
              snapshot: Promise.resolve({
                protocol: BRIDGE_RSC_SNAPSHOT_PROTOCOL,
                shellMarker,
              }),
              updates: createEmptyUpdatesStream(),
              shellMarker,
            },
            abort(reason) {
              try {
                htmlResult.abort?.(reason);
              } finally {
                void htmlFlightBranch.cancel(reason);
                void wireFlightStream.cancel(reason).catch(() => {});
              }
            },
          },
          info,
          {
            maxFrameBytes: params.maxFrameBytes,
            maxBufferedBytes: params.maxBufferedBytes,
          },
        );
      },
    };
  };
}

export type {
  BridgeProvider,
  BridgeProviderInstance,
  BridgeSSRRequest,
  BridgeSSRMessage,
  BridgeSSRMessageResult,
  BridgeServiceAcceptMode,
  BridgeStreamMode,
  BridgeFlightEncoding,
  BridgeHydrationMode,
} from './types';
