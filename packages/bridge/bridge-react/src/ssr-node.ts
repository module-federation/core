import { once } from 'node:events';
import { PassThrough, type Readable } from 'node:stream';
import {
  createBridgeSSRController as createWebBridgeSSRController,
  type BridgeSSRControllerOptions,
} from './ssr-stream/compositor.server';

export type { BridgeSSRControllerOptions } from './ssr-stream/compositor.server';
export { normalizeBridgeSSR } from './ssr-stream/producer.server';
export { BridgeSSRContext } from './ssr';
export type * from './ssr';

/** Node stream adapter over the WinterTC Web Stream Bridge SSR compositor. */
export function createBridgeSSRController(options: BridgeSSRControllerOptions) {
  const controller = createWebBridgeSSRController(options);
  let activeOutput: PassThrough | undefined;
  let activeInput: Readable | undefined;
  let aborted = false;

  const abort = (reason?: unknown) => {
    if (aborted) return;
    aborted = true;
    options.request.signal.removeEventListener('abort', onRequestAbort);
    controller.abort(reason);
    activeOutput?.destroy();
    activeInput?.destroy();
  };
  const onRequestAbort = () => abort(options.request.signal.reason);
  options.request.signal.addEventListener('abort', onRequestAbort, {
    once: true,
  });
  if (options.request.signal.aborted) onRequestAbort();

  return {
    context: controller.context,
    abort,
    getBootstrap: controller.getBootstrap,
    processReadableStream: controller.processReadableStream,
    processStream(input: Readable): PassThrough {
      const output = new PassThrough();
      activeOutput = output;
      activeInput = input;

      let cancelled = false;
      const onData = (chunk: Uint8Array | string) => {
        if (cancelled) return;
        const bytes =
          typeof chunk === 'string'
            ? new TextEncoder().encode(chunk)
            : new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength);
        inputController.enqueue(bytes);
      };
      const onEnd = () => {
        if (cancelled) return;
        try {
          inputController.close();
        } catch {
          // Stream already errored or cancelled.
        }
      };
      const onError = (error: unknown) => {
        if (cancelled) return;
        try {
          inputController.error(error);
        } catch {
          // Stream already closed or cancelled.
        }
        output.destroy(error instanceof Error ? error : Error(String(error)));
      };
      const detachInput = () => {
        input.off('data', onData);
        input.off('end', onEnd);
        input.off('error', onError);
      };

      let inputController!: ReadableStreamDefaultController<Uint8Array>;
      const webInput = new ReadableStream<Uint8Array>({
        start(streamController) {
          inputController = streamController;
          input.on('data', onData);
          input.once('end', onEnd);
          input.once('error', onError);
        },
        cancel() {
          cancelled = true;
          detachInput();
          input.destroy();
        },
      });

      const webOutput = controller.processReadableStream(webInput);
      const reader = webOutput.getReader();
      const closed = new AbortController();

      output.once('close', () => {
        cancelled = true;
        detachInput();
        closed.abort();
        options.request.signal.removeEventListener('abort', onRequestAbort);
        void reader.cancel(Error('Host response closed')).catch(() => {});
        input.destroy();
      });

      const pumping = (async () => {
        try {
          while (true) {
            const next = await reader.read();
            if (next.done) break;
            if (output.destroyed) return;
            if (!output.write(next.value)) {
              await once(output, 'drain', { signal: closed.signal });
            }
          }
          if (!output.destroyed) {
            options.request.signal.removeEventListener('abort', onRequestAbort);
            output.end();
          }
        } catch (error) {
          if (!output.destroyed && !closed.signal.aborted) {
            output.destroy(
              error instanceof Error ? error : Error(String(error)),
            );
          }
        } finally {
          reader.releaseLock();
        }
      })();
      options.work?.track(pumping);

      return output;
    },
  };
}
