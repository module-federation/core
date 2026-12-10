import '@testing-library/jest-dom';
import {
  ReadableStream,
  TransformStream,
  WritableStream,
} from 'node:stream/web';
import { setImmediate as nodeSetImmediate } from 'node:timers';
import { TextDecoder, TextEncoder } from 'node:util';
import { MessageChannel, MessagePort } from 'node:worker_threads';

global.TextEncoder = TextEncoder as typeof global.TextEncoder;
global.TextDecoder = TextDecoder as typeof global.TextDecoder;
global.ReadableStream = ReadableStream as typeof global.ReadableStream;
global.TransformStream = TransformStream as typeof global.TransformStream;
global.WritableStream = WritableStream as typeof global.WritableStream;
global.setImmediate = (global.setImmediate ||
  nodeSetImmediate) as typeof global.setImmediate;
global.MessageChannel = (global.MessageChannel ||
  MessageChannel) as typeof global.MessageChannel;
global.MessagePort = (global.MessagePort ||
  MessagePort) as typeof global.MessagePort;

// eslint-disable-next-line @typescript-eslint/no-var-requires
const undici = require('undici');
global.Request = (global.Request || undici.Request) as typeof global.Request;
global.Response = (global.Response ||
  undici.Response) as typeof global.Response;
global.Headers = (global.Headers || undici.Headers) as typeof global.Headers;

if (
  typeof AbortSignal !== 'undefined' &&
  !AbortSignal.prototype.throwIfAborted
) {
  AbortSignal.prototype.throwIfAborted = function throwIfAborted() {
    if (this.aborted) {
      throw this.reason || new Error('Aborted');
    }
  };
}
