import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { hydrateRoot, type Root } from 'react-dom/client';
import {
  createBridgeComponent,
  createReactRemote,
  createReactRemoteFactory,
} from '../src';
import { serviceApp } from '../src/service';
import bridgeServicePlugin from '../src/service/runtime-plugin';
import { BRIDGE_PRODUCER_PROTOCOL } from '../src/service/protocol';
import { loadServiceClient } from '../src/service/client';
import type { BridgeProviderInstance } from '../src/types';
import type { BridgeServiceClient } from '../src/service/protocol';
import { REACT_REMOTE_PLUGINS_SYMBOL } from '../src/remote/plugin-types';
import { remoteRuntime } from './helpers';

rs.mock('../src/service/client', () => ({ loadServiceClient: rs.fn() }));

const serviceClient: BridgeServiceClient = {
  name: 'weather',
  expose: './App',
  snapshot: {
    modules: [],
    buildVersion: 'build-1',
    remoteEntry: 'entry.js',
    version: 'https://service.test/mf-manifest.json',
  },
};

function makeServiceResponse(label: string, identifierPrefix: string) {
  const encoder = new TextEncoder();
  return {
    status: 200,
    headers: { get: () => 'application/x-ndjson' },
    body: new ReadableStream<Uint8Array>({
      start(controller) {
        const send = (frame: unknown) =>
          controller.enqueue(encoder.encode(`${JSON.stringify(frame)}\n`));
        send({
          type: 'meta',
          protocol: BRIDGE_PRODUCER_PROTOCOL,
          buildVersion: 'build-1',
          client: serviceClient,
          identifierPrefix,
          hydration: 'progressive',
        });
        send({
          type: 'html',
          html: renderToString(<button>{label}</button>),
        });
        send({ type: 'ready', snapshot: {} });
        send({ type: 'done' });
        controller.close();
      },
    }),
  } as unknown as Response;
}

describe('pure-memory serviceApp() & unified Component+Bridge kernel', () => {
  beforeEach(() => {
    rs.mocked(loadServiceClient).mockReset();
    delete window.__MF_BRIDGE_SSR__;
  });

  it('auto-detects createBridgeComponent vs plain React component polymorphically', async () => {
    const HostContext = React.createContext('host-ctx');
    const PlainCard = ({ title }: { title: string }) => {
      const ctx = React.useContext(HostContext);
      return (
        <article data-testid="plain-card">
          {title}:{ctx}
        </article>
      );
    };
    const BridgeApp = createBridgeComponent({
      rootComponent: ({ title }: { title: string }) => (
        <section data-testid="bridge-app">{title}</section>
      ),
    });

    // Neither manifest metadata has explicit `render`, proving runtime polymorphism:
    const plainRt = remoteRuntime({ default: PlainCard });
    const bridgeRt = remoteRuntime({ default: BridgeApp });

    const RemotePlain = createReactRemote(() => plainRt.remote(), {
      instance: plainRt.instance,
    });
    const RemoteBridge = createReactRemote(() => bridgeRt.remote(), {
      instance: bridgeRt.instance,
    });

    const plainView = render(
      <HostContext.Provider value="shared-value">
        <RemotePlain title="card" />
      </HostContext.Provider>,
    );
    await screen.findByText('card:shared-value');
    expect(plainView.container.querySelector('[data-mf-bridge]')).toBeNull();
    expect(plainView.container.firstElementChild?.tagName).toBe('ARTICLE');
    plainView.unmount();

    const bridgeView = render(<RemoteBridge title="microapp" />);
    await screen.findByText('microapp');
    expect(
      bridgeView.container.querySelector('[data-mf-bridge]'),
    ).not.toBeNull();
    await act(async () => bridgeView.unmount());
  });

  it('supports closure-level createReactRemote(loader, { plugins: [serviceApp()] }) + App.prefetch() with 1 fetch', async () => {
    let root: Root;
    const provider: BridgeProviderInstance = {
      hydrate: rs.fn((info) => {
        root = hydrateRoot(info.dom, <button>{String(info.label)}</button>);
      }),
      render: rs.fn((info) => {
        root.render(<button>{String(info.label)}</button>);
      }),
      destroy: rs.fn(() => root.unmount()),
    };
    rs.mocked(loadServiceClient).mockResolvedValue({
      factory: () => provider,
      release: rs.fn(),
    });

    const fetchSpy = rs.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body || '{}'));
      return makeServiceResponse(
        body.request.props.label,
        body.request.identifierPrefix,
      );
    });

    const rt = remoteRuntime({ default: () => provider }, 'bridge', true);
    const svc = serviceApp({
      ingressPath: '/_modern/mf/service',
      fetch: fetchSpy as unknown as typeof fetch,
    });

    const WeatherApp = createReactRemote(() => rt.remote(), {
      instance: rt.instance,
      basename: '/weather',
      plugins: [svc],
    });

    // 1. Prefetch via App.prefetch() populates closure store
    const handle = await WeatherApp.prefetch({
      props: { label: 'sunny' },
    });
    expect(handle).toBeDefined();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(
      (globalThis as Record<PropertyKey, unknown>)[
        Symbol.for('module-federation/bridge-service-prefetch')
      ],
    ).toBeUndefined();

    // 2. Mounting <WeatherApp /> claims the buffered stream consume-once (still 1 fetch!)
    const view = render(<WeatherApp label="sunny" />);
    await waitFor(() => expect(provider.hydrate).toHaveBeenCalledTimes(1));
    expect(view.container.querySelector('button')?.textContent).toBe('sunny');
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    await act(async () => view.unmount());
    svc.clearPrefetchCache?.();
  });

  it('isolates factory closure caches across independent createReactRemoteFactory({ plugins: [serviceApp()] }) instances', async () => {
    const fetchA = rs.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body || '{}'));
      return makeServiceResponse('from-A', body.request.identifierPrefix);
    });
    const fetchB = rs.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body || '{}'));
      return makeServiceResponse('from-B', body.request.identifierPrefix);
    });

    let rootA: Root;
    const providerA: BridgeProviderInstance = {
      hydrate: rs.fn((info) => {
        rootA = hydrateRoot(info.dom, <button>from-A</button>);
      }),
      render: rs.fn(),
      destroy: rs.fn(() => rootA.unmount()),
    };
    let rootB: Root;
    const providerB: BridgeProviderInstance = {
      hydrate: rs.fn((info) => {
        rootB = hydrateRoot(info.dom, <button>from-B</button>);
      }),
      render: rs.fn(),
      destroy: rs.fn(() => rootB.unmount()),
    };

    const rtA = remoteRuntime({ default: () => providerA }, 'bridge', true);
    const rtB = remoteRuntime({ default: () => providerB }, 'bridge', true);
    rtA.instance.snapshotHandler = {
      loadRemoteSnapshotInfo: rs.fn(async () => ({
        remoteSnapshot: {
          modules: [
            { modulePath: './Card', render: 'bridge', servicePath: 'render' },
          ],
        },
        globalSnapshot: {},
      })),
    } as any;
    rtB.instance.snapshotHandler = {
      loadRemoteSnapshotInfo: rs.fn(async () => ({
        remoteSnapshot: {
          modules: [
            { modulePath: './Card', render: 'bridge', servicePath: 'render' },
          ],
        },
        globalSnapshot: {},
      })),
    } as any;

    const svcA = serviceApp({
      ingressPath: '/_modern/mf/service',
      fetch: fetchA as unknown as typeof fetch,
    });
    const svcB = serviceApp({
      ingressPath: '/_modern/mf/service',
      fetch: fetchB as unknown as typeof fetch,
    });

    const factoryA = createReactRemoteFactory({
      getInstance: () => rtA.instance,
      plugins: [svcA],
    });
    const factoryB = createReactRemoteFactory({
      getInstance: () => rtB.instance,
      plugins: [svcB],
    });

    // Prefetch only in factory A
    await factoryA.prefetch({ id: 'shop/Card', basename: '/shop' });
    expect(fetchA).toHaveBeenCalledTimes(1);
    expect(fetchB).toHaveBeenCalledTimes(0);

    // Mount in factory B must NOT steal factory A's closure cache
    rs.mocked(loadServiceClient).mockResolvedValueOnce({
      factory: () => providerB,
      release: rs.fn(),
    });
    const AppB = factoryB.createReactRemote(() => rtB.remote(), {
      basename: '/shop',
    });
    const viewB = render(<AppB />);
    await waitFor(() => expect(providerB.hydrate).toHaveBeenCalledTimes(1));
    expect(fetchB).toHaveBeenCalledTimes(1);
    await act(async () => viewB.unmount());

    // Mount in factory A consumes factory A's buffered prefetch (0 extra fetches)
    rs.mocked(loadServiceClient).mockResolvedValueOnce({
      factory: () => providerA,
      release: rs.fn(),
    });
    const AppA = factoryA.createReactRemote(() => rtA.remote(), {
      basename: '/shop',
    });
    const viewA = render(<AppA />);
    await waitFor(() => expect(providerA.hydrate).toHaveBeenCalledTimes(1));
    expect(fetchA).toHaveBeenCalledTimes(1);
    await act(async () => viewA.unmount());

    svcA.clearPrefetchCache?.();
    svcB.clearPrefetchCache?.();
  });

  it('attaches Service adapter on FederationHost non-enumerable Symbol slot via bridgeServicePlugin.init({ origin })', () => {
    const rt = remoteRuntime({ default: () => null }, 'bridge', true);
    const plugin = bridgeServicePlugin({
      ingressPath: '/_modern/mf/service',
    });
    plugin.init?.({ origin: rt.instance } as any);

    // Non-enumerable slot on the host instance (GC'd with instance)
    expect(Object.keys(rt.instance)).not.toContain(
      String(REACT_REMOTE_PLUGINS_SYMBOL),
    );
    const attached = (rt.instance as any)[REACT_REMOTE_PLUGINS_SYMBOL];
    expect(Array.isArray(attached)).toBe(true);
    expect(attached).toHaveLength(1);
    expect(attached[0].name).toBe('service-app');
    expect(typeof attached[0].resolveMount).toBe('function');
    expect(typeof attached[0].prefetch).toBe('function');
  });
});
