import { version as reactVersion } from 'react';
import type {
  BridgeSSRMessage,
  BridgeSSRMessageResult,
  BridgeSSRRequest,
  BridgeSSRResult,
} from '../ssr';
import { createHTMLFramer, type HTMLFrame } from './frames.server';
import { encodeFlightFrames } from './flight-encoding';
import { createReactStreamScriptIsolator } from './script-isolation.server';
import { channel } from './message-channel.server';
import type { BridgeServerPlatform } from './platform';
import { edgePlatform } from './platform.edge';

import {
  BRIDGE_PRODUCER_PROTOCOL,
  assertSerializedMessageField,
  type BridgeServiceClient,
} from '../service/protocol';
export { BRIDGE_PRODUCER_PROTOCOL } from '../service/protocol';

export interface BridgeSSRFlightOnlyInput {
  client?: BridgeServiceClient;
  mode: 'rsc';
  stylesheets?: string[];
  stream?: undefined;
  snapshot?: undefined;
  hydration?: undefined;
  flight: ReadableStream<Uint8Array>;
  abort(reason?: unknown): void;
}

export interface NormalizeBridgeSSROptions {
  maxFrameBytes?: number;
  maxBufferedBytes?: number;
  hydrationMode?: 'progressive' | 'complete' | 'flight';
}

/** Build a platform-specialized normalizeBridgeSSR (native Buffer on Node, Web APIs on Edge). */
export function createNormalizeBridgeSSR(platform: BridgeServerPlatform) {
  return async function normalizeBridgeSSR(
    result: BridgeSSRResult | BridgeSSRFlightOnlyInput | BridgeSSRMessageResult,
    info: BridgeSSRRequest,
    options: NormalizeBridgeSSROptions = {},
  ): Promise<BridgeSSRMessageResult> {
    if ('protocol' in result) {
      if (result.protocol !== BRIDGE_PRODUCER_PROTOCOL)
        throw Error('Unsupported Bridge producer message protocol');
      return result;
    }
    const raw = result;
    const maxFrameBytes = options.maxFrameBytes ?? 2 * 1024 * 1024;
    const maxBufferedBytes = options.maxBufferedBytes ?? 4 * 1024 * 1024;
    if (
      ![maxFrameBytes, maxBufferedBytes].every(
        (value) => Number.isSafeInteger(value) && value > 0,
      )
    )
      throw Error('Bridge producer byte limits must be positive integers');
    void raw.snapshot?.catch(() => {});
    void raw.hydration?.snapshot.catch(() => {});
    for (const snapshot of new Set([raw.snapshot, raw.hydration?.snapshot])) {
      if (snapshot) info.work?.track(snapshot);
    }
    const flightOnly = options.hydrationMode === 'flight' || !raw.stream;
    const hydration =
      flightOnly || options.hydrationMode === 'complete'
        ? undefined
        : raw.hydration;
    const snapshot = flightOnly || hydration ? undefined : raw.snapshot;
    let rejectInterrupted!: (reason: unknown) => void;
    const interrupted = new Promise<never>((_, reject) => {
      rejectInterrupted = reject;
    });
    void interrupted.catch(() => {});
    let htmlReader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    let updatesReader: ReadableStreamDefaultReader<unknown> | undefined;
    let flightReader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    let started = false;
    let stopped = false;
    let aborted = false;
    const cleanup = () => info.signal.removeEventListener('abort', onAbort);
    const abort = (reason: unknown = Error('Bridge producer cancelled')) => {
      if (aborted) return;
      aborted = true;
      stopped = true;
      cleanup();
      const failure = reason instanceof Error ? reason : Error(String(reason));
      rejectInterrupted(failure);
      output.fail(failure);
      try {
        raw.abort(failure);
      } catch {
        // Framework abort failure must not prevent stream cleanup.
      } finally {
        if (htmlReader) void htmlReader.cancel(failure).catch(() => {});
        else void raw.stream?.cancel(failure).catch(() => {});
        if (updatesReader) void updatesReader.cancel(failure).catch(() => {});
        else void raw.hydration?.updates.cancel(failure).catch(() => {});
        if (flightReader) void flightReader.cancel(failure).catch(() => {});
        else void raw.flight?.cancel(failure).catch(() => {});
      }
    };
    const onAbort = () => abort(info.signal.reason);
    const output = channel<BridgeSSRMessage>(
      { bytes: 0, limit: maxBufferedBytes },
      abort,
      () => {
        if (started || stopped) return;
        started = true;
        const producing = produce();
        info.work?.track(producing);
      },
    );
    info.signal.addEventListener('abort', onAbort, { once: true });
    if (info.signal.aborted) onAbort();
    const wait = <T>(promise: Promise<T>) =>
      Promise.race([info.work?.track(promise) ?? promise, interrupted]);
    if (stopped) await interrupted;
    if (flightOnly && !raw.flight) {
      const failure = Error(
        'Flight-only Bridge hydration requires a flight stream',
      );
      abort(failure);
      throw failure;
    }
    if (!flightOnly && !hydration && !snapshot) {
      const failure = Error(
        'Complete Bridge hydration requires a final snapshot',
      );
      abort(failure);
      throw failure;
    }
    if (hydration && !hydration.shellMarker) {
      const failure = Error('Incomplete producer hydration metadata');
      abort(failure);
      throw failure;
    }
    const send = (message: BridgeSSRMessage, precomputedBytes?: number) => {
      if (stopped) throw Error('Bridge producer is closed');
      if (message.type === 'done') {
        output.push(message, 15);
        return;
      }
      if (message.type === 'flight' && precomputedBytes !== undefined) {
        output.push(message, precomputedBytes);
        return;
      }
      const text = JSON.stringify(message);
      // HTML is already an owned immutable string. Data must still be captured
      // now, including toJSON, undefined-field validation and mutation isolation.
      const serialized =
        message.type === 'html' || message.type === 'flight'
          ? message
          : (JSON.parse(text) as BridgeSSRMessage);
      assertSerializedMessageField(message.type, serialized, 'producer');
      output.push(serialized, platform.utf8ByteLength(text));
    };
    const mode = flightOnly
      ? 'rsc'
      : raw.mode || (raw.flight ? 'rsc' : undefined);
    async function produce() {
      let updatesTask: Promise<void> | undefined;
      let readyTask: Promise<void> | undefined;
      let flightTask: Promise<void> | undefined;
      // In progressive hydration mode, keep pulling `raw.flight` immediately
      // (preventing `tee()` backpressure from stalling HTML SSR), but buffer
      // pre-shell Flight frames under `maxBufferedBytes` until `{ type: 'ready' }`
      // has been emitted so first-screen HTML pixels always stream before Flight.
      let flightReleased = !hydration;
      const pendingFlight: Array<{
        frame: Extract<BridgeSSRMessage, { type: 'flight' }>;
        wireBytes: number;
      }> = [];
      let pendingFlightBytes = 0;
      const flushPendingFlight = () => {
        if (flightReleased) return;
        flightReleased = true;
        if (!pendingFlight.length) return;
        const queued = pendingFlight.splice(0, pendingFlight.length);
        pendingFlightBytes = 0;
        for (const { frame, wireBytes } of queued) {
          send(frame, wireBytes);
        }
      };
      const startFlight = () => {
        if (!raw.flight) return;
        flightReader = raw.flight.getReader();
        const reader = flightReader;
        flightTask = (async () => {
          while (true) {
            const next = await wait(reader.read());
            if (next.done) break;
            if (!next.value || next.value.byteLength === 0) continue;
            for (const { frame, wireBytes } of encodeFlightFrames(
              next.value,
              maxFrameBytes,
            )) {
              if (flightReleased) {
                send(frame, wireBytes);
              } else {
                if (pendingFlightBytes + wireBytes > maxBufferedBytes) {
                  throw Error(
                    'Bridge producer flight buffer exceeded maxBufferedBytes before shell ready',
                  );
                }
                pendingFlightBytes += wireBytes;
                pendingFlight.push({ frame, wireBytes });
              }
            }
          }
        })();
        void flightTask.catch(abort);
      };
      const startUpdates = (forward: boolean) => {
        if (!raw.hydration) return;
        updatesReader = raw.hydration.updates.getReader();
        const reader = updatesReader;
        updatesTask = (async () => {
          while (true) {
            const next = await wait(reader.read());
            if (next.done) break;
            if (forward) send({ type: 'update', value: next.value });
          }
        })();
        // A rejected data stream must unblock a stalled HTML stream too.
        void updatesTask.catch(abort);
      };
      try {
        if (flightOnly) {
          startFlight();
          await flightTask;
          send({ type: 'done' });
          stopped = true;
          cleanup();
          output.close();
          return;
        }
        const htmlStream = raw.stream!;
        const decoder = new TextDecoder('utf-8');
        const isolate = createReactStreamScriptIsolator(
          info.identifierPrefix,
          info.identifierPrefix,
          platform.encodeHex,
        );
        let ready = false;
        const emitFrame = ({ html, scripts, hasShellMarker }: HTMLFrame) => {
          send({
            type: 'html',
            html: isolate(html, scripts),
          });
          if (hydration && !ready && hasShellMarker) {
            ready = true;
            readyTask = (async () => {
              const initial = await wait(hydration.snapshot);
              if (initial === undefined)
                throw Error('Incomplete producer hydration metadata');
              send({ type: 'ready', snapshot: initial });
              flushPendingFlight();
              startUpdates(true);
            })();
            void readyTask.catch(abort);
          }
        };
        const framer = createHTMLFramer<HTMLFrame>(
          {
            maxFrameBytes,
            includeMetadata: true,
            shellMarker: hydration?.shellMarker,
            // React 19.2+ treats $? as abandoned once its owner document finishes.
            // $~ is its native queued boundary and retains _reactRetry after load.
            independentSuspense:
              Number(reactVersion.split('.')[0]) === 19 &&
              Number(reactVersion.split('.')[1]) >= 2,
          },
          emitFrame,
          platform.utf8ByteLength,
        );
        htmlReader = htmlStream.getReader();
        startFlight();
        if (!hydration) startUpdates(false);
        while (true) {
          const next = await wait(htmlReader.read());
          if (next.done) break;
          framer.write(decoder.decode(next.value, { stream: true }));
        }
        framer.end(decoder.decode());
        if (hydration && !ready)
          throw Error('Missing Bridge application shell marker');
        await readyTask;
        await updatesTask;
        await flightTask;
        if (snapshot) {
          send({ type: 'data', snapshot: await wait(snapshot) });
        }
        send({ type: 'done' });
        stopped = true;
        cleanup();
        output.close();
      } catch (reason) {
        abort(reason);
      } finally {
        pendingFlight.length = 0;
        pendingFlightBytes = 0;
        await readyTask?.catch(() => {});
        await updatesTask?.catch(() => {});
        await flightTask?.catch(() => {});
        htmlReader?.releaseLock();
        updatesReader?.releaseLock();
        flightReader?.releaseLock();
      }
    }
    return {
      protocol: BRIDGE_PRODUCER_PROTOCOL,
      ...(mode ? { mode } : {}),
      stylesheets: raw.stylesheets,
      client: raw.client,
      hydration: flightOnly ? 'flight' : hydration ? 'progressive' : 'complete',
      messages: output.stream,
      abort,
    };
  };
}

/** Default WinterTC-safe producer stream normalizer. */
export const normalizeBridgeSSR = createNormalizeBridgeSSR(edgePlatform);
