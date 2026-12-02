import { createHash, randomUUID } from 'node:crypto';
import type { BridgeServerPlatform } from './platform';

/** Native Node.js platform primitives (Buffer + OpenSSL node:crypto). */
export const nodePlatform: BridgeServerPlatform = {
  runtime: 'node',
  defaultCacheLimits: {
    maxEntries: 128,
    maxBytes: 32 * 1024 * 1024,
    maxEntryBytes: 1024 * 1024,
  },
  utf8ByteLength(text: string): number {
    return Buffer.byteLength(text);
  },
  encodeUtf8(text: string): Uint8Array {
    return Buffer.from(text);
  },
  encodeHex(text: string): string {
    return Buffer.from(text).toString('hex');
  },
  concatBytes(chunks: readonly Uint8Array[], totalLength?: number): Uint8Array {
    return Buffer.concat(chunks, totalLength);
  },
  sha256Hex(text: string): string {
    return createHash('sha256').update(text).digest('hex');
  },
  randomUUID(): string {
    return randomUUID();
  },
};
