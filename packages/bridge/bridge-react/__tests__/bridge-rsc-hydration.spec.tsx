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
import { act, render as rtlRender } from '@testing-library/react';
import { RemoteAppWrapper } from '../src/remote/RemoteAppWrapper';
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

  it('queues concurrent render() during delayed hydrate() without creating a conflicting root, and cancels hydrate() cleanly on concurrent destroy()', async () => {
    const hydrateRootSpy = jest.fn(hydrateRoot);
    const createRootSpy = jest.fn(createRoot);

    // Helper: create a manually controlled Flight stream so row 0 can be delayed
    const createDeferredFlight = () => {
      let controller!: ReadableStreamDefaultController<Uint8Array>;
      const stream = new ReadableStream<Uint8Array>({
        start(c) {
          controller = c;
        },
      });
      return {
        stream,
        emitRow0(category: string) {
          controller.enqueue(
            encoder.encode(
              `${JSON.stringify({ row: 0, title: `Server ${category}` })}\n`,
            ),
          );
        },
        emitRow1AndClose(category: string) {
          controller.enqueue(
            encoder.encode(
              `${JSON.stringify({ row: 1, detail: `Streamed ${category} detail` })}\n`,
            ),
          );
          controller.close();
        },
      };
    };

    // Render SSR HTML for initial "books" payload so hydrateRoot matches DOM cleanly
    const ssrServer = createBridgeRscServerComponent({
      renderRscStream: () => encodeMockRscFlight('books'),
      decodeRscStream: (stream) => decodeMockRscFlight(stream),
      async renderHtmlStream(element, info) {
        const stream = await renderToReadableStream(element, {
          identifierPrefix: info.identifierPrefix,
          signal: info.signal,
        });
        await stream.allReady;
        return { stream };
      },
    });
    const ssrResult = await ssrServer().renderStream!({
      instanceId: 'rsc-race-1',
      identifierPrefix: 'mf-race-',
      url: window.location.href,
      moduleName: 'catalog/List',
      props: { category: 'books' },
      acceptMode: 'html+flight',
      signal: new AbortController().signal,
    });
    if (!('messages' in ssrResult)) {
      throw new Error('Expected message stream');
    }
    let ssrHtml = '';
    let shellMarker: string | undefined;
    const ssrReader = ssrResult.messages.getReader();
    while (true) {
      const next = await ssrReader.read();
      if (next.done) break;
      if (next.value.type === 'html') ssrHtml += next.value.html;
      if (next.value.type === 'ready') {
        shellMarker = (next.value.snapshot as { shellMarker?: string })
          ?.shellMarker;
      }
    }

    const clientProvider = createBridgeRscClientComponent({
      decodeRscStream: (stream) => decodeMockRscFlight(stream),
      hydrateRoot: hydrateRootSpy,
      createRoot: createRootSpy,
      async fetchFlight(info) {
        return {
          flight: encodeMockRscFlight(String(info.category || 'updated')),
        };
      },
    })();

    // Case A: concurrent render() resolves WHILE hydrate() is still awaiting row 0
    const containerA = document.createElement('div');
    containerA.innerHTML = ssrHtml;
    document.body.appendChild(containerA);
    const deferredA = createDeferredFlight();
    const recoverableErrors: unknown[] = [];

    const hydratePromiseA = clientProvider.hydrate!({
      dom: containerA,
      moduleName: 'catalog/List',
      snapshot: { shellMarker },
      flight: deferredA.stream,
      rootOptions: {
        identifierPrefix: 'mf-race-',
        onRecoverableError(err) {
          recoverableErrors.push(err);
        },
      },
    });

    // Fire render() while hydrate() is still awaiting row 0!
    await act(async () => {
      await clientProvider.render({
        dom: containerA,
        moduleName: 'catalog/List',
        category: 'vinyl',
      });
    });

    // Must NOT have created a conflicting CSR root while hydration is pending
    expect(createRootSpy).toHaveBeenCalledTimes(0);
    expect(hydrateRootSpy).toHaveBeenCalledTimes(0);

    // Now unblock the delayed initial hydration shell
    await act(async () => {
      deferredA.emitRow0('books');
      deferredA.emitRow1AndClose('books');
      await hydratePromiseA;
      await new Promise((r) => setTimeout(r, 40));
    });

    expect(createRootSpy).toHaveBeenCalledTimes(0);
    expect(hydrateRootSpy).toHaveBeenCalledTimes(1);
    expect(recoverableErrors).toEqual([]);
    // Queued render() update ("vinyl") must have been applied smoothly after hydration
    expect(containerA.querySelector('[data-testid="title"]')?.textContent).toBe(
      'Server vinyl',
    );
    expect(
      containerA.querySelector('[data-testid="detail"]')?.textContent,
    ).toBe('Streamed vinyl detail');

    await act(async () => {
      clientProvider.destroy({ moduleName: 'catalog/List', dom: containerA });
    });

    // Case B: concurrent destroy({ dom }) WITHOUT signal abort while hydrate() is awaiting row 0
    hydrateRootSpy.mockClear();
    createRootSpy.mockClear();
    const containerB = document.createElement('div');
    containerB.innerHTML = ssrHtml;
    document.body.appendChild(containerB);
    const deferredB = createDeferredFlight();

    const hydratePromiseB = clientProvider.hydrate!({
      dom: containerB,
      moduleName: 'catalog/List',
      snapshot: { shellMarker },
      flight: deferredB.stream,
      rootOptions: { identifierPrefix: 'mf-race-' },
    });

    // Destroy before row 0 arrives (without aborting any signal)
    clientProvider.destroy({ moduleName: 'catalog/List', dom: containerB });

    // Even if the delayed stream later resolves, hydrate() must exit cleanly without mounting an orphan root
    await act(async () => {
      try {
        deferredB.emitRow0('books');
        deferredB.emitRow1AndClose('books');
      } catch {
        // Stream may already be cancelled by destroy()
      }
      await hydratePromiseB;
      await new Promise((r) => setTimeout(r, 20));
    });

    expect(hydrateRootSpy).toHaveBeenCalledTimes(0);
    expect(createRootSpy).toHaveBeenCalledTimes(0);
  });

  it('does not crash or blank the DOM when a second render() arrives while the first render() inner Suspense stream is still pending', async () => {
    const serverProvider = createBridgeRscServerComponent({
      renderRscStream(info) {
        const delayMs = info.props.category === 'slow' ? 80 : 15;
        return encodeMockRscFlight(String(info.props.category), { delayMs });
      },
      decodeRscStream: (stream) => decodeMockRscFlight(stream),
      async renderHtmlStream(element, info) {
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

      // 1. Initial CSR mount
      await act(async () => {
        await clientProvider.render({
          dom: container,
          moduleName: 'catalog/List',
          category: 'initial',
          service: {
            moduleName: 'catalog/List',
            url: '/_modern/mf/service/catalog',
          },
        });
        await new Promise((r) => setTimeout(r, 40));
      });
      expect(
        container.querySelector('[data-testid="title"]')?.textContent,
      ).toBe('Server initial');
      const button = container.querySelector(
        '[data-testid="counter"]',
      ) as HTMLButtonElement;
      await act(async () => {
        button.click();
      });
      expect(button.textContent).toBe('Clicks: 1');

      // 2. Start slow render whose shell resolves immediately while inner Suspense
      //    is still streaming (delayMs=80), then immediately issue a second render.
      await act(async () => {
        await clientProvider.render({
          dom: container,
          moduleName: 'catalog/List',
          category: 'slow',
          service: {
            moduleName: 'catalog/List',
            url: '/_modern/mf/service/catalog',
          },
        });
        // Second render fires BEFORE slow's row 1 (Suspense) finishes streaming!
        await clientProvider.render({
          dom: container,
          moduleName: 'catalog/List',
          category: 'fast',
          service: {
            moduleName: 'catalog/List',
            url: '/_modern/mf/service/catalog',
          },
        });
        await new Promise((r) => setTimeout(r, 120));
      });

      // DOM must never be blanked by a superseded Flight stream error
      expect(container.innerHTML.length).toBeGreaterThan(0);
      expect(
        container.querySelector('[data-testid="title"]')?.textContent,
      ).toBe('Server fast');
      expect(
        container.querySelector('[data-testid="detail"]')?.textContent,
      ).toBe('Streamed fast detail');
      expect(
        container.querySelector('[data-testid="counter"]')?.textContent,
      ).toBe('Clicks: 1');

      await act(async () => {
        clientProvider.destroy({ moduleName: 'catalog/List', dom: container });
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('skips redundant provider.render() after SSR hydration when Host re-renders with shallowly equal remoteProps and routing', async () => {
    const hydrateSpy = jest.fn(async () => {});
    const renderSpy = jest.fn(async () => {});
    const destroySpy = jest.fn(async () => {});
    const providerFactory = () => ({
      hydrate: hydrateSpy,
      render: renderSpy,
      destroy: destroySpy,
    });

    const instanceId = 'mf-bridge-shallow-test';
    const hostRoot = document.createElement('div');
    document.body.appendChild(hostRoot);

    bridgeStreamBootstrap({ timeoutMs: 5000 });
    const runtime = window.__MF_BRIDGE_SSR__ as BridgeStreamBrowserRuntime;
    runtime.accept(instanceId, {
      type: 'meta',
      mode: 'rsc',
      identifierPrefix: 'mf-shallow-',
      hydration: 'progressive',
    });
    runtime.accept(instanceId, {
      type: 'html',
      html: '<div>ssr</div>',
    });
    runtime.accept(instanceId, {
      type: 'ready',
      snapshot: { shellMarker: 'm1' },
    });
    runtime.accept(instanceId, { type: 'done' });

    const { rerender, unmount } = rtlRender(
      <RemoteAppWrapper
        moduleName="catalog/List"
        providerInfo={providerFactory}
        ssrInstanceId={instanceId}
        remoteProps={{ category: 'all', delayMs: 0, showSeams: true }}
        routing={{
          basename: undefined,
          memoryRoute: undefined,
          navigation: undefined,
        }}
      />,
      { container: hostRoot },
    );

    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(hydrateSpy).toHaveBeenCalledTimes(1);
    expect(renderSpy).toHaveBeenCalledTimes(0);

    // Re-render Host with fresh object references but identical field values
    rerender(
      <RemoteAppWrapper
        moduleName="catalog/List"
        providerInfo={providerFactory}
        ssrInstanceId={instanceId}
        remoteProps={{ category: 'all', delayMs: 0, showSeams: true }}
        routing={{
          basename: undefined,
          memoryRoute: undefined,
          navigation: undefined,
        }}
      />,
    );

    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(renderSpy).toHaveBeenCalledTimes(0);

    // Changing an actual prop value MUST trigger provider.render()
    rerender(
      <RemoteAppWrapper
        moduleName="catalog/List"
        providerInfo={providerFactory}
        ssrInstanceId={instanceId}
        remoteProps={{ category: 'sports', delayMs: 0, showSeams: true }}
        routing={{
          basename: undefined,
          memoryRoute: undefined,
          navigation: undefined,
        }}
      />,
    );

    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(renderSpy).toHaveBeenCalledTimes(1);
    unmount();
  });
});
