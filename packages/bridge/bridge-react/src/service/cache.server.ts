import { encodeUtf8 } from '../ssr-stream/utf8';

export interface BridgeServiceCacheOptions {
  /** Absolute lifetime of a completed render, measured from cache insertion. */
  maxAgeMs: number;
  /** Maximum number of completed renders retained. Defaults to 128 in Node, 64 in Edge isolates. */
  maxEntries?: number;
  /** Maximum retained transcript bytes. Defaults to 32 MiB in Node, 4 MiB in Edge isolates. */
  maxBytes?: number;
  /** Maximum bytes for one transcript. Defaults to min(1 MiB, maxBytes) in Node, min(512 KiB, maxBytes) in Edge isolates. */
  maxEntryBytes?: number;
  /** Explicit runtime budget preset; inferred from the host runtime when omitted. */
  runtime?: 'node' | 'edge';
}

type Entry = {
  chunks: Uint8Array[];
  bytes: number;
  expiresAt: number;
};

const NODE_DEFAULTS = {
  maxEntries: 128,
  maxBytes: 32 * 1024 * 1024,
  maxEntryBytes: 1024 * 1024,
} as const;

const EDGE_DEFAULTS = {
  maxEntries: 64,
  maxBytes: 4 * 1024 * 1024,
  maxEntryBytes: 512 * 1024,
} as const;

function detectEdgeRuntime(): boolean {
  const g = globalThis as Record<string, unknown>;
  if (typeof g.EdgeRuntime !== 'undefined') return true;
  if (typeof g.WebSocketPair !== 'undefined') return true;
  const nav = g.navigator as { userAgent?: string } | undefined;
  if (nav?.userAgent === 'Cloudflare-Workers') return true;
  const proc = g.process as { versions?: { node?: string } } | undefined;
  return !proc?.versions?.node;
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/** Synchronous FIPS 180-4 SHA-256 over UTF-8 bytes (zero node:crypto dependency). */
function sha256Hex(input: string): string {
  const data = encodeUtf8(input);
  const len = data.length;
  const bitLen = len * 8;
  const paddedLen = ((len + 9 + 63) >> 6) << 6;
  const padded = new Uint8Array(paddedLen);
  padded.set(data);
  padded[len] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 =
        ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^
        ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^
        (w[i - 15] >>> 3);
      const s1 =
        ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^
        ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^
        (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 =
        ((e >>> 6) | (e << 26)) ^
        ((e >>> 11) | (e << 21)) ^
        ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 =
        ((a >>> 2) | (a << 30)) ^
        ((a >>> 13) | (a << 19)) ^
        ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((word) => word.toString(16).padStart(8, '0'))
    .join('');
}

function positiveInteger(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value <= 0)
    throw new Error(
      `Bridge service cache ${name} must be a positive safe integer.`,
    );
  return value;
}

/**
 * Request-local streams never enter this store. The handler commits a transcript
 * only after successful completion, and every reader receives independent bytes.
 */
export function createBridgeServiceCache(options: BridgeServiceCacheOptions) {
  const isEdge =
    options.runtime !== undefined
      ? options.runtime === 'edge'
      : detectEdgeRuntime();
  const defaults = isEdge ? EDGE_DEFAULTS : NODE_DEFAULTS;
  const maxAgeMs = positiveInteger(options.maxAgeMs, 'maxAgeMs');
  const maxEntries = positiveInteger(
    options.maxEntries ?? defaults.maxEntries,
    'maxEntries',
  );
  const maxBytes = positiveInteger(
    options.maxBytes ?? defaults.maxBytes,
    'maxBytes',
  );
  const maxEntryBytes = positiveInteger(
    options.maxEntryBytes ?? Math.min(defaults.maxEntryBytes, maxBytes),
    'maxEntryBytes',
  );
  if (maxEntryBytes > maxBytes)
    throw new Error(
      'Bridge service cache maxEntryBytes must not exceed maxBytes.',
    );

  const entries = new Map<string, Entry>();
  let bytes = 0;
  const remove = (key: string) => {
    const entry = entries.get(key);
    if (!entry) return;
    bytes -= entry.bytes;
    entries.delete(key);
  };
  return {
    maxEntries,
    maxBytes,
    maxEntryBytes,
    /** Hash the complete serialized request; no field is selected or rewritten. */
    key(input: string): string {
      return sha256Hex(input);
    },
    get(key: string, maxReplayBytes?: number): Uint8Array[] | undefined {
      const entry = entries.get(key);
      if (!entry) return;
      if (entry.expiresAt <= Date.now()) {
        remove(key);
        return;
      }
      // Reject before copying; a caller with a larger budget can still reuse it.
      if (maxReplayBytes !== undefined && entry.bytes > maxReplayBytes) return;
      entries.delete(key);
      entries.set(key, entry);
      return entry.chunks.map((chunk) => new Uint8Array(chunk));
    },
    set(key: string, chunks: readonly Uint8Array[]): boolean {
      let size = 0;
      for (const chunk of chunks) {
        size += chunk.byteLength;
        if (size > maxEntryBytes) return false;
      }
      const copy = chunks
        .filter((chunk) => chunk.byteLength > 0)
        .map((chunk) => new Uint8Array(chunk));
      const now = Date.now();
      // Expired entries may occur anywhere in LRU order after cache reads.
      for (const [entryKey, entry] of entries)
        if (entry.expiresAt <= now) remove(entryKey);
      remove(key);
      while (entries.size >= maxEntries || bytes + size > maxBytes)
        remove(entries.keys().next().value!);
      entries.set(key, {
        chunks: copy,
        bytes: size,
        expiresAt: now + maxAgeMs,
      });
      bytes += size;
      return true;
    },
  };
}
