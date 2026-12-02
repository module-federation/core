const textEncoder = new TextEncoder();

/** Compute exact UTF-8 byte length of a JS string without allocating a buffer. */
export function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code <= 0x7f) {
      bytes += 1;
    } else if (code <= 0x7ff) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i++;
      } else {
        // Lone surrogate encodes to U+FFFD (3 UTF-8 bytes).
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

export function encodeUtf8(text: string): Uint8Array {
  return textEncoder.encode(text);
}

export function encodeHex(text: string): string {
  const bytes = textEncoder.encode(text);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export function concatBytes(
  chunks: readonly Uint8Array[],
  totalLength?: number,
): Uint8Array {
  const length =
    totalLength ?? chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
  const result = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}
