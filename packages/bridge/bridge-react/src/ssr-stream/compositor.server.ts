import {
  createBridgeSSRSession,
  formatBridgeFrameScript,
  withAbort,
  type BridgeSSRControllerOptions,
} from './compositor-core';
import { createHostPieceSplitter } from './host-stream';
import type { BridgeServerPlatform } from './platform';
import { edgePlatform } from './platform.edge';

export type { BridgeSSRControllerOptions } from './compositor-core';

/** Pure Web ReadableStream transport shell shared by Edge and Web Stream callers. */
export function attachReadableStreamTransport(
  session: ReturnType<typeof createBridgeSSRSession>,
  options: BridgeSSRControllerOptions,
  platform: BridgeServerPlatform,
  input: ReadableStream<Uint8Array>,
): ReadableStream<Uint8Array> {
  const decoder = new TextDecoder('utf-8');
  const closed = new AbortController();
  const isolate = session.createHostIsolator();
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
    session.detachRequestAbort();
    closed.abort(failure);
    releaseShell();
    session.abort(failure);
    wakeDrain(failure);
    try {
      outputController.error(failure);
    } catch {
      // Stream already closed or cancelled.
    }
    if (inputReader) void inputReader.cancel(failure).catch(() => {});
    else void input.cancel(failure).catch(() => {});
  };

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
    const bytes =
      typeof chunk === 'string' ? platform.encodeUtf8(chunk) : chunk;
    outputController.enqueue(bytes);
    if ((outputController.desiredSize ?? 1) <= 0 && !outputClosed) {
      await new Promise<void>((resolve, reject) => {
        drainWaiters.push({ resolve, reject });
      });
    }
  };

  session.beginTransport({
    shellReady,
    emit: (id, frame) =>
      write(formatBridgeFrameScript(id, frame, options.nonce)),
    isClosed: () => outputClosed,
    onFatal: destroyOutput,
    onAbort: destroyOutput,
  });

  const pendingPieces: string[] = [];
  const splitter = createHostPieceSplitter(
    options.shellEndMarker,
    undefined,
    (piece) => {
      pendingPieces.push(piece);
    },
    platform.utf8ByteLength,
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
      await session.drainJobs();
      if (!outputClosed) {
        outputClosed = true;
        session.finish();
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
}

/** Pure WinterTC Web Stream Bridge SSR compositor (zero node:*, zero Buffer). */
export function createBridgeSSRController(options: BridgeSSRControllerOptions) {
  const session = createBridgeSSRSession(options, edgePlatform);
  return {
    context: session.context,
    abort: session.abort,
    getBootstrap: session.getBootstrap,
    processReadableStream(
      input: ReadableStream<Uint8Array>,
    ): ReadableStream<Uint8Array> {
      return attachReadableStreamTransport(
        session,
        options,
        edgePlatform,
        input,
      );
    },
  };
}
