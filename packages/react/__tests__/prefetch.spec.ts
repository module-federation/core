import { prefetch } from '../src/prefetch';
import { helpers } from '@module-federation/enhanced/runtime';
import {
  registerBridgeServiceIngress,
  registerBridgeServices,
  resolveBrowserService,
} from '../src/service/config';
import type { Mock } from '@rstest/core';
import {
  clearPrefetchedBridgeServices,
  receiveBridgeService,
} from '../src/service/browser';
import { serviceApp } from '../src/service/service-app';
import bridgeServicePlugin from '../src/service/runtime-plugin';

rs.mock('@module-federation/enhanced/runtime', () => ({
  helpers: {
    utils: {
      matchRemoteWithNameAndExpose: rs.fn(),
      getRemoteInfo: rs.fn(),
      preloadAssets: rs.fn(),
    },
  },
}));

describe('prefetch', () => {
  let mockInstance: any;

  beforeEach(() => {
    rs.clearAllMocks();
    mockInstance = {
      name: 'host',
      options: {
        version: '1.0.0',
        remotes: [
          {
            name: 'remote1',
            alias: 'remote1_alias',
            entry: 'http://localhost:3001/remoteEntry.js',
          },
        ],
      },
      snapshotHandler: {
        loadRemoteSnapshotInfo: rs.fn(),
      },
      remoteHandler: {
        hooks: {
          lifecycle: {
            generatePreloadAssets: {
              emit: rs.fn(),
            },
          },
        },
      },
    };
  });

  it('returns undefined cleanly when id, instance, or matching remote is missing', async () => {
    // @ts-expect-error testing missing id
    expect(await prefetch({ instance: mockInstance })).toBeUndefined();
    // @ts-expect-error testing missing instance
    expect(await prefetch({ id: 'remote1/component1' })).toBeUndefined();
    (helpers.utils.matchRemoteWithNameAndExpose as Mock).mockReturnValue(
      undefined,
    );
    expect(
      await prefetch({ id: 'nonexistent/component', instance: mockInstance }),
    ).toBeUndefined();
  });

  it('prefetches via module.getEntry() without init(shareScope) before any component renders', async () => {
    const fetchDataSpy = rs.fn(async () => ({ ok: true }));
    const initSpy = rs.fn();
    const getEntrySpy = rs.fn(async () => ({
      init: initSpy,
      get: rs.fn(async () => () => ({ fetchData: fetchDataSpy })),
    }));
    const mockRemoteInfo = {
      remote: { name: 'remote1', alias: 'remote1_alias' },
      expose: './App',
    };
    (helpers.utils.matchRemoteWithNameAndExpose as Mock).mockReturnValue(
      mockRemoteInfo,
    );
    (
      mockInstance.snapshotHandler.loadRemoteSnapshotInfo as Mock
    ).mockResolvedValue({
      remoteSnapshot: {
        modules: [
          { moduleName: 'App', modulePath: './App', render: 'bridge' },
          { moduleName: 'App.data.client', modulePath: './App.data.client' },
        ],
      },
      globalSnapshot: {},
    });
    (helpers.utils.getRemoteInfo as Mock).mockReturnValue({});
    mockInstance.remoteHandler.getRemoteModuleAndOptions = rs.fn(async () => ({
      module: { getEntry: getEntrySpy },
    }));

    const res = await prefetch({
      id: 'remote1/App',
      instance: mockInstance,
      dataFetchParams: { page: 1 },
      url: 'https://host.test/app?page=1',
      basename: '/app',
    });

    expect(getEntrySpy).toHaveBeenCalledWith('./App.data.client');
    expect(initSpy).not.toHaveBeenCalled();
    expect(fetchDataSpy).toHaveBeenCalledWith(
      { page: 1 },
      {
        isPrefetch: true,
        url: 'https://host.test/app?page=1',
        basename: '/app',
      },
    );
    expect(res).toEqual({ ok: true });
  });

  describe('pure-memory Service App streaming prefetch via serviceApp() & instance plugin slot', () => {
    const encoder = new TextEncoder();
    const makeNdjsonResponse = (identifierPrefix: string) => {
      const frames = [
        {
          type: 'meta',
          protocol: 'module-federation/bridge-ssr/producer/v1',
          mode: 'ssr',
          hydration: 'progressive',
          buildVersion: '1.0.0',
          identifierPrefix,
          stylesheets: [],
        },
        { type: 'html', seq: 1, html: '<p>streamed-service</p>' },
        { type: 'ready', seq: 2, snapshot: {} },
        { type: 'done', seq: 3 },
      ];
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          for (const frame of frames) {
            controller.enqueue(encoder.encode(`${JSON.stringify(frame)}\n`));
          }
          controller.close();
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'content-type': 'application/x-ndjson' },
      });
    };

    const serviceSnapshot = {
      remoteEntry: 'remoteEntry.js',
      publicPath: 'https://cdn.example/orders/',
      serviceBaseUrl: 'https://orders.example/_modern/mf/service/',
      modules: [
        {
          moduleName: 'App',
          modulePath: './App',
          render: 'bridge',
          servicePath: 'App',
          assets: {
            js: { sync: ['static/js/app.js'], async: [] },
            css: { sync: ['static/css/app.css'], async: [] },
          },
        },
      ],
    };

    beforeEach(() => {
      clearPrefetchedBridgeServices();
      mockInstance.options.remotes = [
        {
          name: 'orders',
          alias: 'orders_alias',
          entry: 'https://cdn.example/orders/mf-manifest.json',
        },
      ];
      (helpers.utils.matchRemoteWithNameAndExpose as Mock).mockReturnValue({
        remote: mockInstance.options.remotes[0],
        expose: './App',
      });
      (
        mockInstance.snapshotHandler.loadRemoteSnapshotInfo as Mock
      ).mockResolvedValue({
        remoteSnapshot: serviceSnapshot,
        globalSnapshot: {},
      });
      (helpers.utils.getRemoteInfo as Mock).mockReturnValue({});
    });

    afterEach(() => {
      clearPrefetchedBridgeServices();
    });

    it('starts a Service App stream prefetch via serviceApp() plugin and claims it consume-once with 1 fetch', async () => {
      const fetchSpy = rs.fn(async (_url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body || '{}'));
        return makeNdjsonResponse(body.request.identifierPrefix);
      });
      const svcPlugin = serviceApp({
        ingressPath: '/_modern/mf/service',
        services: {
          orders: { fetch: fetchSpy as unknown as typeof fetch },
        },
      });

      const targetUrl = `${window.location.origin}/orders/42?tab=items`;
      const handle = await prefetch({
        id: 'orders/App',
        instance: mockInstance,
        url: targetUrl,
        basename: '/orders',
        props: { tenant: 'acme' },
        preloadComponentResource: true,
        plugins: [svcPlugin],
      });

      expect(handle).toBeDefined();
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(
        mockInstance.remoteHandler.hooks.lifecycle.generatePreloadAssets.emit,
      ).not.toHaveBeenCalled();

      // Preload links emitted in parallel for remoteEntry + sync JS/CSS
      const preloads = Array.from(document.querySelectorAll('link[href]')).map(
        (el) => el.getAttribute('href'),
      );
      expect(preloads).toContain('https://cdn.example/orders/remoteEntry.js');
      expect(preloads).toContain('https://cdn.example/orders/static/js/app.js');
      expect(preloads).toContain(
        'https://cdn.example/orders/static/css/app.css',
      );

      // Claiming through the same plugin's closure store reuses the single POST
      const resolved = resolveBrowserService(mockInstance, 'orders/App', {
        override: {
          ingressPath: '/_modern/mf/service',
          services: {
            orders: { fetch: fetchSpy as unknown as typeof fetch },
          },
        },
      })!;
      const el = document.createElement('div');
      document.body.appendChild(el);
      const ac = new AbortController();
      try {
        const received = svcPlugin.bridgeMount!.receive({
          element: el,
          instanceId: 'mount-1',
          instance: mockInstance,
          request: {
            moduleName: resolved.moduleName,
            url: targetUrl,
            basename: '/orders',
            props: { tenant: 'acme' },
            signal: ac.signal,
          },
          payload: resolved,
        });
        await received.done;
        expect(fetchSpy).toHaveBeenCalledTimes(1);
        expect(el.innerHTML).toContain('streamed-service');
        received.release();
      } finally {
        el.remove();
        svcPlugin.clearPrefetchCache?.();
      }
    });

    it('delegates to FederationHost instance slot installed by @module-federation/react/service/plugin without globalThis registry', async () => {
      const fetchSpy = rs.fn(async (_url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body || '{}'));
        return makeNdjsonResponse(body.request.identifierPrefix);
      });
      const runtimePlugin = bridgeServicePlugin({
        ingressPath: '/_modern/mf/service',
        services: {
          orders: { fetch: fetchSpy as unknown as typeof fetch },
        },
      });
      runtimePlugin.init?.({ origin: mockInstance } as any);

      // Verify zero globalThis capability registry
      expect(
        (globalThis as Record<PropertyKey, unknown>)[
          Symbol.for('module-federation/bridge-service-prefetch')
        ],
      ).toBeUndefined();

      const targetUrl = `${window.location.origin}/orders/99`;
      const handle = await prefetch({
        id: 'orders/App',
        instance: mockInstance,
        url: targetUrl,
        basename: '/orders',
      });
      expect(handle).toBeDefined();
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    it('skips Service stream prefetch when noSSR/ssr:false or ?csr=1 is set', async () => {
      const fetchSpy = rs.fn(async (_url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body || '{}'));
        return makeNdjsonResponse(body.request.identifierPrefix);
      });
      const svcPlugin = serviceApp({
        ingressPath: '/_modern/mf/service',
        services: {
          orders: { fetch: fetchSpy as unknown as typeof fetch },
        },
      });

      await prefetch({
        id: 'orders/App',
        instance: mockInstance,
        noSSR: true,
        plugins: [svcPlugin],
      });
      await prefetch({
        id: 'orders/App',
        instance: mockInstance,
        ssr: false,
        plugins: [svcPlugin],
      });
      await prefetch({
        id: 'orders/App',
        instance: mockInstance,
        url: `${window.location.origin}/orders?csr=1`,
        plugins: [svcPlugin],
      });
      expect(fetchSpy).not.toHaveBeenCalled();

      // Without ingress/direct, returns undefined cleanly
      const unboundPlugin = serviceApp();
      registerBridgeServices(mockInstance, {});
      const res = await prefetch({
        id: 'orders/App',
        instance: mockInstance,
        plugins: [unboundPlugin],
      });
      expect(res).toBeUndefined();
    });

    it('adopts an early <head> window.__MF_BRIDGE_PREFETCH__ record and deletes the global handoff queue once drained', async () => {
      const fetchSpy = rs.fn(async () =>
        makeNdjsonResponse('mf-client-early-'),
      );
      registerBridgeServiceIngress(mockInstance, '/_modern/mf/service');
      const ac = new AbortController();
      const targetUrl = `${window.location.origin}/orders/42`;
      const endpoint = `${window.location.origin}/_modern/mf/service/orders_alias%2FApp`;
      (window as any).__MF_BRIDGE_PREFETCH__ = [
        {
          url: endpoint,
          moduleName: 'orders_alias/App',
          direct: false,
          renderId: 'mf-early-1',
          identifierPrefix: 'mf-client-early-',
          request: {
            url: targetUrl,
            basename: '/orders',
            props: {},
          },
          controller: ac,
          response: fetchSpy(),
        },
      ];

      const svcPlugin = serviceApp();
      const handle = await prefetch({
        id: 'orders/App',
        instance: mockInstance,
        url: targetUrl,
        basename: '/orders',
        plugins: [svcPlugin],
      });
      expect(handle).toBeDefined();
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      // Handoff queue deleted immediately once drained
      expect((window as any).__MF_BRIDGE_PREFETCH__).toBeUndefined();

      const resolved = resolveBrowserService(mockInstance, 'orders/App')!;
      const el = document.createElement('div');
      document.body.appendChild(el);
      try {
        const received = svcPlugin.bridgeMount!.receive({
          element: el,
          instanceId: 'mount-early',
          instance: mockInstance,
          request: {
            moduleName: resolved.moduleName,
            url: targetUrl,
            basename: '/orders',
            props: {},
            signal: new AbortController().signal,
          },
          payload: resolved,
        });
        await received.done;
        expect(fetchSpy).toHaveBeenCalledTimes(1);
        expect(el.innerHTML).toContain('streamed-service');
        received.release();
      } finally {
        el.remove();
        svcPlugin.clearPrefetchCache?.();
      }
    });
  });
});
