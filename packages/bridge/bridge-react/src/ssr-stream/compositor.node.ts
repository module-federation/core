import { once } from 'node:events';
import { PassThrough, Readable } from 'node:stream';
import { StringDecoder } from 'node:string_decoder';
import {
  createBridgeSSRSession,
  createHostPieceWriter,
  formatBridgeFrameScript,
  type BridgeSSRControllerOptions,
} from './compositor-core';
import {
  attachReadableStreamTransport,
  createBridgeSSRController as createWebController,
} from './compositor.server';
import { nodePlatform } from './platform.node';

export type { BridgeSSRControllerOptions } from './compositor-core';

/** Native Node.js Bridge SSR compositor using PassThrough directly (zero Web Stream bridging). */
export function createBridgeSSRController(options: BridgeSSRControllerOptions) {
  // Preserve the legacy Node stream cancellation behavior for anchored callers.
  const marker = options.shellEndMarker;
  if (marker === undefined) {
    const web = createWebController(options);
    return {
      ...web,
      processStream(input: Readable) {
        const output = new PassThrough();
        const readable = Readable.fromWeb(
          web.processReadableStream(
            Readable.toWeb(input) as ReadableStream<Uint8Array>,
          ) as Parameters<typeof Readable.fromWeb>[0],
        );
        readable.on('error', (error) => output.destroy(error));
        output.on('close', () => readable.destroy());
        return readable.pipe(output);
      },
    };
  }
  const session = createBridgeSSRSession(options, nodePlatform);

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
        nodePlatform,
        input,
      );
    },
    processStream(input: Readable): PassThrough {
      const output = new PassThrough();
      const closed = new AbortController();
      const decoder = new StringDecoder('utf8');
      let releaseShell!: () => void;
      const shellReady = new Promise<void>((resolve) => {
        releaseShell = resolve;
      });

      const write = async (chunk: string | Buffer) => {
        if (output.destroyed) throw Error('Host response closed');
        if (!output.write(chunk)) {
          await once(output, 'drain', { signal: closed.signal });
        }
      };

      session.beginTransport({
        shellReady,
        emit: (id, frame) =>
          write(formatBridgeFrameScript(id, frame, options.nonce)),
        isClosed: () => output.destroyed,
        onFatal: (error) => output.destroy(error),
        onAbort: () => {
          output.destroy();
          input.destroy();
        },
      });

      output.on('close', () => {
        session.detachRequestAbort();
        closed.abort();
        releaseShell();
        session.abort(Error('Host response closed'));
        input.destroy();
      });
      input.on('error', (error) => output.destroy(error));

      const host = createHostPieceWriter(
        session,
        marker,
        nodePlatform.utf8ByteLength,
        write,
        releaseShell,
      );

      const pump = (async () => {
        for await (const chunk of input) {
          if (output.destroyed) return;
          const text =
            typeof chunk === 'string'
              ? chunk
              : decoder.write(
                  Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk),
                );
          await host.write(text);
        }
        await host.end(decoder.end());
        await session.drainJobs();
        session.finish();
        if (!output.destroyed) output.end();
      })().catch((error) => output.destroy(error));
      options.work?.track(pump);

      return output;
    },
  };
}
