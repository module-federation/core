import * as React from 'react';
import type { BridgeOperationContext } from '@module-federation/bridge-shared';
import type {
  BridgeProvider,
  BridgeSSRMessageResult,
  BridgeSSRRequest,
} from './types';
import { federationRuntime } from './provider/plugin';
import {
  BRIDGE_RSC_SNAPSHOT_PROTOCOL,
  RscShell,
  type RscPayload,
} from './provider/rsc-shell';
import { normalizeBridgeSSR } from './ssr-stream/producer.server';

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
        if (reader) {
          const active = reader;
          reader = undefined;
          try {
            active.releaseLock();
          } catch {
            // Already released.
          }
        }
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
          return normalizeBridgeSSR(
            {
              mode: 'rsc',
              stylesheets,
              flight: flightStream,
              abort(reason) {
                void flightStream.cancel(reason).catch(() => {});
              },
            },
            info,
            {
              hydrationMode: 'flight',
              maxFrameBytes: params.maxFrameBytes,
              maxBufferedBytes: params.maxBufferedBytes,
            },
          );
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
