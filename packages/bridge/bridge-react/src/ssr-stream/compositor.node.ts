import { once } from 'node:events';
import { PassThrough, type Readable } from 'node:stream';
import { StringDecoder } from 'node:string_decoder';
import {
  createBridgeSSRSession,
  formatBridgeFrameScript,
  type BridgeSSRControllerOptions,
} from './compositor-core';
import { attachReadableStreamTransport } from './compositor.server';
import { createHostPieceSplitter } from './host-stream';
import { nodePlatform } from './platform.node';

export type { BridgeSSRControllerOptions } from './compositor-core';

/** Native Node.js Bridge SSR compositor using PassThrough directly (zero Web Stream bridging). */
export function createBridgeSSRController(options: BridgeSSRControllerOptions) {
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
      const isolate = session.createHostIsolator();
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

      const pendingPieces: string[] = [];
      const splitter = createHostPieceSplitter(
        options.shellEndMarker,
        undefined,
        (piece) => {
          pendingPieces.push(piece);
        },
        nodePlatform.utf8ByteLength,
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
          splitter.write(text);
          while (pendingPieces.length) {
            await write(isolate(pendingPieces.shift()!));
            releaseShell();
          }
        }
        splitter.end(decoder.end());
        while (pendingPieces.length) {
          await write(isolate(pendingPieces.shift()!));
          releaseShell();
        }
        await session.drainJobs();
        session.finish();
        if (!output.destroyed) output.end();
      })().catch((error) => output.destroy(error));
      options.work?.track(pump);

      return output;
    },
  };
}
