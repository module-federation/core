import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { hydrateRoot, type Root } from 'react-dom/client';
import {
  createBridgeComponent,
  createReactRemote,
  createReactRemoteFactory,
} from '../src';
import { prefetch } from '../src/prefetch';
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

  it('shares in-flight FederationHost slot prefetch between ./service/plugin and explicit serviceApp(localOpts), consumes once, and isolates distinct hosts', async () => {
    let releaseFirstFetch!: () => void;
    const firstFetchGate = new Promise<void>((resolve) => {
      releaseFirstFetch = resolve;
    });
    let fetchCount = 0;
    const fetchSpy = rs.fn(async (_url: string, init?: RequestInit) => {
      fetchCount += 1;
      const seq = fetchCount;
      const body = JSON.parse(String(init?.body || '{}'));
      if (seq === 1) {
        await firstFetchGate;
      }
      return makeServiceResponse(
        `req-${seq}:${String(body.request.props.label ?? '')}`,
        body.request.identifierPrefix,
      );
    });

    let rootA1: Root | undefined;
    const providerA1: BridgeProviderInstance = {
      hydrate: rs.fn((info) => {
        rootA1 = hydrateRoot(
          info.dom,
          <button>req-1:{String(info.label)}</button>,
        );
      }),
      render: rs.fn(),
      destroy: rs.fn(() => rootA1?.unmount()),
    };
    let rootA2: Root | undefined;
    const providerA2: BridgeProviderInstance = {
      hydrate: rs.fn((info) => {
        rootA2 = hydrateRoot(
          info.dom,
          <button>req-3:{String(info.label)}</button>,
        );
      }),
      render: rs.fn(),
      destroy: rs.fn(() => rootA2?.unmount()),
    };
    let rootB: Root | undefined;
    const providerB: BridgeProviderInstance = {
      hydrate: rs.fn((info) => {
        rootB = hydrateRoot(
          info.dom,
          <button>req-2:{String(info.label)}</button>,
        );
      }),
      render: rs.fn(),
      destroy: rs.fn(() => rootB?.unmount()),
    };

    const rtA = remoteRuntime({ default: () => providerA1 }, 'bridge', true);
    const rtB = remoteRuntime({ default: () => providerB }, 'bridge', true);
    for (const rt of [rtA, rtB]) {
      rt.instance.snapshotHandler = {
        loadRemoteSnapshotInfo: rs.fn(async () => ({
          remoteSnapshot: {
            modules: [
              { modulePath: './Card', render: 'bridge', servicePath: 'render' },
            ],
          },
          globalSnapshot: {},
        })),
      } as any;
    }

    // Attach the SAME bridgeServicePlugin() instance to TWO different FederationHosts
    const sharedRuntimePlugin = bridgeServicePlugin({
      ingressPath: '/_modern/mf/service',
      fetch: fetchSpy as unknown as typeof fetch,
    });
    sharedRuntimePlugin.init?.({ origin: rtA.instance } as any);
    sharedRuntimePlugin.init?.({ origin: rtB.instance } as any);

    // 1. Start an IN-FLIGHT prefetch on rtA via ./service/plugin + prefetch({ id, instance })
    const prefetchHandle = await prefetch({
      id: 'shop/Card',
      instance: rtA.instance,
      basename: '/shop',
      props: { label: 'rain' },
    });
    expect(prefetchHandle).toBeDefined();
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // 2. Mount component on rtA with EXPLICIT plugins: [serviceApp(localOpts)]
    //    (timeoutMs override only; must claim the same in-flight request from rtA's slot!)
    rs.mocked(loadServiceClient).mockResolvedValueOnce({
      factory: () => providerA1,
      release: rs.fn(),
    });
    const localPluginA = serviceApp({ timeoutMs: 8000 });
    const AppA = createReactRemote<{ label: string }>(() => rtA.remote(), {
      instance: rtA.instance,
      basename: '/shop',
      plugins: [localPluginA],
    });
    const viewA1 = render(<AppA label="rain" />);
    // Still 1 upstream fetch while the in-flight request is claimed
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));

    // Release the in-flight fetch and confirm rtA hydrates from that single request
    releaseFirstFetch();
    await waitFor(() => expect(providerA1.hydrate).toHaveBeenCalledTimes(1));
    expect(viewA1.container.querySelector('button')?.textContent).toBe(
      'req-1:rain',
    );
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // 3. Mounting on a DIFFERENT FederationHost (rtB) must NOT share rtA's slot
    rs.mocked(loadServiceClient).mockResolvedValueOnce({
      factory: () => providerB,
      release: rs.fn(),
    });
    const AppB = createReactRemote<{ label: string }>(() => rtB.remote(), {
      instance: rtB.instance,
      basename: '/shop',
      plugins: [serviceApp({ timeoutMs: 8000 })],
    });
    const viewB = render(<AppB label="rain" />);
    await waitFor(() => expect(providerB.hydrate).toHaveBeenCalledTimes(1));
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(viewB.container.querySelector('button')?.textContent).toBe(
      'req-2:rain',
    );

    // 4. Consume-once: a second mount on rtA triggers a fresh upstream fetch
    await act(async () => viewA1.unmount());
    rs.mocked(loadServiceClient).mockResolvedValueOnce({
      factory: () => providerA2,
      release: rs.fn(),
    });
    const viewA2 = render(<AppA label="rain" />);
    await waitFor(() => expect(providerA2.hydrate).toHaveBeenCalledTimes(1));
    expect(fetchSpy).toHaveBeenCalledTimes(3);

    await act(async () => {
      viewA2.unmount();
      viewB.unmount();
    });
    localPluginA.clearPrefetchCache?.();
  });

  it('still calls provider.destroy() and releases client scope when beforeBridgeDestroy throws synchronously', async () => {
    const warnSpy = rs.spyOn(console, 'warn').mockImplementation(() => {});
    const destroySpy = rs.fn();
    const provider: BridgeProviderInstance = {
      render: rs.fn((info) => {
        info.dom.textContent = 'mounted-bridge';
      }),
      destroy: destroySpy,
    };
    const rt = remoteRuntime({ default: () => provider }, 'bridge');
    const throwingBeforeDestroy = rs.fn(() => {
      throw new Error('beforeBridgeDestroy boom');
    });
    const afterDestroy = rs.fn();
    (rt.instance as any).bridgeHook = {
      lifecycle: {
        beforeBridgeRender: { emit: rs.fn() },
        afterBridgeRender: { emit: rs.fn() },
        beforeBridgeDestroy: { emit: throwingBeforeDestroy },
        afterBridgeDestroy: { emit: afterDestroy },
      },
    };

    const RemoteApp = createReactRemote(() => rt.remote(), {
      instance: rt.instance,
    });
    const view = render(<RemoteApp />);
    await screen.findByText('mounted-bridge');

    await act(async () => view.unmount());
    await waitFor(() => expect(destroySpy).toHaveBeenCalledTimes(1));
    expect(throwingBeforeDestroy).toHaveBeenCalledTimes(1);
    expect(afterDestroy).toHaveBeenCalledTimes(1);
    warnSpy.mockRestore();
  });

  it('still calls provider.destroy() and releases real clientScope when plugin.resolveRenderMeta throws during unmount', async () => {
    const warnSpy = rs.spyOn(console, 'warn').mockImplementation(() => {});
    const releaseClientScopeSpy = rs.fn();
    let root: Root | undefined;
    const destroySpy = rs.fn(() => root?.unmount());
    const provider: BridgeProviderInstance = {
      hydrate: rs.fn((info) => {
        root = hydrateRoot(info.dom, <button>unmount-safe</button>);
      }),
      render: rs.fn((info) => {
        root?.render(<button>unmount-safe</button>);
      }),
      destroy: destroySpy,
    };
    rs.mocked(loadServiceClient).mockResolvedValueOnce({
      factory: () => provider,
      release: releaseClientScopeSpy,
    });

    const fetchSpy = rs.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body || '{}'));
      return makeServiceResponse('unmount-safe', body.request.identifierPrefix);
    });

    const rt = remoteRuntime({ default: () => provider }, 'bridge', true);
    const baseSvc = serviceApp({
      ingressPath: '/_modern/mf/service',
      fetch: fetchSpy as unknown as typeof fetch,
    });
    let shouldThrowMeta = false;
    const throwingMetaPlugin = {
      ...baseSvc,
      resolveRenderMeta: (
        ctx: Parameters<NonNullable<typeof baseSvc.resolveRenderMeta>>[0],
      ) => {
        if (shouldThrowMeta) {
          throw new Error('resolveRenderMeta aborted on unmount');
        }
        return baseSvc.resolveRenderMeta?.(ctx);
      },
    };

    const WeatherApp = createReactRemote(() => rt.remote(), {
      instance: rt.instance,
      basename: '/weather',
      plugins: [throwingMetaPlugin],
    });

    const view = render(<WeatherApp />);
    await waitFor(() => expect(provider.hydrate).toHaveBeenCalledTimes(1));
    expect(view.container.querySelector('button')?.textContent).toBe(
      'unmount-safe',
    );

    // Trigger resolveRenderMeta throw during unmount
    shouldThrowMeta = true;
    await act(async () => view.unmount());
    await waitFor(() => {
      expect(destroySpy).toHaveBeenCalledTimes(1);
      expect(releaseClientScopeSpy).toHaveBeenCalledTimes(1);
    });
    baseSvc.clearPrefetchCache?.();
    warnSpy.mockRestore();
  });

  it('still calls provider.destroy() and releases client scope when plugin stream release() throws during unmount', async () => {
    const warnSpy = rs.spyOn(console, 'warn').mockImplementation(() => {});
    const releaseClientScopeSpy = rs.fn();
    let root: Root | undefined;
    const destroySpy = rs.fn(() => root?.unmount());
    const provider: BridgeProviderInstance = {
      hydrate: rs.fn((info) => {
        root = hydrateRoot(info.dom, <button>stream-release-safe</button>);
      }),
      render: rs.fn((info) => {
        root?.render(<button>stream-release-safe</button>);
      }),
      destroy: destroySpy,
    };
    rs.mocked(loadServiceClient).mockResolvedValueOnce({
      factory: () => provider,
      release: releaseClientScopeSpy,
    });

    const fetchSpy = rs.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body || '{}'));
      return makeServiceResponse(
        'stream-release-safe',
        body.request.identifierPrefix,
      );
    });

    const rt = remoteRuntime({ default: () => provider }, 'bridge', true);
    const baseSvc = serviceApp({
      ingressPath: '/_modern/mf/service',
      fetch: fetchSpy as unknown as typeof fetch,
    });
    const streamReleaseSpy = rs.fn();
    const throwingStreamPlugin = {
      ...baseSvc,
      bridgeMount: baseSvc.bridgeMount
        ? {
            ...baseSvc.bridgeMount,
            receive: (
              ctx: Parameters<
                NonNullable<typeof baseSvc.bridgeMount>['receive']
              >[0],
            ) => {
              const stream = baseSvc.bridgeMount!.receive(ctx);
              const originalRelease = stream.release;
              return {
                ...stream,
                release: () => {
                  streamReleaseSpy();
                  originalRelease();
                  throw new Error('stream release boom on unmount');
                },
              };
            },
          }
        : undefined,
    };

    const WeatherApp = createReactRemote(() => rt.remote(), {
      instance: rt.instance,
      basename: '/weather',
      plugins: [throwingStreamPlugin],
    });

    const view = render(<WeatherApp />);
    await waitFor(() => expect(provider.hydrate).toHaveBeenCalledTimes(1));
    expect(view.container.querySelector('button')?.textContent).toBe(
      'stream-release-safe',
    );

    await act(async () => view.unmount());
    await waitFor(() => {
      expect(streamReleaseSpy).toHaveBeenCalledTimes(1);
      expect(destroySpy).toHaveBeenCalledTimes(1);
      expect(releaseClientScopeSpy).toHaveBeenCalledTimes(1);
    });
    baseSvc.clearPrefetchCache?.();
    warnSpy.mockRestore();
  });
});
