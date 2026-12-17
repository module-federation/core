import * as React from 'react';
import { PassThrough, Readable } from 'node:stream';
import { describe, expect, it, rstest } from '@rstest/core';
import { JSDOM } from 'jsdom';
import { renderToPipeableStream } from 'react-dom/server';
import { createBridgeRscServerComponent } from '../rsc-server';
import {
  collectBytes,
  collectStream as collectMessages,
  makeSSRRequest,
} from '../ssr-stream/__tests__/harness';
import { createBridgeServiceHandler } from './http.server';
import { fetchBridgeService } from './fetch';
import { BRIDGE_PRODUCER_PROTOCOL } from './protocol';
import { bridgeStreamBootstrap } from '../ssr-stream/bootstrap';
import {
  decodeFlightChunk,
  encodeFlightChunk,
  encodeFlightFrames,
} from '../ssr-stream/flight-encoding';
import type { BridgeSSRMessage, BridgeSSRRequest } from '../types';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function renderElementToWebStream(
  element: React.ReactElement,
  options: { identifierPrefix: string; signal: AbortSignal },
): Promise<{ stream: ReadableStream<Uint8Array>; abort: () => void }> {
  return new Promise((resolve, reject) => {
    const pass = new PassThrough();
    const pipeable = renderToPipeableStream(element, {
      identifierPrefix: options.identifierPrefix,
      onShellReady() {
        pipeable.pipe(pass);
        resolve({
          stream: Readable.toWeb(pass) as unknown as ReadableStream<Uint8Array>,
          abort: () => {
            pipeable.abort();
            pass.destroy();
          },
        });
      },
      onShellError(err) {
        reject(err);
      },
    });
    const onAbort = () => {
      pipeable.abort();
      pass.destroy();
    };
    options.signal.addEventListener('abort', onAbort, { once: true });
    if (options.signal.aborted) onAbort();
  });
}

function makeRequest(
  overrides: Partial<BridgeSSRRequest> = {},
): BridgeSSRRequest {
  return makeSSRRequest({
    instanceId: 'rsc-app',
    identifierPrefix: 'mf-rsc-',
    url: 'https://host.test/catalog',
    props: { category: 'books' },
    ...overrides,
  });
}

/** Minimal mock Flight serializer/deserializer supporting progressive Suspense rows. */
function createMockFlightStreams(
  category: string,
  options: {
    delayMs?: number;
    splitUtf8?: boolean;
    includeBinary?: boolean;
  } = {},
) {
  let resolveDeferred!: () => void;
  const deferredReady = new Promise<void>((resolve) => {
    resolveDeferred = resolve;
  });

  const payload1 = JSON.stringify({
    row: 0,
    title: `Catalog: ${category} 世界🌿`,
    hasSlow: true,
  });
  const payload2 = JSON.stringify({
    row: 1,
    item: `Async Item for ${category} 🚀`,
  });

  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const firstBytes = encoder.encode(`${payload1}\n`);
      if (options.splitUtf8) {
        // Split deliberately inside multi-byte UTF-8 sequence ('世' / '🌿')
        const idx = firstBytes.indexOf(0xe4);
        expect(idx).toBeGreaterThan(0);
        controller.enqueue(firstBytes.subarray(0, idx + 1));
        controller.enqueue(firstBytes.subarray(idx + 1));
      } else {
        controller.enqueue(firstBytes);
      }
      if (options.delayMs) {
        await new Promise((r) => setTimeout(r, options.delayMs));
      }
      if (cancelled) return;
      controller.enqueue(encoder.encode(`${payload2}\n`));
      if (options.includeBinary) {
        // Arbitrary non-UTF-8 binary payload bytes
        controller.enqueue(Uint8Array.of(0xff, 0xfe, 0x00, 0x80, 0xc3, 0x28));
      }
      controller.close();
      resolveDeferred();
    },
    cancel() {
      cancelled = true;
      resolveDeferred();
    },
  });

  return { stream, deferredReady, wasCancelled: () => cancelled };
}

function decodeMockFlight(stream: ReadableStream<Uint8Array>) {
  const reader = stream.getReader();
  const textDecoder = new TextDecoder();
  let buffer = '';
  let resolveRow0!: (data: { title: string; hasSlow: boolean }) => void;
  let resolveRow1!: (data: { item: string }) => void;
  const row0Promise = new Promise<{ title: string; hasSlow: boolean }>((r) => {
    resolveRow0 = r;
  });
  const row1Promise = new Promise<{ item: string }>((r) => {
    resolveRow1 = r;
  });

  void (async () => {
    try {
      while (true) {
        const next = await reader.read();
        if (next.done) break;
        buffer += textDecoder.decode(next.value, { stream: true });
        let nl: number;
        while ((nl = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, nl);
          buffer = buffer.slice(nl + 1);
          if (!line.trim()) continue;
          const parsed = JSON.parse(line);
          if (parsed.row === 0) resolveRow0(parsed);
          if (parsed.row === 1) resolveRow1(parsed);
        }
      }
    } catch {
      // Stream cancelled or errored during abort tests.
    } finally {
      reader.releaseLock();
    }
  })();

  let row1Status: 'pending' | 'fulfilled' = 'pending';
  let row1Value: { item: string } | undefined;
  const trackedRow1 = row1Promise.then((val) => {
    row1Status = 'fulfilled';
    row1Value = val;
    return val;
  });

  function SlowChild() {
    if (row1Status !== 'fulfilled') throw trackedRow1;
    return React.createElement('p', { 'data-testid': 'slow' }, row1Value!.item);
  }

  return row0Promise.then((row0) =>
    React.createElement(
      'section',
      null,
      React.createElement('h1', null, row0.title),
      React.createElement(
        React.Suspense,
        { fallback: React.createElement('span', null, 'Loading...') },
        React.createElement(SlowChild),
      ),
    ),
  );
}

describe('Bridge RSC dual-mode stream & HTTP service', () => {
  it('round-trips UTF-8, split multi-byte UTF-8, and arbitrary binary chunks', () => {
    const utf8Bytes = encoder.encode(
      '0:["$","div",null,{"children":"中文🌿"}]',
    );
    const encodedUtf8 = encodeFlightChunk(utf8Bytes);
    expect(encodedUtf8.encoding).toBeUndefined();
    expect(decodeFlightChunk(encodedUtf8.data, encodedUtf8.encoding)).toEqual(
      utf8Bytes,
    );

    // Split 4-byte emoji '🌿' (F0 9F 8C BF) across two chunks
    const emoji = encoder.encode('🌿');
    const part1 = emoji.subarray(0, 2);
    const part2 = emoji.subarray(2);
    const enc1 = encodeFlightChunk(part1);
    const enc2 = encodeFlightChunk(part2);
    expect(enc1.encoding).toBe('base64');
    expect(enc2.encoding).toBe('base64');
    const rebuilt = new Uint8Array([
      ...decodeFlightChunk(enc1.data, enc1.encoding),
      ...decodeFlightChunk(enc2.data, enc2.encoding),
    ]);
    expect(decoder.decode(rebuilt)).toBe('🌿');

    // Arbitrary non-UTF-8 binary payload
    const binary = Uint8Array.of(0x00, 0xff, 0xfe, 0x80, 0x81, 0xc0, 0xaf);
    const encBin = encodeFlightChunk(binary);
    expect(encBin.encoding).toBe('base64');
    expect(decodeFlightChunk(encBin.data, encBin.encoding)).toEqual(binary);

    // Chunk starting with UTF-8 BOM bytes (0xEF 0xBB 0xBF) must NOT lose those 3 bytes
    const bomPrefixed = Uint8Array.of(0xef, 0xbb, 0xbf, 0x41);
    const encBom = encodeFlightChunk(bomPrefixed);
    expect(decodeFlightChunk(encBom.data, encBom.encoding)).toEqual(
      bomPrefixed,
    );
  });

  it('bounds serialized JSON/HTML flight frames under maxFrameBytes even for 1 MiB all-zero or < escaped payloads', async () => {
    const oneMiBZeros = new Uint8Array(1024 * 1024); // 1 MiB of 0x00 (6 MiB if JSON-escaped as \u0000)
    const maxFrameBytes = 2 * 1024 * 1024;
    const zeroFrames = Array.from(
      encodeFlightFrames(oneMiBZeros, maxFrameBytes),
    );
    expect(zeroFrames.length).toBeGreaterThan(0);
    for (const item of zeroFrames) {
      expect(item.wireBytes).toBeLessThanOrEqual(maxFrameBytes);
    }
    const reassembledZeros = new Uint8Array(
      zeroFrames.reduce(
        (acc, item) =>
          acc + decodeFlightChunk(item.frame.data, item.frame.encoding).length,
        0,
      ),
    );
    let offset = 0;
    for (const item of zeroFrames) {
      const part = decodeFlightChunk(item.frame.data, item.frame.encoding);
      reassembledZeros.set(part, offset);
      offset += part.length;
    }
    expect(reassembledZeros).toEqual(oneMiBZeros);

    // Printable '<' (6x under HTML script escaping \u003c) and multi-slice splitting under small maxFrameBytes
    const oneMiBAngles = new Uint8Array(1024 * 1024).fill(0x3c);
    const angleFrames = Array.from(
      encodeFlightFrames(oneMiBAngles, maxFrameBytes),
    );
    expect(angleFrames.length).toBeGreaterThanOrEqual(1);
    for (const item of angleFrames) {
      expect(item.wireBytes).toBeLessThanOrEqual(maxFrameBytes);
    }
    const splitFrames = Array.from(
      encodeFlightFrames(encoder.encode('a"b"c"'.repeat(200)), 512),
    );
    expect(splitFrames.length).toBeGreaterThan(1);
    for (const item of splitFrames) {
      expect(item.wireBytes).toBeLessThanOrEqual(512);
    }

    // Impossibly tiny maxFrameBytes (< envelope size) must throw instead of emitting an oversized 1-byte frame
    expect(() =>
      Array.from(encodeFlightFrames(Uint8Array.of(0xff), 40)),
    ).toThrow('Flight frame exceeds limit');

    // Lazy generator: pulling 1 frame from a huge chunk must NOT encode remaining slices eagerly
    const huge = new Uint8Array(8 * 1024 * 1024);
    const iter = encodeFlightFrames(huge, 64 * 1024);
    const firstStep = iter.next();
    expect(firstStep.done).toBe(false);
    expect(firstStep.value!.wireBytes).toBeLessThanOrEqual(64 * 1024);
    iter.return();

    // End-to-end over createBridgeServiceHandler + fetchBridgeService (default 3 MiB maxMessageBytes)
    const provider = createBridgeRscServerComponent({
      renderRscStream() {
        return new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(oneMiBZeros);
            controller.close();
          },
        });
      },
      decodeRscStream: () => React.createElement('div', null, 'ok'),
      renderHtmlStream: (element, info) =>
        renderElementToWebStream(element, info),
    });
    const handler = createBridgeServiceHandler({
      buildVersion: 'rsc-zero-test',
      render: (info) => provider().renderStream!(info),
    });

    for (const acceptMode of ['html+flight', 'flight'] as const) {
      const result = await fetchBridgeService(
        {
          instanceId: `zero-${acceptMode}`,
          identifierPrefix: 'mf-zero-',
          url: 'https://host.example/',
          moduleName: 'catalog/List',
          props: {},
          acceptMode,
          signal: new AbortController().signal,
        },
        {
          url: 'https://producer.example/_modern/mf/service/List',
          fetch: (input, init) => handler(new Request(input, init)),
        },
      );
      const chunks: Uint8Array[] = [];
      const reader = result.messages.getReader();
      for (;;) {
        const next = await reader.read();
        if (next.done) break;
        if (next.value.type === 'flight') {
          chunks.push(decodeFlightChunk(next.value.data, next.value.encoding));
        }
      }
      const total = chunks.reduce((s, c) => s + c.byteLength, 0);
      expect(total).toBe(oneMiBZeros.byteLength);
    }
  });

  it('streams html+flight over a single NDJSON connection with progressive Suspense and split multi-byte UTF-8', async () => {
    const renderHtmlSpy = rstest.fn(
      async (
        element: React.ReactElement,
        info: { identifierPrefix: string; signal: AbortSignal },
      ) => renderElementToWebStream(element, info),
    );
    const decodeSpy = rstest.fn((stream: ReadableStream<Uint8Array>) =>
      decodeMockFlight(stream),
    );

    const providerFactory = createBridgeRscServerComponent({
      renderRscStream(info) {
        return createMockFlightStreams(String(info.props.category), {
          delayMs: 25,
          splitUtf8: true,
        }).stream;
      },
      decodeRscStream: decodeSpy,
      renderHtmlStream: renderHtmlSpy,
      stylesheets: ['https://producer.test/static/css/rsc.css'],
    });

    const handler = createBridgeServiceHandler({
      buildVersion: 'rsc-v1',
      render(info) {
        return providerFactory().renderStream!(info);
      },
    });

    const result = await fetchBridgeService(
      makeRequest({ acceptMode: 'html+flight' }),
      {
        url: 'https://producer.test/_modern/mf/service/catalog',
        fetch: (input, init) => handler(new Request(input, init)),
      },
    );

    expect(result.mode).toBe('rsc');
    expect(result.hydration).toBe('progressive');
    expect(result.stylesheets).toEqual([
      'https://producer.test/static/css/rsc.css',
    ]);
    expect(decodeSpy).toHaveBeenCalledTimes(1);
    expect(renderHtmlSpy).toHaveBeenCalledTimes(1);

    const msgs = await collectMessages(result.messages);
    const htmlJoined = msgs
      .filter(
        (m): m is Extract<BridgeSSRMessage, { type: 'html' }> =>
          m.type === 'html',
      )
      .map((m) => m.html)
      .join('');
    expect(htmlJoined).toContain('Catalog: books 世界🌿');
    expect(htmlJoined).toContain('Async Item for books 🚀');
    expect(htmlJoined).toContain('<template id="mf-rsc-shell"></template>');

    const ready = msgs.find((m) => m.type === 'ready');
    expect(ready).toBeDefined();
    expect(
      (ready as Extract<BridgeSSRMessage, { type: 'ready' }>).snapshot,
    ).toMatchObject({
      shellMarker: 'mf-rsc-shell',
    });

    // First-screen HTML pixels and `ready` MUST strictly precede the first `flight` frame
    const firstHtmlIdx = msgs.findIndex((m) => m.type === 'html');
    const readyIdx = msgs.findIndex((m) => m.type === 'ready');
    const firstFlightIdx = msgs.findIndex((m) => m.type === 'flight');
    expect(firstHtmlIdx).toBeGreaterThanOrEqual(0);
    expect(readyIdx).toBeGreaterThan(firstHtmlIdx);
    expect(firstFlightIdx).toBeGreaterThan(readyIdx);

    const flightFrames = msgs.filter(
      (m): m is Extract<BridgeSSRMessage, { type: 'flight' }> =>
        m.type === 'flight',
    );
    expect(flightFrames.length).toBeGreaterThanOrEqual(2);
    // Split UTF-8 chunk should have triggered base64 encoding cleanly
    expect(flightFrames.some((f) => f.encoding === 'base64')).toBe(true);

    const rebuiltFlight = decoder.decode(
      new Uint8Array(
        flightFrames.flatMap((f) =>
          Array.from(decodeFlightChunk(f.data, f.encoding)),
        ),
      ),
    );
    expect(rebuiltFlight).toContain('Catalog: books 世界🌿');
    expect(rebuiltFlight).toContain('Async Item for books 🚀');
    expect(msgs[msgs.length - 1]).toEqual({ type: 'done' });
  });

  it('skips HTML SSR in acceptMode=flight and isolates Service Cache keys per acceptMode', async () => {
    const decodeSpy = rstest.fn((stream: ReadableStream<Uint8Array>) =>
      decodeMockFlight(stream),
    );
    const renderHtmlSpy = rstest.fn(
      async (
        element: React.ReactElement,
        info: { identifierPrefix: string; signal: AbortSignal },
      ) => renderElementToWebStream(element, info),
    );
    const rscCalls = rstest.fn();

    const providerFactory = createBridgeRscServerComponent({
      renderRscStream(info) {
        rscCalls(info.acceptMode, info.props.category);
        return createMockFlightStreams(String(info.props.category), {
          includeBinary: info.acceptMode === 'flight',
        }).stream;
      },
      decodeRscStream: decodeSpy,
      renderHtmlStream: renderHtmlSpy,
    });

    const handler = createBridgeServiceHandler({
      buildVersion: 'rsc-v1',
      cache: { maxAgeMs: 60_000 },
      render(info) {
        return providerFactory().renderStream!(info);
      },
    });

    const cacheHeaders: string[] = [];
    const customFetch: typeof fetch = async (input, init) => {
      const response = await handler(new Request(input, init));
      cacheHeaders.push(response.headers.get('x-mf-bridge-cache') || '');
      return response;
    };

    // 1. First request: acceptMode = 'flight' (cache miss)
    const flightRes1 = await fetchBridgeService(
      makeRequest({ acceptMode: 'flight' }),
      { url: 'https://producer.test/svc', fetch: customFetch },
    );
    expect(flightRes1.mode).toBe('rsc');
    expect(flightRes1.hydration).toBe('flight');
    const flightMsgs1 = await collectMessages(flightRes1.messages);
    expect(decodeSpy).toHaveBeenCalledTimes(0);
    expect(renderHtmlSpy).toHaveBeenCalledTimes(0);
    expect(flightMsgs1.some((m) => m.type === 'html')).toBe(false);
    expect(flightMsgs1.some((m) => m.type === 'flight')).toBe(true);
    expect(cacheHeaders[0]).toBe('miss');

    // Verify exact binary bytes survived the flight-only wire protocol
    const binaryBytes1 = new Uint8Array(
      flightMsgs1
        .filter(
          (m): m is Extract<BridgeSSRMessage, { type: 'flight' }> =>
            m.type === 'flight',
        )
        .flatMap((m) => Array.from(decodeFlightChunk(m.data, m.encoding))),
    );
    expect(Array.from(binaryBytes1.slice(-6))).toEqual([
      0xff, 0xfe, 0x00, 0x80, 0xc3, 0x28,
    ]);

    // 2. Second request with same acceptMode = 'flight' -> cache HIT!
    const flightRes2 = await fetchBridgeService(
      makeRequest({ acceptMode: 'flight' }),
      { url: 'https://producer.test/svc', fetch: customFetch },
    );
    const flightMsgs2 = await collectMessages(flightRes2.messages);
    expect(cacheHeaders[1]).toBe('hit');
    expect(rscCalls).toHaveBeenCalledTimes(1);
    expect(flightMsgs2).toEqual(flightMsgs1);

    // 3. Third request with acceptMode = 'html+flight' -> separate cache key (MISS)!
    const fullRes1 = await fetchBridgeService(
      makeRequest({ acceptMode: 'html+flight' }),
      { url: 'https://producer.test/svc', fetch: customFetch },
    );
    expect(fullRes1.mode).toBe('rsc');
    expect(fullRes1.hydration).toBe('progressive');
    const fullMsgs1 = await collectMessages(fullRes1.messages);
    expect(cacheHeaders[2]).toBe('miss');
    expect(rscCalls).toHaveBeenCalledTimes(2);
    expect(decodeSpy).toHaveBeenCalledTimes(1);
    expect(renderHtmlSpy).toHaveBeenCalledTimes(1);
    expect(fullMsgs1.some((m) => m.type === 'html')).toBe(true);
    expect(fullMsgs1.some((m) => m.type === 'flight')).toBe(true);

    // 4. Fourth request with acceptMode = 'html+flight' -> cache HIT!
    const fullRes2 = await fetchBridgeService(
      makeRequest({ acceptMode: 'html+flight' }),
      { url: 'https://producer.test/svc', fetch: customFetch },
    );
    const fullMsgs2 = await collectMessages(fullRes2.messages);
    expect(cacheHeaders[3]).toBe('hit');
    expect(rscCalls).toHaveBeenCalledTimes(2);
    expect(fullMsgs2).toEqual(fullMsgs1);
  });

  it('aborts in-flight RSC streams cleanly on AbortSignal without leaking readers', async () => {
    let flightCancelled = false;
    let htmlAborted = false;
    const providerFactory = createBridgeRscServerComponent({
      renderRscStream() {
        return new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(
              encoder.encode(
                `${JSON.stringify({ row: 0, title: 'Slow', hasSlow: true })}\n`,
              ),
            );
            // Keep stream open indefinitely until cancelled
          },
          cancel() {
            flightCancelled = true;
          },
        });
      },
      decodeRscStream(stream) {
        return decodeMockFlight(stream);
      },
      async renderHtmlStream(element, info) {
        const rendered = await renderElementToWebStream(element, info);
        return {
          stream: rendered.stream,
          abort() {
            htmlAborted = true;
            rendered.abort();
          },
        };
      },
    });

    const controller = new AbortController();
    const result = await providerFactory().renderStream!(
      makeRequest({ signal: controller.signal }),
    );
    expect('messages' in result).toBe(true);
    if (!('messages' in result)) throw new Error('Expected message stream');
    const reader = result.messages.getReader();
    const first = await reader.read();
    expect(first.done).toBe(false);

    controller.abort(new Error('client navigated away'));
    await expect(
      (async () => {
        while (true) {
          const next = await reader.read();
          if (next.done) break;
        }
      })(),
    ).rejects.toThrow();

    expect(flightCancelled).toBe(true);
    expect(htmlAborted).toBe(true);
  });

  it('releases the teed HTML Flight reader lock when the upstream Flight stream errors', async () => {
    const provider = createBridgeRscServerComponent({
      renderRscStream() {
        return new ReadableStream<Uint8Array>({
          start(controller) {
            controller.error(new Error('upstream flight boom'));
          },
        });
      },
      decodeRscStream(stream) {
        const reader = stream.getReader();
        void reader.read().catch(() => {});
        return React.createElement('div', null, 'shell');
      },
      renderHtmlStream(element, info) {
        return renderElementToWebStream(element, info);
      },
    })();

    const result = await provider.renderStream!(makeRequest());
    expect('messages' in result).toBe(true);
    if (!('messages' in result)) throw new Error('Expected message stream');
    await expect(collectMessages(result.messages)).rejects.toThrow(
      'upstream flight boom',
    );
    expect(() => result.abort()).not.toThrow();
  });

  it('rejects invalid acceptMode and invalid flight frames at protocol boundaries', async () => {
    const handler = createBridgeServiceHandler({
      buildVersion: 'v1',
      async render() {
        return {
          protocol: BRIDGE_PRODUCER_PROTOCOL,
          mode: 'ssr',
          hydration: 'complete',
          messages: new ReadableStream<BridgeSSRMessage>({
            start(c) {
              c.enqueue({ type: 'html', html: '<div>ok</div>' });
              c.enqueue({ type: 'flight', data: 'bad-in-ssr' });
              c.enqueue({ type: 'data', snapshot: null });
              c.enqueue({ type: 'done' });
              c.close();
            },
          }),
          abort() {},
        };
      },
    });

    // Invalid acceptMode -> HTTP 400
    const badReq = await handler(
      new Request('https://producer.test/svc', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          protocol: BRIDGE_PRODUCER_PROTOCOL,
          request: {
            instanceId: 'a',
            identifierPrefix: 'p-',
            url: 'https://host.test/',
            acceptMode: 'bogus',
            props: {},
          },
        }),
      }),
    );
    expect(badReq.status).toBe(400);

    // Flight frame emitted by non-RSC producer fails stream
    const res = await fetchBridgeService(makeRequest(), {
      url: 'https://producer.test/svc',
      fetch: (input, init) => handler(new Request(input, init)),
    });
    await expect(collectMessages(res.messages)).rejects.toThrow();
  });

  it('delivers multiplexed RSC flight stream through bridgeStreamBootstrap in DOM', async () => {
    const dom = new JSDOM(
      '<!doctype html><html><body><div id="rsc-1"></div></body></html>',
      { url: 'https://host.test/' },
    );
    const prevWindow = globalThis.window;
    const prevDocument = globalThis.document;
    const prevMutationObserver = globalThis.MutationObserver;
    globalThis.window = dom.window as unknown as Window & typeof globalThis;
    globalThis.document = dom.window.document;
    globalThis.MutationObserver = dom.window.MutationObserver;
    try {
      bridgeStreamBootstrap({ timeoutMs: 5000 });
      const runtime = (
        dom.window as unknown as {
          __MF_BRIDGE_SSR__: import('../ssr-stream/protocol').BridgeStreamBrowserRuntime;
        }
      ).__MF_BRIDGE_SSR__;

      const container = dom.window.document.getElementById('rsc-1')!;
      runtime.expect('rsc-1');
      const session = runtime.claim('rsc-1', container)!;

      // Early flight frame arrives BEFORE html + ready (multiplexed order)
      runtime.accept('rsc-1', {
        type: 'meta',
        mode: 'rsc',
        hydration: 'progressive',
        identifierPrefix: 'mf-rsc-',
      });
      const splitEmoji = encoder.encode('🌿');
      const enc1 = encodeFlightChunk(splitEmoji.subarray(0, 2));
      const enc2 = encodeFlightChunk(splitEmoji.subarray(2));
      runtime.accept('rsc-1', {
        type: 'flight',
        data: '0:"hello "',
      });
      runtime.accept('rsc-1', {
        type: 'html',
        html: '<div>hello 🌿</div><template id="mf-rsc-shell"></template>',
      });
      runtime.accept('rsc-1', {
        type: 'ready',
        snapshot: { shellMarker: 'mf-rsc-shell' },
      });

      const ready = await session.ready!;
      expect(ready.mode).toBe('rsc');
      expect(ready.flight).toBeInstanceOf(ReadableStream);

      // Push split UTF-8 base64 flight chunks AFTER ready
      runtime.accept('rsc-1', {
        type: 'flight',
        data: enc1.data,
        encoding: enc1.encoding,
      });
      runtime.accept('rsc-1', {
        type: 'flight',
        data: enc2.data,
        encoding: enc2.encoding,
      });
      runtime.accept('rsc-1', { type: 'done' });

      const allFlightBytes = await collectBytes(ready.flight!);
      expect(decoder.decode(allFlightBytes)).toBe('0:"hello "🌿');
      const done = await session.done;
      expect(done.mode).toBe('rsc');
      expect(container.innerHTML).toContain('hello 🌿');
    } finally {
      globalThis.window = prevWindow;
      globalThis.document = prevDocument;
      globalThis.MutationObserver = prevMutationObserver;
      dom.window.close();
    }
  });
});
