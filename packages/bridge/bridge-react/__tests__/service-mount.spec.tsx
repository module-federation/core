import React from 'react';
import { act, render, waitFor, fireEvent } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { hydrateRoot, type Root } from 'react-dom/client';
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

jest.mock('../src/service/client', () => ({ loadServiceClient: jest.fn() }));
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
beforeEach(() => jest.mocked(loadServiceClient).mockReset());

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
    hydrate: jest.fn((info) => {
      root = hydrateRoot(info.dom, <Counter label={info.label as string} />);
    }),
    render: jest.fn((info) => {
      root.render(<Counter label={info.label as string} />);
    }),
    destroy: jest.fn(() => {
      root.unmount();
    }),
  };
  const originalFetch = global.fetch;
  const fetcher = jest.fn(async (_url, init) => {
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
  const loadSelectedProvider = jest.fn(
    () =>
      new Promise<() => BridgeProviderInstance>((resolve) => {
        load = resolve;
      }),
  );
  const loadProvider = jest.fn(() => {
    throw Error('stale Host provider');
  });
  const release = jest.fn();
  jest.mocked(loadServiceClient).mockImplementation(async () => ({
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
        service={service}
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
    const responses: Array<{ cancel: jest.Mock }> = [];
    const encoder = new TextEncoder();
    global.fetch = jest.fn(async (_url, init) => {
      const input = JSON.parse(init!.body as string);
      const snapshot = { data: `mount-${snapshots.length}` };
      snapshots.push(snapshot);
      const cancel = jest.fn();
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
          hydrate: jest.fn((info) => {
            expect(info.snapshot).toEqual(snapshots[mount]);
            root = hydrateRoot(
              info.dom,
              <Counter label={info.label as string} />,
            );
          }),
          render: jest.fn((info) =>
            root.render(<Counter label={info.label as string} />),
          ),
          destroy: jest.fn(() => root.unmount()),
        };
        const release = jest.fn();
        jest
          .mocked(loadServiceClient)
          .mockResolvedValue({ factory: () => provider, release });
        const view = render(
          <React.StrictMode>
            <RemoteAppWrapper
              moduleName="weather/App"
              instance={instance}
              ssrInstanceId="repeat-service"
              service={{
                moduleName: 'weather/App',
                url: '/render',
                buildVersion: 'build-1',
              }}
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
    hydrate: jest.fn((info) => {
      root = hydrateRoot(info.dom, <Counter label={info.label as string} />);
    }),
    render: jest.fn((info) => {
      root.render(<Counter label={info.label as string} />);
    }),
    destroy: jest.fn(() => {
      root.unmount();
    }),
  };
  const release = jest.fn();
  jest.mocked(loadServiceClient).mockResolvedValue({
    factory: () => provider,
    release,
  });
  global.fetch = jest.fn(async (_url, init) => {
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
        service={{
          moduleName: 'weather/App',
          url: '/render',
        }}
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
    const fetcher = jest.fn(async (_url, init) => {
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
      hydrate: jest.fn((info) => {
        expect(info.snapshot).toEqual({ prefetched: true });
        root = hydrateRoot(info.dom, <Counter label={info.label as string} />);
      }),
      render: jest.fn((info) => {
        root.render(<Counter label={info.label as string} />);
      }),
      destroy: jest.fn(() => {
        root.unmount();
      }),
    };
    const release = jest.fn();
    jest.mocked(loadServiceClient).mockResolvedValue({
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
            service={{
              moduleName: 'weather/App',
              url: '/render',
            }}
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
    global.fetch = jest.fn(async (_url, init) => {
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
      hydrate: jest.fn((info) => {
        root = hydrateRoot(
          info.dom,
          <Counter label={`call-${(info.snapshot as any).callIndex}`} />,
        );
      }),
      render: jest.fn(),
      destroy: jest.fn(() => root.unmount()),
    };
    jest.mocked(loadServiceClient).mockResolvedValue({
      factory: () => provider,
      release: jest.fn(),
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
          service={{ moduleName: 'weather/App', url: '/render' }}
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

    const fetcher = jest.fn(async () => {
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
      hydrate: jest.fn((info) => {
        expect(info.snapshot).toEqual({ fromHead: true });
        expect(info.rootOptions?.identifierPrefix).toBe(identifierPrefix);
        root = hydrateRoot(info.dom, <Counter label="head-early" />, {
          identifierPrefix,
        });
      }),
      render: jest.fn(),
      destroy: jest.fn(() => root.unmount()),
    };
    jest.mocked(loadServiceClient).mockResolvedValue({
      factory: () => provider,
      release: jest.fn(),
    });

    try {
      const view = render(
        <RemoteAppWrapper
          moduleName="weather/App"
          instance={instance}
          ssrInstanceId="head-adopted"
          service={{ moduleName: 'weather/App', url: '/render' }}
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
