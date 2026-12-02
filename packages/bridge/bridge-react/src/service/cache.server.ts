import type { BridgeServerPlatform } from '../ssr-stream/platform';
import { edgePlatform } from '../ssr-stream/platform.edge';

export interface BridgeServiceCacheOptions {
  /** Absolute lifetime of a completed render, measured from cache insertion. */
  maxAgeMs: number;
  /** Maximum number of completed renders retained. Defaults to 128 in Node, 64 in Edge isolates. */
  maxEntries?: number;
  /** Maximum retained transcript bytes. Defaults to 32 MiB in Node, 4 MiB in Edge isolates. */
  maxBytes?: number;
  /** Maximum bytes for one transcript. Defaults to min(1 MiB, maxBytes) in Node, min(512 KiB, maxBytes) in Edge isolates. */
  maxEntryBytes?: number;
  /** Explicit runtime budget preset; defaults to the active platform ('node' or 'edge'). */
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
export function createBridgeServiceCacheForPlatform(
  platform: BridgeServerPlatform,
) {
  return function createBridgeServiceCache(options: BridgeServiceCacheOptions) {
    const defaults =
      options.runtime === 'node'
        ? NODE_DEFAULTS
        : options.runtime === 'edge'
          ? EDGE_DEFAULTS
          : platform.defaultCacheLimits;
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
        return platform.sha256Hex(input);
      },
      get(key: string, maxReplayBytes?: number): Uint8Array[] | undefined {
        const entry = entries.get(key);
        if (!entry) return;
        if (entry.expiresAt <= Date.now()) {
          remove(key);
          return;
        }
        // Reject before copying; a caller with a larger budget can still reuse it.
        if (maxReplayBytes !== undefined && entry.bytes > maxReplayBytes)
          return;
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
  };
}

/** Default WinterTC-safe cache factory (uses pure-TS SHA-256 and Edge defaults). */
export const createBridgeServiceCache =
  createBridgeServiceCacheForPlatform(edgePlatform);
