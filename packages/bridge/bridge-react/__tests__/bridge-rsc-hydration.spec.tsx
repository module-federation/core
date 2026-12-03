import {
  ReadableStream,
  TransformStream,
  WritableStream,
} from 'node:stream/web';
import { TextEncoder, TextDecoder } from 'node:util';
import { MessageChannel, MessagePort } from 'node:worker_threads';
global.ReadableStream = ReadableStream as typeof global.ReadableStream;
global.TransformStream = TransformStream as typeof global.TransformStream;
global.WritableStream = WritableStream as typeof global.WritableStream;
global.TextEncoder = TextEncoder as typeof global.TextEncoder;
global.TextDecoder = TextDecoder as typeof global.TextDecoder;
global.MessageChannel = (global.MessageChannel ||
  MessageChannel) as typeof global.MessageChannel;
global.MessagePort = (global.MessagePort ||
  MessagePort) as typeof global.MessagePort;
// eslint-disable-next-line @typescript-eslint/no-var-requires
const undici = require('undici');
if (
  typeof AbortSignal !== 'undefined' &&
  !AbortSignal.prototype.throwIfAborted
) {
  AbortSignal.prototype.throwIfAborted = function throwIfAborted() {
    if (this.aborted) {
      throw this.reason || new Error('Aborted');
    }
  };
}
global.Request = (global.Request || undici.Request) as typeof global.Request;
global.Response = (global.Response ||
  undici.Response) as typeof global.Response;
global.Headers = (global.Headers || undici.Headers) as typeof global.Headers;

import React, { Suspense, useState } from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import { renderToReadableStream } from 'react-dom/server';
import { act } from '@testing-library/react';
import { createBridgeRscServerComponent } from '../src/rsc-server';
import { createBridgeRscClientComponent } from '../src/rsc-client';
import { createBridgeServiceHandler } from '../src/service/http.server';
import { fetchBridgeService } from '../src/service/fetch';
import { bridgeStreamBootstrap } from '../src/ssr-stream/bootstrap';
import type { BridgeSSRRequest } from '../src/types';
import type { BridgeStreamBrowserRuntime } from '../src/ssr-stream/protocol';

const encoder = new TextEncoder();

/** Simulated "use client" interactive counter component inside an RSC tree. */
function ClientCounter({ label }: { label: string }) {
  const [count, setCount] = useState(0);
  return (
    <button
      type="button"
      data-testid="counter"
      onClick={() => setCount((c) => c + 1)}
    >
      {label}: {count}
    </button>
  );
}

/** Minimal Flight encoder/decoder fixture with client references & Suspense. */
function encodeMockRscFlight(
  category: string,
  options: { delayMs?: number } = {},
): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      controller.enqueue(
        encoder.encode(
          `${JSON.stringify({ row: 0, title: `Server ${category}` })}\n`,
        ),
      );
      if (options.delayMs) {
        await new Promise((r) => setTimeout(r, options.delayMs));
      }
      controller.enqueue(
        encoder.encode(
          `${JSON.stringify({ row: 1, detail: `Streamed ${category} detail` })}\n`,
        ),
      );
      controller.close();
    },
  });
}

function decodeMockRscFlight(stream: ReadableStream<Uint8Array>) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let resolve0!: (v: { title: string }) => void;
  let resolve1!: (v: { detail: string }) => void;
  const p0 = new Promise<{ title: string }>((r) => {
    resolve0 = r;
  });
  const p1 = new Promise<{ detail: string }>((r) => {
    resolve1 = r;
  });

  void (async () => {
    try {
      while (true) {
        const next = await reader.read();
        if (next.done) break;
        buffer += decoder.decode(next.value, { stream: true });
        let nl: number;
        while ((nl = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, nl);
          buffer = buffer.slice(nl + 1);
          if (!line.trim()) continue;
          const parsed = JSON.parse(line);
          if (parsed.row === 0) resolve0(parsed);
          if (parsed.row === 1) resolve1(parsed);
        }
      }
    } finally {
      reader.releaseLock();
    }
  })();

  let status1: 'pending' | 'fulfilled' = 'pending';
  let value1: { detail: string } | undefined;
  const tracked1 = p1.then((v) => {
    status1 = 'fulfilled';
    value1 = v;
    return v;
  });

  function AsyncDetails() {
    if (status1 !== 'fulfilled') throw tracked1;
    return <p data-testid="detail">{value1!.detail}</p>;
  }

  return p0.then((row0) => (
    <section data-testid="rsc-root">
      <h1 data-testid="title">{row0.title}</h1>
      <ClientCounter label="Clicks" />
      <Suspense fallback={<p data-testid="fallback">Loading...</p>}>
        <AsyncDetails />
      </Suspense>
    </section>
  ));
}

describe('Bridge RSC Server + Client hydration & Flight-only refresh', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    delete (window as unknown as { __MF_BRIDGE_SSR__?: unknown })
      .__MF_BRIDGE_SSR__;
  });

  it('hydrates SSR html+flight with zero mismatch, keeps client state across acceptMode=flight refresh, and cleans up on destroy', async () => {
    const htmlRenderCalls = jest.fn();
    const serverProvider = createBridgeRscServerComponent({
      renderRscStream(info) {
        return encodeMockRscFlight(String(info.props.category), {
          delayMs: 15,
        });
      },
      decodeRscStream(stream) {
        return decodeMockRscFlight(stream);
      },
      async renderHtmlStream(element, info) {
        htmlRenderCalls(info.props.category);
        const stream = await renderToReadableStream(element, {
          identifierPrefix: info.identifierPrefix,
          signal: info.signal,
        });
        return { stream };
      },
    });

    const serviceHandler = createBridgeServiceHandler({
      buildVersion: 'rsc-1',
      render(info: BridgeSSRRequest) {
        return serverProvider().renderStream!(info);
      },
    });

    const originalFetch = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
      serviceHandler(new Request(input, init))) as typeof fetch;

    try {
      // 1. Initial SSR render via Service HTTP handler (acceptMode = html+flight)
      const ssrResult = await fetchBridgeService(
        {
          instanceId: 'rsc-mount',
          identifierPrefix: 'mf-rsc-',
          url: window.location.href,
          moduleName: 'catalog/List',
          props: { category: 'books' },
          acceptMode: 'html+flight',
          signal: new AbortController().signal,
        },
        { url: `${window.location.origin}/_modern/mf/service/catalog` },
      );

      // Feed frames through bridgeStreamBootstrap into real DOM container
      const container = document.createElement('div');
      container.id = 'rsc-mount';
      document.body.appendChild(container);
      bridgeStreamBootstrap({ timeoutMs: 5000 });
      const runtime = window.__MF_BRIDGE_SSR__ as BridgeStreamBrowserRuntime;
      runtime.expect('rsc-mount');
      const session = runtime.claim('rsc-mount', container)!;

      const pumping = (async () => {
        runtime.accept('rsc-mount', {
          type: 'meta',
          mode: ssrResult.mode,
          identifierPrefix: 'mf-rsc-',
          hydration:
            ssrResult.hydration === 'progressive' ||
            ssrResult.hydration === 'flight'
              ? ssrResult.hydration
              : undefined,
        });
        const reader = ssrResult.messages.getReader();
        while (true) {
          const next = await reader.read();
          if (next.done) break;
          runtime.accept('rsc-mount', next.value);
        }
      })();

      const ready = await session.ready!;
      await pumping;

      // 2. Hydrate with createBridgeRscClientComponent
      const recoverableErrors: unknown[] = [];
      const clientProvider = createBridgeRscClientComponent({
        decodeRscStream: (stream) => decodeMockRscFlight(stream),
        hydrateRoot,
        createRoot,
      })();

      await act(async () => {
        await clientProvider.hydrate!({
          dom: container,
          moduleName: 'catalog/List',
          snapshot: ready.snapshot,
          flight: ready.flight,
          service: {
            moduleName: 'catalog/List',
            url: '/_modern/mf/service/catalog',
          },
          rootOptions: {
            identifierPrefix: ready.identifierPrefix,
            onRecoverableError(err) {
              recoverableErrors.push(err);
            },
          },
        });
        await new Promise((r) => setTimeout(r, 40));
      });

      expect(recoverableErrors).toEqual([]);
      expect(htmlRenderCalls).toHaveBeenCalledTimes(1);
      expect(
        container.querySelector('[data-testid="title"]')?.textContent,
      ).toBe('Server books');
      expect(
        container.querySelector('[data-testid="detail"]')?.textContent,
      ).toBe('Streamed books detail');

      // 3. Interact with "use client" button to mutate local React state
      const button = container.querySelector(
        '[data-testid="counter"]',
      ) as HTMLButtonElement;
      await act(async () => {
        button.click();
        button.click();
      });
      expect(button.textContent).toBe('Clicks: 2');

      // 4. Trigger client-side update (acceptMode: 'flight') -> updates server content WITHOUT losing client state!
      await act(async () => {
        await clientProvider.render({
          dom: container,
          moduleName: 'catalog/List',
          category: 'music',
          service: {
            moduleName: 'catalog/List',
            url: '/_modern/mf/service/catalog',
          },
        });
        await new Promise((r) => setTimeout(r, 40));
      });

      // Producer MUST NOT have re-run HTML SSR for the flight-only update!
      expect(htmlRenderCalls).toHaveBeenCalledTimes(1);
      expect(
        container.querySelector('[data-testid="title"]')?.textContent,
      ).toBe('Server music');
      expect(
        container.querySelector('[data-testid="detail"]')?.textContent,
      ).toBe('Streamed music detail');
      // Client state preserved across RSC Flight transition!
      expect(
        container.querySelector('[data-testid="counter"]')?.textContent,
      ).toBe('Clicks: 2');

      // 5. Destroy cleanly unmounts root
      await act(async () => {
        clientProvider.destroy({ moduleName: 'catalog/List', dom: container });
      });
      expect(container.innerHTML).toBe('');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('supports fresh CSR mount via render() with acceptMode=flight when no SSR hydration exists', async () => {
    const htmlRenderCalls = jest.fn();
    const serverProvider = createBridgeRscServerComponent({
      renderRscStream(info) {
        return encodeMockRscFlight(String(info.props.category));
      },
      decodeRscStream: (stream) => decodeMockRscFlight(stream),
      async renderHtmlStream(element, info) {
        htmlRenderCalls();
        return {
          stream: await renderToReadableStream(element, {
            identifierPrefix: info.identifierPrefix,
            signal: info.signal,
          }),
        };
      },
    });
    const serviceHandler = createBridgeServiceHandler({
      buildVersion: 'rsc-1',
      render: (info) => serverProvider().renderStream!(info),
    });

    const originalFetch = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
      serviceHandler(new Request(input, init))) as typeof fetch;

    try {
      const container = document.createElement('div');
      document.body.appendChild(container);
      const clientProvider = createBridgeRscClientComponent({
        decodeRscStream: (stream) => decodeMockRscFlight(stream),
        hydrateRoot,
        createRoot,
      })();

      await act(async () => {
        await clientProvider.render({
          dom: container,
          moduleName: 'catalog/List',
          category: 'games',
          service: {
            moduleName: 'catalog/List',
            url: '/_modern/mf/service/catalog',
          },
        });
        await new Promise((r) => setTimeout(r, 30));
      });

      expect(htmlRenderCalls).toHaveBeenCalledTimes(0);
      expect(
        container.querySelector('[data-testid="title"]')?.textContent,
      ).toBe('Server games');
      expect(
        container.querySelector('[data-testid="detail"]')?.textContent,
      ).toBe('Streamed games detail');

      await act(async () => {
        clientProvider.destroy({ moduleName: 'catalog/List', dom: container });
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
