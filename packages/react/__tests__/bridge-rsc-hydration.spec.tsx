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

function createMockRscService(
  delayForCategory: (category: string) => number | undefined = () => undefined,
) {
  const htmlRenderCalls = jest.fn();
  const serverProvider = createBridgeRscServerComponent({
    renderRscStream(info) {
      const category = String(info.props.category);
      return encodeMockRscFlight(category, {
        delayMs: delayForCategory(category),
      });
    },
    decodeRscStream: (stream) => decodeMockRscFlight(stream),
    async renderHtmlStream(element, info) {
      htmlRenderCalls(info.props.category);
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
    render: (info: BridgeSSRRequest) => serverProvider().renderStream!(info),
  });
  const originalFetch = globalThis.fetch;
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
    serviceHandler(new Request(input, init))) as typeof fetch;
  const clientProvider = createBridgeRscClientComponent({
    decodeRscStream: (stream) => decodeMockRscFlight(stream),
    hydrateRoot,
    createRoot,
  })();
  return {
    htmlRenderCalls,
    serverProvider,
    clientProvider,
    restoreFetch() {
      globalThis.fetch = originalFetch;
    },
  };
}

describe('Bridge RSC Server + Client hydration & Flight-only refresh', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    delete (window as unknown as { __MF_BRIDGE_SSR__?: unknown })
      .__MF_BRIDGE_SSR__;
  });

  it.each(['throw', 'reject'])(
    'releases a failed Flight request on decoder %s and lets the next render mount',
    async (failure) => {
      const dom = document.createElement('div');
      const info = { dom, moduleName: 'catalog/List' };
      const error = new Error('Invalid Flight payload');
      const abort = jest.fn();
      const cancel = jest.fn();
      const failed = new ReadableStream<Uint8Array>({ cancel });
      const provider = createBridgeRscClientComponent({
        createRoot,
        hydrateRoot,
        fetchFlight: jest
          .fn()
          .mockResolvedValueOnce({ flight: failed, abort })
          .mockResolvedValueOnce({ flight: encodeMockRscFlight('retry') }),
        decodeRscStream(stream) {
          if (stream !== failed) return <span>Recovered</span>;
          if (failure === 'throw') throw error;
          stream.getReader();
          return Promise.reject(error);
        },
      })();

      try {
        await expect(provider.render(info)).rejects.toBe(error);
        expect(abort).toHaveBeenCalledTimes(1);
        if (failure === 'throw') expect(cancel).toHaveBeenCalledTimes(1);
        await act(async () => {
          await provider.render(info);
        });
        expect(dom.textContent).toBe('Recovered');
      } finally {
        act(() => provider.destroy(info));
      }
      expect(abort).toHaveBeenCalledTimes(1);
    },
  );

  it('aborts a pending decode only once when the root is destroyed', async () => {
    const info = {
      dom: document.createElement('div'),
      moduleName: 'catalog/List',
    };
    const abort = jest.fn();
    let started!: () => void;
    const decoding = new Promise<void>((resolve) => {
      started = resolve;
    });
    const provider = createBridgeRscClientComponent({
      createRoot,
      hydrateRoot,
      async fetchFlight() {
        return { flight: new ReadableStream<Uint8Array>(), abort };
      },
      decodeRscStream() {
        started();
        return new Promise<never>(() => {});
      },
    })();

    const rendering = provider.render(info);
    await decoding;
    provider.destroy(info);
    await rendering;
    expect(abort).toHaveBeenCalledTimes(1);
  });

  it('allows a fresh mount on the same node after a synchronous hydration decode error', async () => {
    const info = {
      dom: document.createElement('div'),
      moduleName: 'catalog/List',
    };
    const flight = new ReadableStream<Uint8Array>();
    const error = new Error('Invalid initial Flight payload');
    const provider = createBridgeRscClientComponent({
      createRoot,
      hydrateRoot,
      async fetchFlight() {
        return { flight: encodeMockRscFlight('retry') };
      },
      decodeRscStream(stream) {
        if (stream === flight) throw error;
        return <span>Recovered</span>;
      },
    })();

    try {
      await expect(
        provider.hydrate!({ ...info, flight, snapshot: {} }),
      ).rejects.toBe(error);
      await act(async () => {
        await provider.render(info);
      });
      expect(info.dom.textContent).toBe('Recovered');
    } finally {
      act(() => provider.destroy(info));
    }
  });

  it('hydrates SSR html+flight with zero mismatch, keeps client state across acceptMode=flight refresh, and cleans up on destroy', async () => {
    const { htmlRenderCalls, clientProvider, restoreFetch } =
      createMockRscService(() => 15);
    try {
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

      const recoverableErrors: unknown[] = [];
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

      const button = container.querySelector(
        '[data-testid="counter"]',
      ) as HTMLButtonElement;
      await act(async () => {
        button.click();
        button.click();
      });
      expect(button.textContent).toBe('Clicks: 2');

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

      expect(htmlRenderCalls).toHaveBeenCalledTimes(1);
      expect(
        container.querySelector('[data-testid="title"]')?.textContent,
      ).toBe('Server music');
      expect(
        container.querySelector('[data-testid="detail"]')?.textContent,
      ).toBe('Streamed music detail');
      expect(
        container.querySelector('[data-testid="counter"]')?.textContent,
      ).toBe('Clicks: 2');

      await act(async () => {
        clientProvider.destroy({ moduleName: 'catalog/List', dom: container });
      });
      expect(container.innerHTML).toBe('');
    } finally {
      restoreFetch();
    }
  });

  it('supports fresh CSR mount via render() with acceptMode=flight when no SSR hydration exists', async () => {
    const { htmlRenderCalls, clientProvider, restoreFetch } =
      createMockRscService();
    try {
      const container = document.createElement('div');
      document.body.appendChild(container);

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
      restoreFetch();
    }
  });

  it('queues concurrent render() during delayed hydrate() without creating a conflicting root, and cancels hydrate() cleanly on concurrent destroy()', async () => {
    const hydrateRootSpy = jest.fn(hydrateRoot);
    const createRootSpy = jest.fn(createRoot);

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
    if (!('messages' in ssrResult)) throw new Error('Expected message stream');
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

    await act(async () => {
      await clientProvider.render({
        dom: containerA,
        moduleName: 'catalog/List',
        category: 'vinyl',
      });
    });

    expect(createRootSpy).toHaveBeenCalledTimes(0);
    expect(hydrateRootSpy).toHaveBeenCalledTimes(0);

    await act(async () => {
      deferredA.emitRow0('books');
      deferredA.emitRow1AndClose('books');
      await hydratePromiseA;
      await new Promise((r) => setTimeout(r, 40));
    });

    expect(createRootSpy).toHaveBeenCalledTimes(0);
    expect(hydrateRootSpy).toHaveBeenCalledTimes(1);
    expect(recoverableErrors).toEqual([]);
    expect(containerA.querySelector('[data-testid="title"]')?.textContent).toBe(
      'Server vinyl',
    );
    expect(
      containerA.querySelector('[data-testid="detail"]')?.textContent,
    ).toBe('Streamed vinyl detail');

    await act(async () => {
      clientProvider.destroy({ moduleName: 'catalog/List', dom: containerA });
    });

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

    clientProvider.destroy({ moduleName: 'catalog/List', dom: containerB });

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
    const { clientProvider, restoreFetch } = createMockRscService((category) =>
      category === 'slow' ? 80 : 15,
    );
    try {
      const container = document.createElement('div');
      document.body.appendChild(container);
      const service = {
        moduleName: 'catalog/List',
        url: '/_modern/mf/service/catalog',
      };

      await act(async () => {
        await clientProvider.render({
          dom: container,
          moduleName: 'catalog/List',
          category: 'initial',
          service,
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

      await act(async () => {
        await clientProvider.render({
          dom: container,
          moduleName: 'catalog/List',
          category: 'slow',
          service,
        });
        await clientProvider.render({
          dom: container,
          moduleName: 'catalog/List',
          category: 'fast',
          service,
        });
        await new Promise((r) => setTimeout(r, 120));
      });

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
      restoreFetch();
    }
  });
});
