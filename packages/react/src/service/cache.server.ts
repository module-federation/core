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
  /**
   * Optional case-insensitive allowlist of `request.headers` names (or prefix
   * wildcards ending with `'*'`, e.g. `'x-region-*'`) included in the render cache key.
   *
   * - `undefined` (default): ALL effective `request.headers` are included in the cache key.
   * - `string[]` (e.g. `['accept-language', 'x-region']` or `[]`): only matching headers
   *   vary the cache key, while non-matching headers (e.g. `'cookie'`, `'authorization'`)
   *   are still passed intact to `validate()` and `render()` on a cache miss.
   */
  varyHeaders?: readonly string[];
}

const VALID_HEADER_TOKEN_RE = /^[!#$%&'*+\-.^_`|~0-9a-z]+$/;

function normalizeHeaderPattern(raw: unknown, label: string): string {
  if (typeof raw !== 'string') {
    throw new Error(
      `Bridge service ${label} entries must be non-empty strings (header names or prefix wildcards such as "x-gw-*").`,
    );
  }
  const normalized = raw.trim().toLowerCase();
  if (!normalized) {
    throw new Error(
      `Bridge service ${label} entries must be non-empty strings.`,
    );
  }
  if (normalized.includes('*')) {
    if (
      normalized === '*' ||
      !normalized.endsWith('*') ||
      normalized.indexOf('*') !== normalized.length - 1
    ) {
      throw new Error(
        `Invalid Bridge service ${label} pattern '${raw}'. Only prefix wildcards ending with '*' (such as 'x-gw-*') are supported.`,
      );
    }
    const prefix = normalized.slice(0, -1);
    if (!VALID_HEADER_TOKEN_RE.test(prefix)) {
      throw new Error(`Invalid Bridge service ${label} pattern '${raw}'.`);
    }
    return normalized;
  }
  if (!VALID_HEADER_TOKEN_RE.test(normalized)) {
    throw new Error(`Invalid Bridge service ${label} header name '${raw}'.`);
  }
  return normalized;
}

/** Validate and normalize case-insensitive header names / trailing-prefix wildcard patterns. */
export function normalizeBridgeServiceHeaderPatterns(
  patterns: unknown,
  label: string,
): string[] | undefined {
  if (patterns === undefined) return undefined;
  if (!Array.isArray(patterns)) {
    throw new Error(
      `Bridge service ${label} must be a string[] of header names or prefix wildcards (such as "x-gw-*").`,
    );
  }
  return [
    ...new Set(patterns.map((entry) => normalizeHeaderPattern(entry, label))),
  ];
}

/** Compile normalized header patterns into a case-insensitive predicate. */
export function compileBridgeServiceHeaderMatcher(
  patterns: readonly string[],
): (name: string) => boolean {
  if (!patterns.length) return () => false;
  const exact = new Set<string>();
  const prefixes: string[] = [];
  for (const pattern of patterns) {
    if (pattern.endsWith('*')) {
      prefixes.push(pattern.slice(0, -1));
    } else {
      exact.add(pattern);
    }
  }
  return (name: string) => {
    const lower = name.toLowerCase();
    return (
      exact.has(lower) || prefixes.some((prefix) => lower.startsWith(prefix))
    );
  };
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
    const varyHeaders = normalizeBridgeServiceHeaderPatterns(
      options.varyHeaders,
      'cache varyHeaders',
    );
    const matchesVaryHeader =
      varyHeaders !== undefined
        ? compileBridgeServiceHeaderMatcher(varyHeaders)
        : undefined;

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
      varyHeaders,
      matchesVaryHeader,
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
