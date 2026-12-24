import {
  createBridgeSSRSession,
  createHostPieceWriter,
  formatBridgeFrameScript,
  withAbort,
  type BridgeSSRControllerOptions,
} from './compositor-core';
import { createDocumentPieceWriter } from './document-stream';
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

  const document =
    options.shellEndMarker === undefined
      ? createDocumentPieceWriter(session, write, releaseShell)
      : undefined;
  const host =
    document ??
    createHostPieceWriter(
      session,
      options.shellEndMarker!,
      platform.utf8ByteLength,
      write,
      releaseShell,
    );
  inputReader = input.getReader();

  const pump = (async () => {
    try {
      while (true) {
        const next = await withAbort(inputReader.read(), closed.signal);
        if (next.done) break;
        await host.write(
          typeof next.value === 'string'
            ? next.value
            : decoder.decode(next.value, { stream: true }),
        );
      }
      await host.end(decoder.decode());
      await session.drainJobs();
      await document?.closeDocument();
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

/** Compose a native Web transform with a backpressure-aware output pump.
 * Remote jobs can emit while the host is idle, and output cancellation travels
 * through the pump to the native input stream and the Service jobs. */
class BridgeSSRTransform extends TransformStream<Uint8Array, Uint8Array> {
  private readonly output: ReadableStream<Uint8Array>;

  constructor(
    session: ReturnType<typeof createBridgeSSRSession>,
    options: BridgeSSRControllerOptions,
  ) {
    super();
    try {
      this.output = attachReadableStreamTransport(
        session,
        options,
        edgePlatform,
        super.readable,
      );
    } catch (reason) {
      void super.readable.cancel(reason).catch(() => {});
      this.output = new ReadableStream({
        start(controller) {
          controller.error(reason);
        },
      });
    }
  }

  override get readable() {
    return this.output;
  }
}

/** Pure WinterTC Web Stream Bridge SSR compositor (zero node:*, zero Buffer). */
export function createBridgeSSRController(options: BridgeSSRControllerOptions) {
  const session = createBridgeSSRSession(options, edgePlatform);
  return {
    context: session.context,
    abort: session.abort,
    getBootstrap: session.getBootstrap,
    createTransformStream(): TransformStream<Uint8Array, Uint8Array> {
      return new BridgeSSRTransform(session, options);
    },
    processReadableStream(
      input: ReadableStream<Uint8Array>,
    ): ReadableStream<Uint8Array> {
      if (options.request?.signal.aborted || options.signal?.aborted) {
        const reason = options.request?.signal.reason ?? options.signal?.reason;
        void input.cancel(reason).catch(() => {});
        return new ReadableStream({
          start(controller) {
            controller.error(reason);
          },
        });
      }
      return attachReadableStreamTransport(
        session,
        options,
        edgePlatform,
        input,
      );
    },
  };
}
