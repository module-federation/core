import { describe, expect, it } from '@rstest/core';
import { readNdjsonLines } from '../service/protocol';
import {
  createHTMLFramer,
  type HTMLFrame,
  type HTMLFramesOptions,
} from './frames.server';
import { createHostPieceSplitter } from './host-stream';
import {
  createReactStreamScriptIsolator,
  isolateReactStreamScripts,
} from './script-isolation.server';
import { encodeUtf8, utf8ByteLength } from './utf8';
import { streamFromChunks } from './__tests__/harness';

const MODERN_SHELL_MARKER = '&lt;!--&lt;?- SHELL_STREAM_END ?&gt;--&gt;';

function frameHTML<T extends string | HTMLFrame = string>(
  html: string,
  options: HTMLFramesOptions = {},
  chunkSize = 1,
): T[] {
  const bytes = encodeUtf8(html);
  const decoder = new TextDecoder('utf-8');
  const parts: T[] = [];
  const framer = createHTMLFramer<T>(options, (frame) => parts.push(frame));
  for (let i = 0; i < bytes.length; i += chunkSize) {
    framer.write(
      decoder.decode(bytes.subarray(i, i + chunkSize), { stream: true }),
    );
  }
  framer.end(decoder.decode());
  return parts;
}

function splitHostPieces(
  html: string,
  marker: string,
  maxFrameBytes?: number,
  chunkSize = 1,
): string[] {
  const bytes = encodeUtf8(html);
  const decoder = new TextDecoder('utf-8');
  const pieces: string[] = [];
  const splitter = createHostPieceSplitter(marker, maxFrameBytes, (piece) =>
    pieces.push(piece),
  );
  for (let i = 0; i < bytes.length; i += chunkSize) {
    splitter.write(
      decoder.decode(bytes.subarray(i, i + chunkSize), { stream: true }),
    );
  }
  splitter.end(decoder.decode());
  return pieces;
}

async function consumeNdjson(
  chunks: readonly (Uint8Array | string)[],
  maxBytes = 3 * 1024 * 1024,
) {
  const reader = streamFromChunks(chunks).getReader();
  const out: unknown[] = [];
  try {
    for await (const frame of readNdjsonLines(reader, maxBytes, {
      allowEmptyLines: true,
      requireObject: false,
    })) {
      out.push(frame);
    }
    return out;
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

describe('Bridge HTML framing', () => {
  it('queues independent React 19 boundaries while preserving scripts and split input', () => {
    const source =
      '<section><!--$?--><template id="B:0"></template><!--/$--><script>const literal="<!--$?-->"</script></section><!--$?-->';
    const parts = frameHTML<HTMLFrame>(source, {
      includeMetadata: true,
      independentSuspense: true,
    });
    expect(parts.map((part) => part.html).join('')).toBe(
      '<section><!--$~--><template id="B:0"></template><!--/$--><script>const literal="<!--$?-->"</script></section><!--$~-->',
    );
    const first = parts[0];
    expect(first.html.slice(first.scripts[0].start, first.scripts[0].end)).toBe(
      'const literal="<!--$?-->"',
    );
    expect(frameHTML(source).join('')).toBe(source);
  });

  it('preserves UTF-8, comments, void elements and scripts across byte boundaries', () => {
    const html =
      '<main><img src="x"><p>你好 &amp; 🌿</p><!--$?--><template id="B:0"></template><!--/$--></main><div hidden id="S:0">ready</div><script>if(1<2){window.x="</not-script>"}</script>';
    const parts = frameHTML(html);
    expect(parts.join('')).toBe(html);
    expect(parts).toHaveLength(3);
  });

  it('supports text and multi-root Fragments without completing broken tags', () => {
    const html = 'head &amp; text<div>one</div><div>two</div>tail';
    expect(frameHTML(html).join('')).toBe(html);
    expect(frameHTML('plain text')).toEqual(['plain text']);
  });

  it.each(['<div>unfinished', '<script>unfinished', 'text<!--unfinished'])(
    'rejects incomplete HTML at stream end: %s',
    (broken) => {
      expect(() => frameHTML(broken)).toThrow('Incomplete HTML');
    },
  );

  it('bounds complete as well as incomplete frames using bytes', () => {
    expect(() =>
      frameHTML(
        '<div>' + '中'.repeat(20) + '</div>',
        { maxFrameBytes: 60 },
        99,
      ),
    ).toThrow('exceeds limit');
    expect(() =>
      frameHTML('<main>' + 'x'.repeat(100), { maxFrameBytes: 32 }),
    ).toThrow('exceeds limit');
  });

  it('keeps the Host shell early and subsequent React segments atomic', () => {
    const pieces: string[] = [];
    const splitter = createHostPieceSplitter(
      MODERN_SHELL_MARKER,
      undefined,
      (piece) => pieces.push(piece),
    );
    const decoder = new TextDecoder('utf-8');
    const shell = '<main><div id="remote"></div></main>' + MODERN_SHELL_MARKER;
    for (const byte of encodeUtf8(shell)) {
      splitter.write(decoder.decode(Uint8Array.of(byte), { stream: true }));
    }
    expect(pieces).toEqual([shell]);
    const segment = '<div hidden id="S:0">结果 🌿</div>';
    const script = '<script>if(1<2){$RC("B:0","S:0")}</script>';
    splitter.write(segment + script);
    splitter.end(decoder.decode());
    expect(pieces).toEqual([shell, segment, script]);
  });

  it('reuses script offsets and decoded marker identity across fragmented Unicode HTML', () => {
    const html =
      'before<!-- marker -->' +
      '<section>中🌿<script nonce="x">$RC("remote-B:0","remote-S:0")</script>' +
      '<script src="app.js">$RC("remote-B:1","remote-S:1")</script>' +
      '<script type="application/json">{"helper":"$RC"}</script>' +
      '<template id="b&#45;shell"></template></section>' +
      '<script>$RC("remote-B:2","remote-S:2")</script>tail';
    const bytes = encodeUtf8(html);
    for (const size of [1, 7, bytes.length]) {
      const frames = frameHTML<HTMLFrame>(
        html,
        { includeMetadata: true, shellMarker: 'b-shell' },
        size,
      );
      expect(frames.map((frame) => frame.html).join('')).toBe(html);
      expect(
        frames
          .filter((frame) => frame.hasShellMarker)
          .map((frame) => frame.html),
      ).toEqual([expect.stringContaining('<section>')]);
      const isolate = createReactStreamScriptIsolator('a', 'remote-');
      expect(
        frames.map((frame) => isolate(frame.html, frame.scripts)).join(''),
      ).toBe(isolateReactStreamScripts(html, 'a', 'remote-'));
      expect(
        frames
          .flatMap((frame) => frame.scripts)
          .map((script) => script.executable),
      ).toEqual([true, false, false, true]);
    }
  });

  it('counts only the pending frame and finds a shell marker crossing chunk boundaries', () => {
    const fragment = '<p>中🌿</p>';
    const bytes = utf8ByteLength(fragment);
    expect(
      frameHTML(fragment.repeat(50), { maxFrameBytes: bytes }),
    ).toHaveLength(50);
    expect(() => frameHTML(fragment, { maxFrameBytes: bytes - 1 })).toThrow(
      'exceeds limit',
    );
    const shell = '中🌿'.repeat(20) + 'abababab-end';
    expect(
      splitHostPieces(shell + fragment, 'abababab-end', utf8ByteLength(shell)),
    ).toEqual([shell, fragment]);
    expect(() =>
      splitHostPieces(
        shell + fragment,
        'abababab-end',
        utf8ByteLength(shell) - 1,
      ),
    ).toThrow('Host shell exceeds limit');
  });
});

describe('Bridge transport framing', () => {
  it('bounds each Unicode line across single-byte chunks and decodes split NDJSON lines', async () => {
    const value = { html: '中🌿'.repeat(50) };
    const line = JSON.stringify(value);
    const singleBytes = Array.from(
      encodeUtf8(line + '\n\n' + line + '\n'),
      (b) => Uint8Array.of(b),
    );
    expect(await consumeNdjson(singleBytes, utf8ByteLength(line))).toEqual([
      value,
      value,
    ]);
    expect(await consumeNdjson(['{"type":"done"}\n'])).toEqual([
      { type: 'done' },
    ]);
    await expect(
      consumeNdjson(singleBytes, utf8ByteLength(line) - 1),
    ).rejects.toThrow('exceeds limit');
  });

  it.each([
    {
      label: 'invalid UTF-8',
      chunks: [Uint8Array.of(0xe4, 0x0a)],
      limit: 1024,
      message: /Invalid|UTF-8|JSON/i,
    },
    {
      label: 'truncated line',
      chunks: ['{"type":'],
      limit: 1024,
      message: /Truncated/,
    },
    {
      label: 'oversized Unicode line',
      chunks: ['{"html":"' + '中'.repeat(20) + '"}\n'],
      limit: 40,
      message: /exceeds limit/,
    },
  ])(
    'rejects malformed NDJSON stream: $label',
    async ({ chunks, limit, message }) => {
      await expect(consumeNdjson(chunks, limit)).rejects.toThrow(message);
    },
  );
});
