export type BridgeFlightEncoding = 'utf8' | 'base64';

const textEncoder = new TextEncoder();
const textDecoderFatal = new TextDecoder('utf-8', { fatal: true });

const BASE64_CHUNK_SIZE = 0x2000;

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let offset = 0; offset < bytes.byteLength; offset += BASE64_CHUNK_SIZE) {
    const slice = bytes.subarray(
      offset,
      Math.min(offset + BASE64_CHUNK_SIZE, bytes.byteLength),
    );
    let part = '';
    for (let i = 0; i < slice.byteLength; i++) {
      part += String.fromCharCode(slice[i]);
    }
    binary += part;
  }
  return btoa(binary);
}

function base64ToBytes(encoded: string): Uint8Array {
  const binary = atob(encoded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Encode raw Flight bytes into a JSON-safe wire string without Node Buffer.
 * Valid UTF-8 chunks stay compact as plain UTF-8; split multi-byte sequences
 * or binary RSC rows transparently fall back to base64 to preserve exact bytes.
 */
export function encodeFlightChunk(bytes: Uint8Array): {
  data: string;
  encoding?: BridgeFlightEncoding;
} {
  try {
    return { data: textDecoderFatal.decode(bytes) };
  } catch {
    return { data: bytesToBase64(bytes), encoding: 'base64' };
  }
}

export function decodeFlightChunk(
  data: string,
  encoding?: BridgeFlightEncoding,
): Uint8Array {
  if (encoding === 'base64') {
    return base64ToBytes(data);
  }
  return textEncoder.encode(data);
}

/** Split oversized chunks so serialized JSON flight frames stay below frame limits. */
export function sliceFlightBytes(
  bytes: Uint8Array,
  maxSliceBytes: number,
): Uint8Array[] {
  if (bytes.byteLength <= maxSliceBytes) {
    return [bytes];
  }
  const slices: Uint8Array[] = [];
  for (let offset = 0; offset < bytes.byteLength; offset += maxSliceBytes) {
    slices.push(
      bytes.subarray(
        offset,
        Math.min(offset + maxSliceBytes, bytes.byteLength),
      ),
    );
  }
  return slices;
}
