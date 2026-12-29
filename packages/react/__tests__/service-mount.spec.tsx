import type { Mock } from '@rstest/core';
import React from 'react';
import { act, render, waitFor, fireEvent } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { createRoot, hydrateRoot, type Root } from 'react-dom/client';
import { RemoteAppWrapper } from '../src/remote/RemoteAppWrapper';
import {
  clearPrefetchedBridgeServices,
  prefetchBridgeService,
  type EarlyBridgeServicePrefetchRecord,
} from '../src/service/browser';
import { bridgeIdentifierPrefix } from '../src/ssr-stream/identity';
import { BRIDGE_PRODUCER_PROTOCOL } from '../src/service/protocol';
import type { BridgeProviderInstance } from '../src/types';
import { loadServiceClient } from '../src/service/client';
import type { BridgeServiceClient } from '../src/service/protocol';
import { serviceApp } from '../src/service/service-app';

const testServicePlugin = serviceApp();
const serviceMount = (payload: unknown) => ({
  plugin: testServicePlugin,
  payload,
});

rs.mock('../src/service/client', () => ({ loadServiceClient: rs.fn() }));
const client = {
  name: 'weather',
  expose: './App',
  snapshot: {
    modules: [],
    buildVersion: 'build-1',
    remoteEntry: 'entry.js',
    version: 'https://service.test/mf-manifest.json',
  },
} as BridgeServiceClient;
const instance =
  {} as import('@module-federation/enhanced/runtime').ModuleFederation;
beforeEach(() => {
  rs.mocked(loadServiceClient).mockReset();
});

function Counter({ label }: { label: string }) {
  const [count, setCount] = React.useState(0);
  return (
    <button onClick={() => setCount((value) => value + 1)}>
      {label}: {count}
    </button>
  );
}
it('hands off an empty container, hydrates once before done, and retains the network across updates', async () => {
  delete window.__MF_BRIDGE_SSR__;
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  let root: Root;
  const provider: BridgeProviderInstance = {
    hydrate: rs.fn((info) => {
      root = hydrateRoot(info.dom, <Counter label={info.label as string} />);
    }),
    render: rs.fn((info) => {
      root.render(<Counter label={info.label as string} />);
    }),
    destroy: rs.fn(() => {
      root.unmount();
    }),
  };
  const originalFetch = global.fetch;
  const fetcher = rs.fn(async (_url, init) => {
    const input = JSON.parse(init.body);
    const encoder = new TextEncoder();
    return {
      status: 200,
      headers: { get: () => 'application/x-ndjson' },
      body: new ReadableStream<Uint8Array>({
        async start(controller) {
          const send = (frame: unknown) =>
            controller.enqueue(encoder.encode(JSON.stringify(frame) + '\n'));
          send({
            type: 'meta',
            protocol: BRIDGE_PRODUCER_PROTOCOL,
            buildVersion: 'build-1',
            client,
            identifierPrefix: input.request.identifierPrefix,
            hydration: 'progressive',
          });
          send({
            type: 'html',
            html: renderToString(<Counter label={input.request.props.label} />),
          });
          send({ type: 'ready', snapshot: {} });
          await pending;
          send({ type: 'done' });
          controller.close();
        },
      }),
    } as unknown as Response;
  });
  global.fetch = fetcher;
  let load!: (value: () => BridgeProviderInstance) => void;
  const loadSelectedProvider = rs.fn(
    () =>
      new Promise<() => BridgeProviderInstance>((resolve) => {
        load = resolve;
      }),
  );
  const loadProvider = rs.fn(() => {
    throw Error('stale Host provider');
  });
  const release = rs.fn();
  rs.mocked(loadServiceClient).mockImplementation(async () => ({
    factory: await loadSelectedProvider(),
    release,
  }));
  const service = {
    moduleName: 'weather/App',
    url: '/render',
    buildVersion: 'build-1',
  };
  const component = (label: string) => (
    <React.StrictMode>
      <RemoteAppWrapper
        moduleName="weather/App"
        instance={instance}
        ssrInstanceId="service-mount"
        pluginMount={serviceMount(service)}
        loadProvider={loadProvider}
        remoteProps={{ label }}
        loading={<span>Loading service</span>}
      />
    </React.StrictMode>
  );
  try {
    const view = render(component('initial'));
    await waitFor(() =>
      expect(
        view.container.querySelector('[data-mf-bridge] button'),
      ).not.toBeNull(),
    );
    const button = view.container.querySelector('button')!;
    expect(view.container.querySelector('[data-mf-bridge]')!.textContent).toBe(
      'initial: 0',
    );
    await waitFor(() =>
      expect(view.container.textContent).not.toContain('Loading service'),
    );
    expect(provider.render).not.toHaveBeenCalled();
    await act(async () => {
      load(() => provider);
    });
    await waitFor(() => expect(provider.hydrate).toHaveBeenCalledTimes(1));
    expect(loadProvider).not.toHaveBeenCalled();
    expect(loadServiceClient).toHaveBeenCalledWith(client, instance);
    fireEvent.click(button);
    await waitFor(() => expect(button.textContent).toBe('initial: 1'));
    expect(
      window.__MF_BRIDGE_SSR__!.get(
        view.container.querySelector('[data-mf-bridge]')!.id,
      ),
    ).toBeDefined();
    view.rerender(component('updated'));
    await waitFor(() => expect(button.textContent).toBe('updated: 1'));
    expect(fetcher).toHaveBeenCalledTimes(1);
    await act(async () => {
      finish();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(view.container.querySelector('button')).toBe(button);
    expect(provider.hydrate).toHaveBeenCalledTimes(1);
    view.unmount();
    await waitFor(() => expect(provider.destroy).toHaveBeenCalledTimes(1));
    expect(release).toHaveBeenCalledTimes(1);
  } finally {
    finish();
    global.fetch = originalFetch;
    delete window.__MF_BRIDGE_SSR__;
  }
});

it.each([true, false])(
  'releases completed=%s Service sessions across real StrictMode unmounts and fresh mounts',
  async (complete) => {
    delete window.__MF_BRIDGE_SSR__;
    const originalFetch = global.fetch;
    const snapshots: unknown[] = [];
    const responses: Array<{ cancel: Mock }> = [];
    const encoder = new TextEncoder();
    global.fetch = rs.fn(async (_url, init) => {
      const input = JSON.parse(init!.body as string);
      const snapshot = { data: `mount-${snapshots.length}` };
      snapshots.push(snapshot);
      const cancel = rs.fn();
      responses.push({ cancel });
      return {
        status: 200,
        headers: { get: () => 'application/x-ndjson' },
        body: new ReadableStream<Uint8Array>({
          start(controller) {
            const send = (frame: unknown) =>
              controller.enqueue(encoder.encode(JSON.stringify(frame) + '\n'));
            send({
              type: 'meta',
              protocol: BRIDGE_PRODUCER_PROTOCOL,
              buildVersion: 'build-1',
              client,
              identifierPrefix: input.request.identifierPrefix,
              hydration: 'progressive',
            });
            send({
              type: 'html',
              html: renderToString(
                <Counter label={input.request.props.label} />,
              ),
            });
            send({ type: 'ready', snapshot });
            if (complete) {
              send({ type: 'done' });
              controller.close();
            }
          },
          cancel,
        }),
      } as unknown as Response;
    });
    const released: string[] = [];
    try {
      for (let mount = 0; mount < 3; mount++) {
        let root: Root;
        const provider: BridgeProviderInstance = {
          hydrate: rs.fn((info) => {
            expect(info.snapshot).toEqual(snapshots[mount]);
            root = hydrateRoot(
              info.dom,
              <Counter label={info.label as string} />,
            );
          }),
          render: rs.fn((info) =>
            root.render(<Counter label={info.label as string} />),
          ),
          destroy: rs.fn(() => root.unmount()),
        };
        const release = rs.fn();
        rs.mocked(loadServiceClient).mockResolvedValue({
          factory: () => provider,
          release,
        });
        const view = render(
          <React.StrictMode>
            <RemoteAppWrapper
              moduleName="weather/App"
              instance={instance}
              ssrInstanceId="repeat-service"
              pluginMount={serviceMount({
                moduleName: 'weather/App',
                url: '/render',
                buildVersion: 'build-1',
              })}
              loadProvider={async () => () => provider}
              remoteProps={{ label: `mount-${mount}` }}
            />
          </React.StrictMode>,
        );
        await waitFor(() => expect(provider.hydrate).toHaveBeenCalledTimes(1));
        const container =
          view.container.querySelector<HTMLElement>('[data-mf-bridge]')!;
        const id = container.id;
        const runtime = window.__MF_BRIDGE_SSR__!;
        const session = runtime.get(id) as any;
        expect(session.container).toBe(container);
        expect(session.snapshot).toEqual(snapshots[mount]);
        if (complete) await session.done;
        else expect(session.complete).toBe(false);
        for (const old of released) {
          runtime.expect(old);
          runtime.accept(old, { type: 'html', html: '<p>late old HTML</p>' });
          runtime.accept(old, { type: 'error', message: 'late old failure' });
          expect(runtime.get(old)).toBeUndefined();
        }
        const button = container.querySelector('button')!;
        fireEvent.click(button);
        await waitFor(() =>
          expect(button.textContent).toBe(`mount-${mount}: 1`),
        );
        expect(container.textContent).not.toContain('late old HTML');
        expect(new Set([...released, id]).size).toBe(mount + 1);
        view.unmount();
        await waitFor(() => expect(provider.destroy).toHaveBeenCalledTimes(1));
        expect(release).toHaveBeenCalledTimes(1);
        expect(runtime.get(id)).toBeUndefined();
        expect(runtime.claim(id, container)).toBeUndefined();
        expect(session.container).toBeUndefined();
        expect(session.snapshot).toBeUndefined();
        expect(container.isConnected).toBe(false);
        if (!complete)
          await waitFor(() =>
            expect(responses[mount].cancel).toHaveBeenCalledTimes(1),
          );
        released.push(id);
      }
      expect(global.fetch).toHaveBeenCalledTimes(3);
    } finally {
      global.fetch = originalFetch;
      delete window.__MF_BRIDGE_SSR__;
    }
  },
);

it('starts loadServiceClient immediately on meta in parallel with HTML/ready and hides loading on first HTML chunk', async () => {
  delete window.__MF_BRIDGE_SSR__;
  const originalFetch = global.fetch;
  let sendHTML!: () => void;
  let sendReady!: () => void;
  const htmlGate = new Promise<void>((resolve) => {
    sendHTML = resolve;
  });
  const readyGate = new Promise<void>((resolve) => {
    sendReady = resolve;
  });
  let root: Root;
  const provider: BridgeProviderInstance = {
    hydrate: rs.fn((info) => {
      root = hydrateRoot(info.dom, <Counter label={info.label as string} />);
    }),
    render: rs.fn((info) => {
      root.render(<Counter label={info.label as string} />);
    }),
    destroy: rs.fn(() => {
      root.unmount();
    }),
  };
  const release = rs.fn();
  rs.mocked(loadServiceClient).mockResolvedValue({
    factory: () => provider,
    release,
  });
  global.fetch = rs.fn(async (_url, init) => {
    const input = JSON.parse(init!.body as string);
    const encoder = new TextEncoder();
    return {
      status: 200,
      headers: { get: () => 'application/x-ndjson' },
      body: new ReadableStream<Uint8Array>({
        async start(controller) {
          const send = (frame: unknown) =>
            controller.enqueue(encoder.encode(JSON.stringify(frame) + '\n'));
          send({
            type: 'meta',
            protocol: BRIDGE_PRODUCER_PROTOCOL,
            buildVersion: 'build-1',
            client,
            identifierPrefix: input.request.identifierPrefix,
            hydration: 'progressive',
          });
          await htmlGate;
          send({
            type: 'html',
            html: renderToString(<Counter label={input.request.props.label} />),
          });
          await readyGate;
          send({ type: 'ready', snapshot: {} });
          send({ type: 'done' });
          controller.close();
        },
      }),
    } as unknown as Response;
  });
  try {
    const view = render(
      <RemoteAppWrapper
        moduleName="weather/App"
        instance={instance}
        ssrInstanceId="parallel-service"
        pluginMount={serviceMount({
          moduleName: 'weather/App',
          url: '/render',
        })}
        loadProvider={async () => () => provider}
        remoteProps={{ label: 'parallel' }}
        loading={<span data-testid="svc-loading">Loading service</span>}
      />,
    );
    // Before first HTML arrives: loading placeholder is visible, AND loadServiceClient
    // has ALREADY started from the initial `meta` frame without waiting for `ready`!
    expect(view.queryByTestId('svc-loading')).not.toBeNull();
    await waitFor(() =>
      expect(loadServiceClient).toHaveBeenCalledWith(client, instance),
    );
    expect(provider.hydrate).not.toHaveBeenCalled();

    // First HTML chunk arrives (ready still pending): loading hides immediately!
    await act(async () => {
      sendHTML();
    });
    await waitFor(() =>
      expect(
        view.container.querySelector('[data-mf-bridge] button'),
      ).not.toBeNull(),
    );
    await waitFor(() => expect(view.queryByTestId('svc-loading')).toBeNull());
    expect(provider.hydrate).not.toHaveBeenCalled();

    // Ready arrives: already-loaded client hydrates immediately.
    await act(async () => {
      sendReady();
    });
    await waitFor(() => expect(provider.hydrate).toHaveBeenCalledTimes(1));
    view.unmount();
    await waitFor(() => expect(provider.destroy).toHaveBeenCalledTimes(1));
    expect(release).toHaveBeenCalledTimes(1);
  } finally {
    sendHTML();
    sendReady();
    global.fetch = originalFetch;
    delete window.__MF_BRIDGE_SSR__;
  }
});

describe('prefetchBridgeService & early CSR route claim', () => {
  afterEach(() => {
    clearPrefetchedBridgeServices();
    document.head.innerHTML = '';
    delete window.__MF_BRIDGE_SSR__;
  });

  it('prefetches and buffers NDJSON stream before React mounts, then claims buffered HTML in StrictMode with 0 extra POSTs', async () => {
    const originalFetch = global.fetch;
    const richClient: BridgeServiceClient = {
      name: 'weather',
      expose: './App',
      snapshot: {
        modules: [
          {
            moduleName: 'App',
            modulePath: './App',
            assets: {
              js: { sync: ['static/js/expose-App.js'], async: [] },
              css: { sync: [], async: [] },
            },
          },
        ],
        buildVersion: 'build-prefetch-1',
        publicPath: 'https://cdn.weather.test/',
        remoteEntry: 'vmok-remote-entry.js',
        version: 'https://cdn.weather.test/vmok-manifest.json',
      } as any,
    };
    const fetcher = rs.fn(async (_url, init) => {
      expect(init?.credentials).toBe('include');
      expect(init?.headers).toMatchObject({
        'x-early-token': 'prefetched-1',
        'content-type': 'application/json',
      });
      const input = JSON.parse(init!.body as string);
      const encoder = new TextEncoder();
      return {
        status: 200,
        headers: { get: () => 'application/x-ndjson' },
        body: new ReadableStream<Uint8Array>({
          start(controller) {
            const send = (frame: unknown) =>
              controller.enqueue(encoder.encode(JSON.stringify(frame) + '\n'));
            send({
              type: 'meta',
              protocol: BRIDGE_PRODUCER_PROTOCOL,
              buildVersion: 'build-prefetch-1',
              client: richClient,
              identifierPrefix: input.request.identifierPrefix,
              hydration: 'progressive',
            });
            send({
              type: 'html',
              html: renderToString(
                <Counter label={input.request.props.label} />,
              ),
            });
            send({ type: 'ready', snapshot: { prefetched: true } });
            send({ type: 'done' });
            controller.close();
          },
        }),
      } as unknown as Response;
    });
    global.fetch = fetcher;

    let root: Root;
    const provider: BridgeProviderInstance = {
      hydrate: rs.fn((info) => {
        expect(info.snapshot).toEqual({ prefetched: true });
        root = hydrateRoot(info.dom, <Counter label={info.label as string} />);
      }),
      render: rs.fn((info) => {
        root.render(<Counter label={info.label as string} />);
      }),
      destroy: rs.fn(() => {
        root.unmount();
      }),
    };
    const release = rs.fn();
    rs.mocked(loadServiceClient).mockResolvedValue({
      factory: () => provider,
      release,
    });

    try {
      // 1. Early route hit before React or MF runtime mounts!
      const handle = prefetchBridgeService({
        url: '/render',
        moduleName: 'weather/App',
        request: { url: location.href, basename: '/weather/' },
        props: { label: 'early-ssr' },
        credentials: 'include',
        headers: { 'x-early-token': 'prefetched-1' },
      });
      await handle.done;
      expect(fetcher).toHaveBeenCalledTimes(1);

      // Client JS chunks from meta.client are already preloaded in <head> before mount!
      const preloadedHrefs = Array.from(
        document.head.querySelectorAll('link[rel="preload"]'),
      ).map((el) => el.getAttribute('href'));
      expect(preloadedHrefs).toEqual(
        expect.arrayContaining([
          'https://cdn.weather.test/vmok-remote-entry.js',
          'https://cdn.weather.test/static/js/expose-App.js',
        ]),
      );

      // 2. Host finishes 2s init and mounts <RemoteAppWrapper> under StrictMode
      const view = render(
        <React.StrictMode>
          <RemoteAppWrapper
            moduleName="weather/App"
            instance={instance}
            ssrInstanceId="claimed-prefetch"
            pluginMount={serviceMount({
              moduleName: 'weather/App',
              url: '/render',
              credentials: 'include',
              headers: { 'x-early-token': 'prefetched-1' },
            })}
            routing={{ basename: '/weather' }}
            loadProvider={async () => () => provider}
            remoteProps={{ label: 'early-ssr' }}
            loading={<span data-testid="claimed-loading">Loading</span>}
          />
        </React.StrictMode>,
      );

      await waitFor(() =>
        expect(
          view.container.querySelector('[data-mf-bridge] button')?.textContent,
        ).toBe('early-ssr: 0'),
      );
      expect(view.queryByTestId('claimed-loading')).toBeNull();
      await waitFor(() => expect(provider.hydrate).toHaveBeenCalledTimes(1));
      // Claimed the prefetched stream with ZERO duplicate POST requests!
      expect(fetcher).toHaveBeenCalledTimes(1);

      fireEvent.click(view.container.querySelector('button')!);
      await waitFor(() =>
        expect(view.container.querySelector('button')!.textContent).toBe(
          'early-ssr: 1',
        ),
      );
      view.unmount();
      await waitFor(() => expect(provider.destroy).toHaveBeenCalledTimes(1));
      expect(release).toHaveBeenCalledTimes(1);
    } finally {
      global.fetch = originalFetch;
    }
  });

  it('falls back to a fresh POST when a prefetch expires past ttlMs or is aborted via AbortController', async () => {
    const originalFetch = global.fetch;
    let calls = 0;
    global.fetch = rs.fn(async (_url, init) => {
      const callIndex = ++calls;
      const input = JSON.parse(init!.body as string);
      const encoder = new TextEncoder();
      return {
        status: 200,
        headers: { get: () => 'application/x-ndjson' },
        body: new ReadableStream<Uint8Array>({
          start(controller) {
            const send = (frame: unknown) =>
              controller.enqueue(encoder.encode(JSON.stringify(frame) + '\n'));
            send({
              type: 'meta',
              protocol: BRIDGE_PRODUCER_PROTOCOL,
              buildVersion: 'build-1',
              client,
              identifierPrefix: input.request.identifierPrefix,
              hydration: 'progressive',
            });
            send({
              type: 'html',
              html: renderToString(<Counter label={`call-${callIndex}`} />),
            });
            send({ type: 'ready', snapshot: { callIndex } });
            send({ type: 'done' });
            controller.close();
          },
        }),
      } as unknown as Response;
    });

    let root: Root;
    const provider: BridgeProviderInstance = {
      hydrate: rs.fn((info) => {
        root = hydrateRoot(
          info.dom,
          <Counter label={`call-${(info.snapshot as any).callIndex}`} />,
        );
      }),
      render: rs.fn(),
      destroy: rs.fn(() => root.unmount()),
    };
    rs.mocked(loadServiceClient).mockResolvedValue({
      factory: () => provider,
      release: rs.fn(),
    });

    try {
      // 1. Aborted prefetch is evicted
      const aborter = new AbortController();
      prefetchBridgeService({
        url: '/render',
        moduleName: 'weather/App',
        props: { label: 'test' },
        signal: aborter.signal,
      });
      aborter.abort();

      // 2. Expired TTL prefetch is evicted
      prefetchBridgeService({
        url: '/render',
        moduleName: 'weather/App',
        props: { label: 'test' },
        ttlMs: 15,
      });
      await new Promise((resolve) => setTimeout(resolve, 35));

      const view = render(
        <RemoteAppWrapper
          moduleName="weather/App"
          instance={instance}
          ssrInstanceId="expired-fallback"
          pluginMount={serviceMount({
            moduleName: 'weather/App',
            url: '/render',
          })}
          loadProvider={async () => () => provider}
          remoteProps={{ label: 'test' }}
        />,
      );
      await waitFor(() => expect(provider.hydrate).toHaveBeenCalledTimes(1));
      expect(calls).toBe(3);
      expect(view.container.querySelector('button')?.textContent).toBe(
        'call-3: 0',
      );
      view.unmount();
    } finally {
      global.fetch = originalFetch;
    }
  });

  it('adopts an early HTML <head> inline window.__MF_BRIDGE_PREFETCH__ record and claims it seamlessly', async () => {
    const originalFetch = global.fetch;
    const renderId = 'mf-early-1';
    const identifierPrefix = bridgeIdentifierPrefix(renderId, 'mf-client');
    const controller = new AbortController();
    const encoder = new TextEncoder();

    const fetcher = rs.fn(async () => {
      return {
        status: 200,
        headers: { get: () => 'application/x-ndjson' },
        body: new ReadableStream<Uint8Array>({
          start(stream) {
            const send = (frame: unknown) =>
              stream.enqueue(encoder.encode(JSON.stringify(frame) + '\n'));
            send({
              type: 'meta',
              protocol: BRIDGE_PRODUCER_PROTOCOL,
              buildVersion: 'build-early',
              client,
              identifierPrefix,
              hydration: 'progressive',
            });
            send({
              type: 'html',
              html: renderToString(<Counter label="head-early" />),
            });
            send({ type: 'ready', snapshot: { fromHead: true } });
            send({ type: 'done' });
            stream.close();
          },
        }),
      } as unknown as Response;
    });
    global.fetch = fetcher;

    const earlyRecord: EarlyBridgeServicePrefetchRecord = {
      url: `${location.origin}/render`,
      moduleName: 'weather/App',
      renderId,
      identifierPrefix,
      request: { url: location.href, props: { label: 'head-early' } },
      controller,
      response: fetcher(),
      createdAt: Date.now(),
      ttlMs: 15000,
    };
    (window as any).__MF_BRIDGE_PREFETCH__ = [earlyRecord];

    let root: Root;
    const provider: BridgeProviderInstance = {
      hydrate: rs.fn((info) => {
        expect(info.snapshot).toEqual({ fromHead: true });
        expect(info.rootOptions?.identifierPrefix).toBe(identifierPrefix);
        root = hydrateRoot(info.dom, <Counter label="head-early" />, {
          identifierPrefix,
        });
      }),
      render: rs.fn(),
      destroy: rs.fn(() => root.unmount()),
    };
    rs.mocked(loadServiceClient).mockResolvedValue({
      factory: () => provider,
      release: rs.fn(),
    });

    try {
      const view = render(
        <RemoteAppWrapper
          moduleName="weather/App"
          instance={instance}
          ssrInstanceId="head-adopted"
          pluginMount={serviceMount({
            moduleName: 'weather/App',
            url: '/render',
          })}
          loadProvider={async () => () => provider}
          remoteProps={{ label: 'head-early' }}
        />,
      );
      await waitFor(() => expect(provider.hydrate).toHaveBeenCalledTimes(1));
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(view.container.querySelector('button')?.textContent).toBe(
        'head-early: 0',
      );
      view.unmount();
    } finally {
      global.fetch = originalFetch;
      delete (window as any).__MF_BRIDGE_PREFETCH__;
    }
  });
});

describe('Service App SSR automatic in-place CSR fallback', () => {
  class ErrorBoundary extends React.Component<
    React.PropsWithChildren,
    { error: Error | null }
  > {
    state = { error: null as Error | null };
    static getDerivedStateFromError(error: Error) {
      return { error };
    }
    render() {
      return this.state.error ? (
        <p role="alert">{this.state.error.message}</p>
      ) : (
        this.props.children
      );
    }
  }

  function createCsrProvider(
    renderSpy = rs.fn(),
    destroySpy = rs.fn(),
  ): BridgeProviderInstance {
    let csrRoot: Root | undefined;
    return {
      render: rs.fn((info) => {
        renderSpy(info);
        if (!csrRoot) csrRoot = createRoot(info.dom);
        csrRoot.render(<Counter label={`csr-${info.label as string}`} />);
      }),
      destroy: rs.fn((info) => {
        destroySpy(info);
        csrRoot?.unmount();
        csrRoot = undefined;
      }),
    };
  }

  afterEach(() => {
    clearPrefetchedBridgeServices();
    delete window.__MF_BRIDGE_SSR__;
  });

  it.each([
    [
      'network TypeError (Failed to fetch)',
      async () => {
        throw new TypeError('Failed to fetch');
      },
    ],
    [
      'HTTP 500 response',
      async () =>
        ({
          status: 500,
          headers: { get: () => 'text/plain' },
          body: null,
        }) as unknown as Response,
    ],
    [
      'HTTP 502 response',
      async () =>
        ({
          status: 502,
          headers: { get: () => 'text/html' },
          body: null,
        }) as unknown as Response,
    ],
    [
      'unexpected Content-Type',
      async () =>
        ({
          status: 200,
          headers: { get: () => 'text/html; charset=utf-8' },
          body: new ReadableStream({
            start(c) {
              c.enqueue(new TextEncoder().encode('<html>bad gateway</html>'));
              c.close();
            },
          }),
        }) as unknown as Response,
    ],
    [
      'mid-stream truncation without done frame',
      async (_url: unknown, init: RequestInit | undefined) => {
        const input = JSON.parse(init!.body as string);
        const encoder = new TextEncoder();
        return {
          status: 200,
          headers: { get: () => 'application/x-ndjson' },
          body: new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(
                encoder.encode(
                  JSON.stringify({
                    type: 'meta',
                    protocol: BRIDGE_PRODUCER_PROTOCOL,
                    buildVersion: 'build-1',
                    client,
                    identifierPrefix: input.request.identifierPrefix,
                    hydration: 'progressive',
                  }) + '\n',
                ),
              );
              controller.enqueue(
                encoder.encode(
                  JSON.stringify({
                    type: 'html',
                    html: '<p>partial SSR</p>',
                  }) + '\n',
                ),
              );
              controller.error(new Error('network stream reset'));
            },
          }),
        } as unknown as Response;
      },
    ],
    [
      'server error frame in NDJSON stream',
      async (_url: unknown, init: RequestInit | undefined) => {
        const input = JSON.parse(init!.body as string);
        const encoder = new TextEncoder();
        return {
          status: 200,
          headers: { get: () => 'application/x-ndjson' },
          body: new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(
                encoder.encode(
                  JSON.stringify({
                    type: 'meta',
                    protocol: BRIDGE_PRODUCER_PROTOCOL,
                    buildVersion: 'build-1',
                    client,
                    identifierPrefix: input.request.identifierPrefix,
                    hydration: 'progressive',
                  }) + '\n',
                ),
              );
              controller.enqueue(
                encoder.encode(
                  JSON.stringify({
                    type: 'error',
                    message: 'Producer SSR crashed',
                    status: 500,
                  }) + '\n',
                ),
              );
              controller.close();
            },
          }),
        } as unknown as Response;
      },
    ],
  ])(
    'automatically falls back to in-place CSR on %s',
    async (_label, fetchImpl) => {
      const originalFetch = global.fetch;
      const consoleWarn = rs
        .spyOn(console, 'warn')
        .mockImplementation(() => {});
      global.fetch = rs.fn(fetchImpl as any);
      const selectedRelease = rs.fn();
      rs.mocked(loadServiceClient).mockResolvedValue({
        factory: () => ({
          hydrate: rs.fn(),
          render: rs.fn(),
          destroy: rs.fn(),
        }),
        release: selectedRelease,
      });
      const renderSpy = rs.fn();
      const destroySpy = rs.fn();
      const csrProvider = createCsrProvider(renderSpy, destroySpy);
      const loadProvider = rs.fn(async () => () => csrProvider);
      const onSSRFallback = rs.fn();
      const service = { moduleName: 'weather/App', url: '/render' };
      try {
        const view = render(
          <React.StrictMode>
            <ErrorBoundary>
              <RemoteAppWrapper
                moduleName="weather/App"
                instance={instance}
                ssrInstanceId="service-auto-csr"
                pluginMount={serviceMount(service)}
                loadProvider={loadProvider}
                onSSRFallback={onSSRFallback}
                remoteProps={{ label: 'weather' }}
                loading={<span data-testid="svc-loading">Loading</span>}
              />
            </ErrorBoundary>
          </React.StrictMode>,
        );
        await waitFor(() =>
          expect(view.container.querySelector('button')?.textContent).toBe(
            'csr-weather: 0',
          ),
        );
        expect(view.queryByTestId('svc-loading')).toBeNull();
        expect(view.container.querySelector('[role="alert"]')).toBeNull();
        expect(loadProvider).toHaveBeenCalledTimes(1);
        expect(renderSpy).toHaveBeenCalledTimes(1);
        // Render params passed to CSR provider must carry a live (non-aborted) signal
        // and no stale SSR hydration snapshot/updates/flight metadata.
        const renderArg = renderSpy.mock.calls[0][0];
        expect(renderArg.signal?.aborted).toBe(false);
        expect(renderArg.snapshot).toBeUndefined();
        expect(renderArg.updates).toBeUndefined();
        expect(renderArg.flight).toBeUndefined();
        expect(onSSRFallback).toHaveBeenCalledTimes(1);
        expect(onSSRFallback.mock.calls[0][0]).toMatchObject({
          moduleName: 'weather/App',
          mode: 'service',
        });
        expect(consoleWarn.mock.calls.flat().join(' ')).toContain(
          "Bridge 'weather/App' SSR failed; falling back to CSR.",
        );
        // Verify interactivity and subsequent prop updates on the CSR root.
        const button = view.container.querySelector('button')!;
        fireEvent.click(button);
        await waitFor(() => expect(button.textContent).toBe('csr-weather: 1'));
        view.rerender(
          <React.StrictMode>
            <ErrorBoundary>
              <RemoteAppWrapper
                moduleName="weather/App"
                instance={instance}
                ssrInstanceId="service-auto-csr"
                pluginMount={serviceMount(service)}
                loadProvider={loadProvider}
                onSSRFallback={onSSRFallback}
                remoteProps={{ label: 'updated' }}
                loading={<span data-testid="svc-loading">Loading</span>}
              />
            </ErrorBoundary>
          </React.StrictMode>,
        );
        await waitFor(() => expect(button.textContent).toBe('csr-updated: 1'));
        view.unmount();
        await waitFor(() => expect(destroySpy).toHaveBeenCalledTimes(1));
      } finally {
        consoleWarn.mockRestore();
        global.fetch = originalFetch;
      }
    },
  );

  it('destroys partially hydrated SSR provider and clears DOM before CSR fallback when hydrateRemoteRoot throws or post-ready stream fails', async () => {
    for (const failureMode of ['hydrate-throws', 'post-ready-error'] as const) {
      delete window.__MF_BRIDGE_SSR__;
      const originalFetch = global.fetch;
      const consoleWarn = rs
        .spyOn(console, 'warn')
        .mockImplementation(() => {});
      const consoleError = rs
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      let triggerLateError!: () => void;
      const lateGate = new Promise<void>((resolve) => {
        triggerLateError = resolve;
      });
      global.fetch = rs.fn(async (_url, init) => {
        const input = JSON.parse(init!.body as string);
        const encoder = new TextEncoder();
        return {
          status: 200,
          headers: { get: () => 'application/x-ndjson' },
          body: new ReadableStream<Uint8Array>({
            async start(controller) {
              const send = (frame: unknown) =>
                controller.enqueue(
                  encoder.encode(JSON.stringify(frame) + '\n'),
                );
              send({
                type: 'meta',
                protocol: BRIDGE_PRODUCER_PROTOCOL,
                buildVersion: 'build-1',
                client,
                identifierPrefix: input.request.identifierPrefix,
                hydration: 'progressive',
              });
              send({
                type: 'html',
                html: renderToString(
                  <Counter label={input.request.props.label} />,
                ),
              });
              send({ type: 'ready', snapshot: {} });
              if (failureMode === 'post-ready-error') {
                await lateGate;
                send({
                  type: 'error',
                  message: 'Deferred stream exploded',
                  status: 500,
                });
              } else {
                send({ type: 'done' });
              }
              controller.close();
            },
          }),
        } as unknown as Response;
      });

      const events: string[] = [];
      let ssrRoot: Root | undefined;
      const ssrProvider: BridgeProviderInstance = {
        hydrate: rs.fn((info) => {
          events.push('ssr-hydrate');
          ssrRoot = hydrateRoot(
            info.dom,
            <Counter label={info.label as string} />,
          );
          if (failureMode === 'hydrate-throws') {
            throw new Error('hydrateRemoteRoot exploded');
          }
        }),
        render: rs.fn(),
        destroy: rs.fn(() => {
          events.push('ssr-destroy');
          ssrRoot?.unmount();
          ssrRoot = undefined;
        }),
      };
      const ssrClientRelease = rs.fn(() => {
        events.push('ssr-client-release');
      });
      rs.mocked(loadServiceClient).mockResolvedValue({
        factory: () => ssrProvider,
        release: ssrClientRelease,
      });

      const csrProvider = createCsrProvider(
        () => events.push('csr-render'),
        () => events.push('csr-destroy'),
      );
      const loadProvider = rs.fn(async () => () => csrProvider);

      try {
        const view = render(
          <ErrorBoundary>
            <RemoteAppWrapper
              moduleName="weather/App"
              instance={instance}
              ssrInstanceId={`svc-${failureMode}`}
              pluginMount={serviceMount({
                moduleName: 'weather/App',
                url: '/render',
              })}
              loadProvider={loadProvider}
              remoteProps={{ label: failureMode }}
            />
          </ErrorBoundary>,
        );
        if (failureMode === 'post-ready-error') {
          await waitFor(() =>
            expect(ssrProvider.hydrate).toHaveBeenCalledTimes(1),
          );
          await act(async () => {
            triggerLateError();
          });
        }
        await waitFor(() =>
          expect(view.container.querySelector('button')?.textContent).toBe(
            `csr-${failureMode}: 0`,
          ),
        );
        expect(loadProvider).toHaveBeenCalledTimes(1);
        expect(ssrProvider.destroy).toHaveBeenCalledTimes(1);
        expect(ssrClientRelease).toHaveBeenCalledTimes(1);
        // Must destroy old SSR root and release its client scope BEFORE CSR render!
        expect(events).toEqual([
          'ssr-hydrate',
          'ssr-destroy',
          'ssr-client-release',
          'csr-render',
        ]);
        // Must not emit React double-createRoot error.
        expect(
          consoleError.mock.calls
            .flat()
            .join(' ')
            .includes('already been passed to createRoot'),
        ).toBe(false);
        view.unmount();
        await waitFor(() => expect(events).toContain('csr-destroy'));
      } finally {
        triggerLateError();
        consoleError.mockRestore();
        consoleWarn.mockRestore();
        global.fetch = originalFetch;
      }
    }
  });

  it('retries CSR fallback only once and propagates terminal error to ErrorBoundary when CSR loadProvider or render also fails', async () => {
    for (const csrFailStage of ['loadProvider', 'render'] as const) {
      delete window.__MF_BRIDGE_SSR__;
      const originalFetch = global.fetch;
      const consoleWarn = rs
        .spyOn(console, 'warn')
        .mockImplementation(() => {});
      const consoleError = rs
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      global.fetch = rs.fn(async () => {
        throw new TypeError('Failed to fetch');
      });
      const renderSpy = rs.fn(() => {
        throw new Error('CSR render failed');
      });
      const loadProvider =
        csrFailStage === 'loadProvider'
          ? rs.fn(async () => {
              throw new Error('CSR bundle 404');
            })
          : rs.fn(async () => () => ({
              render: renderSpy,
              destroy: rs.fn(),
            }));
      const onSSRFallback = rs.fn();
      try {
        const view = render(
          <ErrorBoundary>
            <RemoteAppWrapper
              moduleName="weather/App"
              instance={instance}
              ssrInstanceId={`svc-both-fail-${csrFailStage}`}
              pluginMount={serviceMount({
                moduleName: 'weather/App',
                url: '/render',
              })}
              loadProvider={loadProvider}
              onSSRFallback={onSSRFallback}
              hasFallback
              remoteProps={{ label: 'fail' }}
            />
          </ErrorBoundary>,
        );
        await waitFor(() =>
          expect(
            view.container.querySelector('[role="alert"]')?.textContent,
          ).toBe(
            csrFailStage === 'loadProvider'
              ? 'CSR bundle 404'
              : 'CSR render failed',
          ),
        );
        // Must attempt CSR fallback strictly ONCE (no infinite loop).
        expect(loadProvider).toHaveBeenCalledTimes(1);
        expect(onSSRFallback).toHaveBeenCalledTimes(1);
        if (csrFailStage === 'render') {
          expect(renderSpy).toHaveBeenCalledTimes(1);
        }
        view.unmount();
      } finally {
        consoleError.mockRestore();
        consoleWarn.mockRestore();
        global.fetch = originalFetch;
      }
    }
  });

  it('does not fall back to CSR on HTTP 409 conflict and propagates 409 directly to ErrorBoundary', async () => {
    const originalFetch = global.fetch;
    const consoleError = rs
      .spyOn(console, 'error')
      .mockImplementation(() => {});
    global.fetch = rs.fn(
      async () =>
        ({
          status: 409,
          headers: { get: () => 'text/plain' },
          body: null,
        }) as unknown as Response,
    );
    const loadProvider = rs.fn(async () => () => createCsrProvider());
    const onSSRFallback = rs.fn();
    try {
      const view = render(
        <ErrorBoundary>
          <RemoteAppWrapper
            moduleName="weather/App"
            instance={instance}
            ssrInstanceId="svc-conflict-409"
            pluginMount={serviceMount({
              moduleName: 'weather/App',
              url: '/render',
            })}
            loadProvider={loadProvider}
            onSSRFallback={onSSRFallback}
            hasFallback
            remoteProps={{ label: 'conflict' }}
          />
        </ErrorBoundary>,
      );
      await waitFor(() =>
        expect(
          view.container.querySelector('[role="alert"]')?.textContent,
        ).toContain('409'),
      );
      expect(loadProvider).not.toHaveBeenCalled();
      expect(onSSRFallback).not.toHaveBeenCalled();
      view.unmount();
    } finally {
      consoleError.mockRestore();
      global.fetch = originalFetch;
    }
  });

  it('does not trigger CSR fallback when component unmounts while Service SSR fetch is in-flight', async () => {
    const originalFetch = global.fetch;
    let rejectFetch!: (reason: unknown) => void;
    const fetchStarted = new Promise<void>((resolve) => {
      global.fetch = rs.fn((_url, init) => {
        resolve();
        return new Promise((_res, reject) => {
          rejectFetch = reject;
          init?.signal?.addEventListener(
            'abort',
            () => reject(init.signal?.reason || new Error('Aborted')),
            { once: true },
          );
        });
      });
    });
    const loadProvider = rs.fn(async () => () => createCsrProvider());
    const onSSRFallback = rs.fn();
    try {
      const view = render(
        <ErrorBoundary>
          <RemoteAppWrapper
            moduleName="weather/App"
            instance={instance}
            ssrInstanceId="svc-unmount-abort"
            pluginMount={serviceMount({
              moduleName: 'weather/App',
              url: '/render',
            })}
            loadProvider={loadProvider}
            onSSRFallback={onSSRFallback}
            remoteProps={{ label: 'abort' }}
          />
        </ErrorBoundary>,
      );
      await fetchStarted;
      view.unmount();
      rejectFetch(new Error('Aborted'));
      await new Promise((resolve) => setTimeout(resolve, 25));
      expect(loadProvider).not.toHaveBeenCalled();
      expect(onSSRFallback).not.toHaveBeenCalled();
    } finally {
      global.fetch = originalFetch;
    }
  });

  it('falls back to CSR when loadServiceClient fails on the server-selected client version', async () => {
    const originalFetch = global.fetch;
    const consoleWarn = rs.spyOn(console, 'warn').mockImplementation(() => {});
    global.fetch = rs.fn(async (_url, init) => {
      const input = JSON.parse(init!.body as string);
      const encoder = new TextEncoder();
      return {
        status: 200,
        headers: { get: () => 'application/x-ndjson' },
        body: new ReadableStream<Uint8Array>({
          start(controller) {
            const send = (frame: unknown) =>
              controller.enqueue(encoder.encode(JSON.stringify(frame) + '\n'));
            send({
              type: 'meta',
              protocol: BRIDGE_PRODUCER_PROTOCOL,
              buildVersion: 'build-1',
              client,
              identifierPrefix: input.request.identifierPrefix,
              hydration: 'progressive',
            });
            send({ type: 'html', html: '<p>SSR shell</p>' });
            send({ type: 'ready', snapshot: {} });
            send({ type: 'done' });
            controller.close();
          },
        }),
      } as unknown as Response;
    });
    rs.mocked(loadServiceClient).mockRejectedValueOnce(
      new Error('selected client entry 404'),
    );
    const csrProvider = createCsrProvider();
    const loadProvider = rs.fn(async () => () => csrProvider);
    const onSSRFallback = rs.fn();
    try {
      const view = render(
        <ErrorBoundary>
          <RemoteAppWrapper
            moduleName="weather/App"
            instance={instance}
            ssrInstanceId="svc-client-404"
            pluginMount={serviceMount({
              moduleName: 'weather/App',
              url: '/render',
            })}
            loadProvider={loadProvider}
            onSSRFallback={onSSRFallback}
            remoteProps={{ label: 'client404' }}
          />
        </ErrorBoundary>,
      );
      await waitFor(() =>
        expect(view.container.querySelector('button')?.textContent).toBe(
          'csr-client404: 0',
        ),
      );
      expect(loadProvider).toHaveBeenCalledTimes(1);
      expect(onSSRFallback).toHaveBeenCalledWith(
        expect.objectContaining({
          moduleName: 'weather/App',
          mode: 'service',
        }),
      );
      view.unmount();
    } finally {
      consoleWarn.mockRestore();
      global.fetch = originalFetch;
    }
  });

  it('respects ssrFallback="error" opt-out in Service App SSR', async () => {
    const originalFetch = global.fetch;
    const consoleError = rs
      .spyOn(console, 'error')
      .mockImplementation(() => {});
    global.fetch = rs.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    const loadProvider = rs.fn(async () => () => createCsrProvider());
    const onSSRFallback = rs.fn();
    try {
      const view = render(
        <ErrorBoundary>
          <RemoteAppWrapper
            moduleName="weather/App"
            instance={instance}
            ssrInstanceId="svc-opt-out"
            pluginMount={serviceMount({
              moduleName: 'weather/App',
              url: '/render',
            })}
            loadProvider={loadProvider}
            onSSRFallback={onSSRFallback}
            ssrFallback="error"
            hasFallback
            remoteProps={{ label: 'opt-out' }}
          />
        </ErrorBoundary>,
      );
      await waitFor(() =>
        expect(
          view.container.querySelector('[role="alert"]')?.textContent,
        ).toBe('Failed to fetch'),
      );
      expect(loadProvider).not.toHaveBeenCalled();
      expect(onSSRFallback).not.toHaveBeenCalled();
      view.unmount();
    } finally {
      consoleError.mockRestore();
      global.fetch = originalFetch;
    }
  });

  it('does not coalesce or claim prefetches across differing headers, credentials, acceptMode, or custom fetch, and keeps auth headers out of handle.key', async () => {
    const originalFetch = global.fetch;
    const seenHeaders: Array<Record<string, string>> = [];
    const seenCredentials: Array<RequestCredentials | undefined> = [];
    const makeStreamResponse = (
      label: string,
      identifierPrefix: string,
      isFlightOnly = false,
    ) => {
      const encoder = new TextEncoder();
      const lines = isFlightOnly
        ? [
            JSON.stringify({
              type: 'meta',
              protocol: BRIDGE_PRODUCER_PROTOCOL,
              buildVersion: 'build-1',
              mode: 'rsc',
              hydration: 'flight',
              identifierPrefix,
              client,
            }),
            JSON.stringify({ type: 'flight', data: '0:"ok"\n' }),
            JSON.stringify({ type: 'done' }),
          ]
        : [
            JSON.stringify({
              type: 'meta',
              protocol: BRIDGE_PRODUCER_PROTOCOL,
              buildVersion: 'build-1',
              hydration: 'complete',
              identifierPrefix,
              client,
            }),
            JSON.stringify({
              type: 'html',
              html: `<button>${label}</button>`,
            }),
            JSON.stringify({
              type: 'data',
              snapshot: {},
            }),
            JSON.stringify({ type: 'done' }),
          ];
      return {
        status: 200,
        headers: { get: () => 'application/x-ndjson' },
        body: new ReadableStream({
          start(controller) {
            controller.enqueue(encoder.encode(`${lines.join('\n')}\n`));
            controller.close();
          },
        }),
      } as unknown as Response;
    };

    global.fetch = rs.fn(async (_input, init) => {
      const headers = (init?.headers || {}) as Record<string, string>;
      const parsed = JSON.parse(String(init?.body || '{}'));
      seenHeaders.push(headers);
      seenCredentials.push(init?.credentials);
      return makeStreamResponse(
        headers['accept-language'] || headers['Accept-Language'] || 'default',
        parsed.request.identifierPrefix,
        parsed.request.acceptMode === 'flight',
      );
    });

    try {
      const en = prefetchBridgeService({
        url: '/render',
        moduleName: 'weather/App',
        props: { city: 'tokyo' },
        headers: {
          'Accept-Language': 'en',
          Authorization: 'Bearer secret-token',
        },
      });
      const zh = prefetchBridgeService({
        url: '/render',
        moduleName: 'weather/App',
        props: { city: 'tokyo' },
        headers: {
          'accept-language': 'zh',
          authorization: 'Bearer secret-token',
        },
      });
      // Same context with different header casing DOES coalesce.
      const enSameCase = prefetchBridgeService({
        url: '/render',
        moduleName: 'weather/App',
        props: { city: 'tokyo' },
        headers: {
          'accept-language': 'en',
          authorization: 'Bearer secret-token',
        },
      });
      const withCreds = prefetchBridgeService({
        url: '/render',
        moduleName: 'weather/App',
        props: { city: 'tokyo' },
        credentials: 'include',
        headers: {
          'accept-language': 'en',
          authorization: 'Bearer secret-token',
        },
      });
      const flightOnly = prefetchBridgeService({
        url: '/render',
        moduleName: 'weather/App',
        props: { city: 'tokyo' },
        request: { acceptMode: 'flight' },
        headers: {
          'accept-language': 'en',
          authorization: 'Bearer secret-token',
        },
      });
      const customFetchA = rs.fn(async (_input: any, init: any) => {
        const parsed = JSON.parse(String(init?.body || '{}'));
        return makeStreamResponse('custom-a', parsed.request.identifierPrefix);
      });
      const customFetchB = rs.fn(async (_input: any, init: any) => {
        const parsed = JSON.parse(String(init?.body || '{}'));
        return makeStreamResponse('custom-b', parsed.request.identifierPrefix);
      });
      const customA = prefetchBridgeService({
        url: '/render',
        moduleName: 'weather/App',
        props: { city: 'tokyo' },
        fetch: customFetchA as unknown as typeof fetch,
      });
      const customB = prefetchBridgeService({
        url: '/render',
        moduleName: 'weather/App',
        props: { city: 'tokyo' },
        fetch: customFetchB as unknown as typeof fetch,
      });

      expect(en).not.toBe(zh);
      expect(enSameCase).toBe(en);
      expect(withCreds).not.toBe(en);
      expect(flightOnly).not.toBe(en);
      expect(customA).not.toBe(customB);
      expect(en.key).not.toContain('secret-token');
      expect(en.key).not.toContain('Authorization');

      await Promise.all([
        en.done,
        zh.done,
        withCreds.done,
        flightOnly.done,
        customA.done,
        customB.done,
      ]);
      expect(global.fetch).toHaveBeenCalledTimes(4);
      expect(
        seenHeaders.map((h) => h['Accept-Language'] || h['accept-language']),
      ).toEqual(['en', 'zh', 'en', 'en']);
      expect(seenCredentials[2]).toBe('include');
      expect(customFetchA).toHaveBeenCalledTimes(1);
      expect(customFetchB).toHaveBeenCalledTimes(1);
    } finally {
      clearPrefetchedBridgeServices();
      global.fetch = originalFetch;
    }
  });

  it('keeps the hydrated remote root alive on React onRecoverableError without destroying or falling back to CSR', async () => {
    const originalFetch = global.fetch;
    const consoleWarn = rs.spyOn(console, 'warn').mockImplementation(() => {});
    const encoder = new TextEncoder();
    const html =
      '<div data-testid="keep"><input value="typed" /><span>server</span></div>';
    global.fetch = rs.fn(async (_input, init) => {
      const parsed = JSON.parse(String(init?.body || '{}'));
      return {
        status: 200,
        headers: { get: () => 'application/x-ndjson' },
        body: new ReadableStream({
          start(controller) {
            controller.enqueue(
              encoder.encode(
                `${JSON.stringify({
                  type: 'meta',
                  protocol: BRIDGE_PRODUCER_PROTOCOL,
                  buildVersion: 'build-1',
                  hydration: 'complete',
                  identifierPrefix: parsed.request.identifierPrefix,
                  client,
                })}\n${JSON.stringify({
                  type: 'html',
                  html,
                })}\n${JSON.stringify({
                  type: 'data',
                  snapshot: {},
                })}\n${JSON.stringify({ type: 'done' })}\n`,
              ),
            );
            controller.close();
          },
        }),
      } as unknown as Response;
    });

    const provider = {
      hydrate: rs.fn((info: any) => {
        info.rootOptions?.onRecoverableError?.(
          new Error('Minor hydration text mismatch'),
        );
      }),
      render: rs.fn(),
      destroy: rs.fn(),
    };
    const release = rs.fn();
    rs.mocked(loadServiceClient).mockResolvedValue({
      factory: () => provider,
      release,
    });
    const loadProvider = rs.fn(async () => () => createCsrProvider());
    const onSSRFallback = rs.fn();

    try {
      const view = render(
        <RemoteAppWrapper
          moduleName="weather/App"
          instance={instance}
          ssrInstanceId="svc-recoverable-only"
          pluginMount={serviceMount({
            moduleName: 'weather/App',
            url: '/render',
          })}
          loadProvider={loadProvider}
          onSSRFallback={onSSRFallback}
          remoteProps={{ label: 'keep' }}
        />,
      );

      await waitFor(() => expect(provider.hydrate).toHaveBeenCalledTimes(1));
      await new Promise((resolve) => setTimeout(resolve, 30));

      expect(provider.destroy).not.toHaveBeenCalled();
      expect(loadProvider).not.toHaveBeenCalled();
      expect(onSSRFallback).not.toHaveBeenCalled();
      expect(
        view.container.querySelector('[data-testid="keep"]'),
      ).not.toBeNull();

      view.unmount();
    } finally {
      consoleWarn.mockRestore();
      global.fetch = originalFetch;
    }
  });
});
