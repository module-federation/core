export interface BridgeCacheLimits {
  readonly maxEntries: number;
  readonly maxBytes: number;
  readonly maxEntryBytes: number;
}

/** Thin runtime primitives injected by .node (native Node APIs) and .edge (pure WinterTC). */
export interface BridgeServerPlatform {
  readonly runtime: 'node' | 'edge';
  readonly defaultCacheLimits: BridgeCacheLimits;
  utf8ByteLength(text: string): number;
  encodeUtf8(text: string): Uint8Array;
  encodeHex(text: string): string;
  concatBytes(chunks: readonly Uint8Array[], totalLength?: number): Uint8Array;
  sha256Hex(text: string): string;
  randomUUID(): string;
}
