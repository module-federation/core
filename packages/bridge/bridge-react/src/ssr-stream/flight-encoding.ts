import { utf8ByteLength } from './utf8';

export type BridgeFlightEncoding = 'utf8' | 'base64';

export type EncodedFlightFrame = {
  frame: {
    type: 'flight';
    data: string;
    encoding?: BridgeFlightEncoding;
  };
  wireBytes: number;
};

const textEncoder = new TextEncoder();
// `ignoreBOM: true` is mandatory: stream chunk boundaries are arbitrary, so a
// chunk starting with 0xEF 0xBB 0xBF must preserve all 3 bytes verbatim.
const textDecoderFatal = new TextDecoder('utf-8', {
  fatal: true,
  ignoreBOM: true,
});

const BASE64_CHUNK_SIZE = 0x2000;
const FRAME_ENVELOPE_RESERVE_BYTES = 64;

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

function serializedFlightDataBytes(data: string): number {
  return utf8ByteLength(JSON.stringify(data).replace(/</g, '\\u003c'));
}

/**
 * Encode raw Flight bytes into a JSON-safe wire string without Node Buffer.
 * Valid UTF-8 chunks stay compact as plain UTF-8 unless control/escaped
 * characters make JSON escaping significantly larger than base64; split
 * multi-byte sequences or binary RSC rows fall back to base64.
 */
export function encodeFlightChunk(bytes: Uint8Array): {
  data: string;
  encoding?: BridgeFlightEncoding;
} {
  try {
    const decoded = textDecoderFatal.decode(bytes);
    if (bytes.byteLength >= 32) {
      const base64Len = Math.ceil(bytes.byteLength / 3) * 4 + 22;
      if (serializedFlightDataBytes(decoded) > base64Len) {
        return { data: bytesToBase64(bytes), encoding: 'base64' };
      }
    }
    return { data: decoded };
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

/** Split oversized chunks by raw byte count. */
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

/**
 * Lazily split and encode a Flight chunk one frame at a time so:
 * 1. Every emitted wire frame (including JSON/HTML script escaping and NDJSON
 *    delimiter) is strictly `<= maxFrameBytes` (throwing if `maxFrameBytes` is
 *    too small to fit even a 1-byte frame envelope).
 * 2. Callers enforcing `maxBufferedBytes` or stream backpressure stop encoding
 *    immediately without materializing the entire input chunk in memory first.
 */
export function* encodeFlightFrames(
  bytes: Uint8Array,
  maxFrameBytes: number,
): Generator<EncodedFlightFrame, void, unknown> {
  if (bytes.byteLength === 0) return;
  const payloadBudget = Math.max(
    1,
    maxFrameBytes - FRAME_ENVELOPE_RESERVE_BYTES,
  );
  const initialMaxSlice = Math.max(1, Math.floor((payloadBudget * 3) / 4));

  for (let offset = 0; offset < bytes.byteLength; offset += initialMaxSlice) {
    const windowSlice = bytes.subarray(
      offset,
      Math.min(offset + initialMaxSlice, bytes.byteLength),
    );
    const pending: Uint8Array[] = [windowSlice];

    while (pending.length > 0) {
      const slice = pending.pop()!;
      const encoded = encodeFlightChunk(slice);
      const frame: EncodedFlightFrame['frame'] = {
        type: 'flight',
        data: encoded.data,
        ...(encoded.encoding ? { encoding: encoded.encoding } : {}),
      };
      const wireBytes =
        utf8ByteLength(JSON.stringify(frame).replace(/</g, '\\u003c')) + 1;

      if (wireBytes <= maxFrameBytes) {
        yield { frame, wireBytes };
        continue;
      }

      if (slice.byteLength <= 1) {
        throw new Error('Flight frame exceeds limit');
      }

      const mid = slice.byteLength >> 1;
      pending.push(slice.subarray(mid));
      pending.push(slice.subarray(0, mid));
    }
  }
}
