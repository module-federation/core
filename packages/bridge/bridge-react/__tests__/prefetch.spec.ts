import { prefetch } from '../src/lazy/data-fetch/prefetch';
import * as utils from '../src/lazy/utils';
import logger from '../src/lazy/logger';
import { helpers } from '@module-federation/enhanced/runtime';
import {
  registerBridgeServiceIngress,
  registerBridgeServices,
  resolveBrowserService,
} from '../src/service/config';
import {
  clearPrefetchedBridgeServices,
  receiveBridgeService,
} from '../src/service/browser';

// Mock dependencies
jest.mock('../src/lazy/logger');
jest.mock('../src/lazy/utils');
jest.mock('@module-federation/enhanced/runtime', () => ({
  helpers: {
    utils: {
      matchRemoteWithNameAndExpose: jest.fn(),
      getRemoteInfo: jest.fn(),
    },
  },
}));

describe('prefetch', () => {
  let mockInstance: any;

  beforeEach(() => {
    jest.clearAllMocks();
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
        loadRemoteSnapshotInfo: jest.fn(),
      },
      remoteHandler: {
        hooks: {
          lifecycle: {
            generatePreloadAssets: {
              emit: jest.fn(),
            },
          },
        },
      },
    };
  });

  it('should log an error if id is not provided', async () => {
    // @ts-ignore
    await prefetch({ instance: mockInstance });
    expect(logger.error).toHaveBeenCalledWith('id is required for prefetch!');
  });

  it('should log an error if instance is not provided', async () => {
    // @ts-ignore
    await prefetch({ id: 'remote1/component1' });
    expect(logger.error).toHaveBeenCalledWith(
      'instance is required for prefetch!',
    );
  });

  it('should log an error if remote is not found', async () => {
    (helpers.utils.matchRemoteWithNameAndExpose as jest.Mock).mockReturnValue(
      undefined,
    );
    await prefetch({ id: 'nonexistent/component', instance: mockInstance });
    expect(logger.error).toHaveBeenCalledWith(
      `Can not found 'nonexistent/component' in instance.options.remotes!`,
    );
  });

  it('should successfully prefetch data and component resources', async () => {
    const mockRemoteInfo = {
      remote: { name: 'remote1', alias: 'remote1_alias' },
      expose: './component1',
    };
    (helpers.utils.matchRemoteWithNameAndExpose as jest.Mock).mockReturnValue(
      mockRemoteInfo,
    );
    (
      mockInstance.snapshotHandler.loadRemoteSnapshotInfo as jest.Mock
    ).mockResolvedValue({
      remoteSnapshot: {},
      globalSnapshot: {},
    });
    (helpers.utils.getRemoteInfo as jest.Mock).mockReturnValue({});

    const mockDataFetchFn = jest
      .fn()
      .mockResolvedValue({ data: 'prefetched data' });
    const mockGetDataFetchGetter = jest.fn().mockResolvedValue(mockDataFetchFn);
    const mockDataFetchMap = {
      'remote1_alias@remote1/component1': [
        [mockGetDataFetchGetter, 'GET', undefined],
      ],
    };
    (utils.getDataFetchMap as jest.Mock).mockReturnValue(mockDataFetchMap);
    (utils.getDataFetchInfo as jest.Mock).mockReturnValue({
      name: 'remote1',
      alias: 'remote1_alias',
      id: 'remote1/component1',
    });
    (utils.getDataFetchMapKey as jest.Mock).mockReturnValue(
      'remote1_alias@remote1/component1',
    );

    await prefetch({
      id: 'remote1/component1',
      instance: mockInstance,
      dataFetchParams: { some: 'param', isDowngrade: false } as any,
      preloadComponentResource: true,
    });

    expect(
      mockInstance.remoteHandler.hooks.lifecycle.generatePreloadAssets.emit,
    ).toHaveBeenCalled();

    expect(mockGetDataFetchGetter).toHaveBeenCalled();
    await new Promise(process.nextTick);
    expect(mockDataFetchFn).toHaveBeenCalledWith(
      {
        some: 'param',
        _id: 'remote1_alias@remote1/component1',
        isDowngrade: false,
      },
      expect.objectContaining({ isPrefetch: true }),
    );
  });

  it('should handle cases where data fetch info is not available', async () => {
    const mockRemoteInfo = {
      remote: { name: 'remote1', alias: 'remote1_alias' },
      expose: './component1',
    };
    (helpers.utils.matchRemoteWithNameAndExpose as jest.Mock).mockReturnValue(
      mockRemoteInfo,
    );
    (
      mockInstance.snapshotHandler.loadRemoteSnapshotInfo as jest.Mock
    ).mockResolvedValue({
      remoteSnapshot: {},
      globalSnapshot: {},
    });
    (utils.getDataFetchMap as jest.Mock).mockReturnValue(undefined);
    (utils.getDataFetchInfo as jest.Mock).mockReturnValue(undefined);
    (utils.getDataFetchMapKey as jest.Mock).mockReturnValue(undefined);

    await prefetch({
      id: 'remote1/component1',
      instance: mockInstance,
    });

    expect(utils.getDataFetchItem).not.toHaveBeenCalled();
  });

  it('prefetches via module.getEntry() without init(shareScope) before any component renders', async () => {
    const mockRemoteInfo = {
      remote: { name: 'cms', alias: 'cms' },
      expose: './App',
    };
    (helpers.utils.matchRemoteWithNameAndExpose as jest.Mock).mockReturnValue(
      mockRemoteInfo,
    );
    (
      mockInstance.snapshotHandler.loadRemoteSnapshotInfo as jest.Mock
    ).mockResolvedValue({
      remoteSnapshot: {
        modules: [
          { moduleName: 'App', modulePath: './App', render: 'bridge' },
          { moduleName: 'App.data.client', modulePath: './App.data.client' },
        ],
      },
      globalSnapshot: {},
    });
    (helpers.utils.getRemoteInfo as jest.Mock).mockReturnValue({});
    const fetchDataSpy = jest.fn().mockResolvedValue({ ok: true });
    const initSpy = jest.fn();
    const getEntrySpy = jest.fn().mockResolvedValue({
      init: initSpy,
      get: jest.fn().mockResolvedValue(() => ({ fetchData: fetchDataSpy })),
    });
    mockInstance.remoteHandler.getRemoteModuleAndOptions = jest
      .fn()
      .mockResolvedValue({
        module: { getEntry: getEntrySpy },
      });
    (utils.getDataFetchMap as jest.Mock).mockReturnValue({});
    (utils.getDataFetchInfo as jest.Mock).mockReturnValue(undefined);
    (utils.getDataFetchMapKey as jest.Mock).mockReturnValue(undefined);

    const res = await prefetch({
      id: 'cms/App',
      instance: mockInstance,
      dataFetchParams: { page: 1 } as any,
    });

    expect(getEntrySpy).toHaveBeenCalledWith('./App.data.client');
    expect(initSpy).not.toHaveBeenCalled();
    expect(fetchDataSpy).toHaveBeenCalledWith(
      { page: 1 },
      expect.objectContaining({ isPrefetch: true }),
    );
    expect(res).toEqual({ ok: true });
  });

  describe('unified Service App streaming prefetch', () => {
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
      (helpers.utils.matchRemoteWithNameAndExpose as jest.Mock).mockReturnValue(
        {
          remote: mockInstance.options.remotes[0],
          expose: './App',
        },
      );
      (
        mockInstance.snapshotHandler.loadRemoteSnapshotInfo as jest.Mock
      ).mockResolvedValue({
        remoteSnapshot: serviceSnapshot,
        globalSnapshot: {},
      });
      (helpers.utils.getRemoteInfo as jest.Mock).mockReturnValue({});
      (utils.getDataFetchMap as jest.Mock).mockReturnValue(undefined);
      (utils.getDataFetchInfo as jest.Mock).mockReturnValue(undefined);
      (utils.getDataFetchMapKey as jest.Mock).mockReturnValue(undefined);
    });

    afterEach(() => {
      clearPrefetchedBridgeServices();
    });

    it('starts a Service App stream prefetch that receiveBridgeService claims with 1 fetch', async () => {
      const fetchSpy = jest.fn(async (_url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body || '{}'));
        return makeNdjsonResponse(body.request.identifierPrefix);
      });
      registerBridgeServiceIngress(mockInstance, '/_modern/mf/service');
      registerBridgeServices(mockInstance, {
        orders: { fetch: fetchSpy as unknown as typeof fetch },
      });

      const targetUrl = `${window.location.origin}/orders/42?tab=items`;
      const handle = await prefetch({
        id: 'orders/App',
        instance: mockInstance,
        url: targetUrl,
        basename: '/orders',
        props: { tenant: 'acme' },
        preloadComponentResource: true,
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

      // Mounting `<ReactRemote />` resolves the same service request and claims the stream
      const resolved = resolveBrowserService(mockInstance, 'orders/App')!;
      const el = document.createElement('div');
      document.body.appendChild(el);
      const ac = new AbortController();
      try {
        const received = receiveBridgeService(
          el,
          'mount-1',
          {
            moduleName: resolved.moduleName,
            url: targetUrl,
            basename: '/orders',
            props: { tenant: 'acme' },
            signal: ac.signal,
          },
          resolved,
        );
        await received.done;
        expect(fetchSpy).toHaveBeenCalledTimes(1);
        expect(el.innerHTML).toContain('streamed-service');
        received.release();
      } finally {
        el.remove();
      }
    });

    it('coalesces with an existing early <head> __MF_BRIDGE_PREFETCH__ record without issuing a duplicate fetch', async () => {
      const fetchSpy = jest.fn(async () =>
        makeNdjsonResponse('mf-client-early-'),
      );
      registerBridgeServiceIngress(mockInstance, '/_modern/mf/service');
      registerBridgeServices(mockInstance, {
        orders: {},
      });

      const targetUrl = `${window.location.origin}/orders/42`;
      const earlyController = new AbortController();
      (window as unknown as Record<string, unknown>).__MF_BRIDGE_PREFETCH__ = [
        {
          url: `${window.location.origin}/_modern/mf/service/orders_alias%2FApp`,
          moduleName: 'orders_alias/App',
          direct: false,
          renderId: 'mf-early-1',
          identifierPrefix: 'mf-client-early-',
          createdAt: Date.now(),
          ttlMs: 15_000,
          request: {
            url: targetUrl,
            basename: '/orders',
            props: { tenant: 'acme' },
          },
          controller: earlyController,
          response: Promise.resolve(makeNdjsonResponse('mf-client-early-')),
        },
      ];

      const origFetch = globalThis.fetch;
      globalThis.fetch = fetchSpy as unknown as typeof fetch;
      try {
        await prefetch({
          id: 'orders/App',
          instance: mockInstance,
          url: targetUrl,
          basename: '/orders',
          props: { tenant: 'acme' },
        });
        expect(fetchSpy).not.toHaveBeenCalled();
      } finally {
        globalThis.fetch = origFetch;
      }
    });

    it('skips Service stream prefetch when noSSR is true or url has ?csr=1, and returns cleanly when no ingress/direct is configured', async () => {
      const fetchSpy = jest.fn();
      registerBridgeServiceIngress(mockInstance, '/_modern/mf/service');
      registerBridgeServices(mockInstance, {
        orders: { fetch: fetchSpy as unknown as typeof fetch },
      });

      await prefetch({
        id: 'orders/App',
        instance: mockInstance,
        noSSR: true,
      });
      expect(fetchSpy).not.toHaveBeenCalled();

      await prefetch({
        id: 'orders/App',
        instance: mockInstance,
        url: `${window.location.origin}/orders/42?csr=1`,
      });
      expect(fetchSpy).not.toHaveBeenCalled();

      // Fresh instance with neither ingress nor direct configured
      const plainInstance = { ...mockInstance };
      const res = await prefetch({
        id: 'orders/App',
        instance: plainInstance,
      });
      expect(res).toBeUndefined();
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('queues onto window.__MF_BRIDGE_PREFETCH__ when service/browser is unloaded, coalesces duplicates, and preserves custom fetch on adopt', async () => {
      const hookKey = Symbol.for('module-federation/bridge-service-prefetch');
      const prevHook = (globalThis as Record<PropertyKey, unknown>)[hookKey];
      delete (globalThis as Record<PropertyKey, unknown>)[hookKey];
      delete (window as unknown as Record<string, unknown>)
        .__MF_BRIDGE_PREFETCH__;
      try {
        const fetchSpy = jest.fn(async (_url: string, init?: RequestInit) => {
          const body = JSON.parse(String(init?.body || '{}'));
          return makeNdjsonResponse(body.request.identifierPrefix);
        });
        registerBridgeServiceIngress(mockInstance, '/_modern/mf/service');
        registerBridgeServices(mockInstance, {
          orders: { fetch: fetchSpy as unknown as typeof fetch },
        });

        const targetUrl = `${window.location.origin}/orders/99?view=full`;
        const h1 = await prefetch({
          id: 'orders/App',
          instance: mockInstance,
          url: targetUrl,
          basename: '/orders',
          props: { b: 2, a: 1 },
          preloadComponentResource: true,
        });
        const h2 = await prefetch({
          id: 'orders/App',
          instance: mockInstance,
          url: targetUrl,
          basename: '/orders',
          props: { a: 1, b: 2 },
        });

        expect(h1).toBeDefined();
        expect(h2).toBeDefined();
        expect(fetchSpy).toHaveBeenCalledTimes(1);
        const queue = (window as unknown as Record<string, any>)
          .__MF_BRIDGE_PREFETCH__;
        expect(Array.isArray(queue)).toBe(true);
        expect(queue).toHaveLength(1);
        expect(queue[0].fetch).toBe(fetchSpy);

        // Once service/browser runs, receiveBridgeService adopts & claims with 1 fetch total
        const resolved = resolveBrowserService(mockInstance, 'orders/App')!;
        const el = document.createElement('div');
        document.body.appendChild(el);
        const ac = new AbortController();
        try {
          const received = receiveBridgeService(
            el,
            'mount-queued',
            {
              moduleName: resolved.moduleName,
              url: targetUrl,
              basename: '/orders',
              props: { a: 1, b: 2 },
              signal: ac.signal,
            },
            resolved,
          );
          await received.done;
          expect(fetchSpy).toHaveBeenCalledTimes(1);
          expect(el.innerHTML).toContain('streamed-service');
          received.release();
        } finally {
          el.remove();
        }
      } finally {
        (globalThis as Record<PropertyKey, unknown>)[hookKey] = prevHook;
      }
    });

    it('evicts queued early prefetch records on abort or failure and skips already-aborted signals', async () => {
      const hookKey = Symbol.for('module-federation/bridge-service-prefetch');
      const prevHook = (globalThis as Record<PropertyKey, unknown>)[hookKey];
      delete (globalThis as Record<PropertyKey, unknown>)[hookKey];
      const win = window as unknown as Record<string, any>;
      delete win.__MF_BRIDGE_PREFETCH__;
      try {
        // 1. Already-aborted signal does not call fetch
        const neverFetch = jest.fn();
        registerBridgeServiceIngress(mockInstance, '/_modern/mf/service');
        registerBridgeServices(mockInstance, {
          orders: { fetch: neverFetch as unknown as typeof fetch },
        });
        const preAborted = new AbortController();
        preAborted.abort();
        const skipped = await prefetch({
          id: 'orders/App',
          instance: mockInstance,
          url: `${window.location.origin}/orders/aborted`,
          signal: preAborted.signal,
        });
        expect(skipped).toBeUndefined();
        expect(neverFetch).not.toHaveBeenCalled();

        // 2. handle.abort() removes record and aborts its controller
        const pendingFetch = jest.fn(() => new Promise<Response>(() => {}));
        registerBridgeServices(mockInstance, {
          orders: { fetch: pendingFetch as unknown as typeof fetch },
        });
        const handle = (await prefetch({
          id: 'orders/App',
          instance: mockInstance,
          url: `${window.location.origin}/orders/cancel`,
        })) as { abort: (reason?: unknown) => void; done: Promise<void> };
        const record = win.__MF_BRIDGE_PREFETCH__[0];
        expect(record).toBeDefined();
        handle.abort('nav');
        expect(record.controller.signal.aborted).toBe(true);
        expect(win.__MF_BRIDGE_PREFETCH__).toHaveLength(0);

        // 3. Non-2xx and rejected fetches silently evict
        const failFetch = jest.fn(
          async () => new Response('err', { status: 500 }),
        );
        registerBridgeServices(mockInstance, {
          orders: { fetch: failFetch as unknown as typeof fetch },
        });
        const h500 = (await prefetch({
          id: 'orders/App',
          instance: mockInstance,
          url: `${window.location.origin}/orders/500`,
        })) as { done: Promise<void> };
        await h500.done;
        await Promise.resolve();
        expect(win.__MF_BRIDGE_PREFETCH__).toHaveLength(0);

        const rejectFetch = jest.fn(() => Promise.reject(new Error('net')));
        registerBridgeServices(mockInstance, {
          orders: { fetch: rejectFetch as unknown as typeof fetch },
        });
        const hErr = (await prefetch({
          id: 'orders/App',
          instance: mockInstance,
          url: `${window.location.origin}/orders/err`,
        })) as { done: Promise<void> };
        await hErr.done;
        await Promise.resolve();
        expect(win.__MF_BRIDGE_PREFETCH__).toHaveLength(0);
      } finally {
        (globalThis as Record<PropertyKey, unknown>)[hookKey] = prevHook;
      }
    });

    it('snapshots props at POST time so mutating the caller props object never aliases another request or mount', async () => {
      const hookKey = Symbol.for('module-federation/bridge-service-prefetch');
      const prevHook = (globalThis as Record<PropertyKey, unknown>)[hookKey];
      delete (globalThis as Record<PropertyKey, unknown>)[hookKey];
      const win = window as unknown as Record<string, any>;
      delete win.__MF_BRIDGE_PREFETCH__;
      try {
        const sentOrders: number[] = [];
        const fetchSpy = jest.fn(async (_url: string, init?: RequestInit) => {
          const body = JSON.parse(String(init?.body || '{}'));
          const orderNum = body.request.props.order;
          sentOrders.push(orderNum);
          const frames = [
            {
              type: 'meta',
              protocol: 'module-federation/bridge-ssr/producer/v1',
              mode: 'ssr',
              hydration: 'progressive',
              buildVersion: '1.0.0',
              identifierPrefix: body.request.identifierPrefix,
              stylesheets: [],
            },
            { type: 'html', seq: 1, html: `<p>order-${orderNum}</p>` },
            { type: 'ready', seq: 2, snapshot: {} },
            { type: 'done', seq: 3 },
          ];
          const stream = new ReadableStream<Uint8Array>({
            start(c) {
              for (const f of frames) {
                c.enqueue(encoder.encode(`${JSON.stringify(f)}\n`));
              }
              c.close();
            },
          });
          return new Response(stream, {
            status: 200,
            headers: { 'content-type': 'application/x-ndjson' },
          });
        });
        registerBridgeServiceIngress(mockInstance, '/_modern/mf/service');
        registerBridgeServices(mockInstance, {
          orders: { fetch: fetchSpy as unknown as typeof fetch },
        });

        const targetUrl = `${window.location.origin}/orders/mutable`;
        const mutableProps = { order: 1, filter: { tab: 'summary' } };
        await prefetch({
          id: 'orders/App',
          instance: mockInstance,
          url: targetUrl,
          basename: '/orders',
          props: mutableProps,
        });

        // Mutate the original object in place after the 1st POST was serialized
        mutableProps.order = 2;
        mutableProps.filter.tab = 'details';

        await prefetch({
          id: 'orders/App',
          instance: mockInstance,
          url: targetUrl,
          basename: '/orders',
          props: { order: 2, filter: { tab: 'details' } },
        });

        expect(fetchSpy).toHaveBeenCalledTimes(2);
        expect(sentOrders).toEqual([1, 2]);
        expect(win.__MF_BRIDGE_PREFETCH__).toHaveLength(2);

        const resolved = resolveBrowserService(mockInstance, 'orders/App')!;
        const el = document.createElement('div');
        document.body.appendChild(el);
        const ac = new AbortController();
        try {
          const received = receiveBridgeService(
            el,
            'mount-order-2',
            {
              moduleName: resolved.moduleName,
              url: targetUrl,
              basename: '/orders',
              props: mutableProps,
              signal: ac.signal,
            },
            resolved,
          );
          await received.done;
          expect(fetchSpy).toHaveBeenCalledTimes(2);
          expect(el.innerHTML).toContain('order-2');
          expect(el.innerHTML).not.toContain('order-1');
          received.release();
        } finally {
          el.remove();
        }
      } finally {
        (globalThis as Record<PropertyKey, unknown>)[hookKey] = prevHook;
      }
    });

    it('cancels an open streaming body when AbortSignal fires after response headers arrive (both queued and adopted)', async () => {
      const hookKey = Symbol.for('module-federation/bridge-service-prefetch');
      const prevHook = (globalThis as Record<PropertyKey, unknown>)[hookKey];
      delete (globalThis as Record<PropertyKey, unknown>)[hookKey];
      const win = window as unknown as Record<string, any>;
      delete win.__MF_BRIDGE_PREFETCH__;
      try {
        const transportSignals: AbortSignal[] = [];
        const openBodyFetch = jest.fn(
          async (_url: string, init?: RequestInit) => {
            if (init?.signal) transportSignals.push(init.signal);
            const stream = new ReadableStream<Uint8Array>({
              start(c) {
                c.enqueue(
                  encoder.encode(
                    `${JSON.stringify({
                      type: 'meta',
                      protocol: 'module-federation/bridge-ssr/producer/v1',
                      mode: 'ssr',
                      hydration: 'progressive',
                      buildVersion: '1.0.0',
                      identifierPrefix: 'mf-client-',
                      stylesheets: [],
                    })}\n`,
                  ),
                );
                // Keep body stream open indefinitely
              },
            });
            return new Response(stream, {
              status: 200,
              headers: { 'content-type': 'application/x-ndjson' },
            });
          },
        );
        registerBridgeServiceIngress(mockInstance, '/_modern/mf/service');
        registerBridgeServices(mockInstance, {
          orders: { fetch: openBodyFetch as unknown as typeof fetch },
        });

        // 1) Signal aborts while still queued (after headers resolved, body still open)
        const nav1 = new AbortController();
        await prefetch({
          id: 'orders/App',
          instance: mockInstance,
          url: `${window.location.origin}/orders/open-1`,
          signal: nav1.signal,
        });
        await new Promise((r) => setTimeout(r, 15));
        expect(transportSignals[0]?.aborted).toBe(false);
        expect(win.__MF_BRIDGE_PREFETCH__).toHaveLength(1);

        nav1.abort('leave-before-adopt');
        expect(transportSignals[0]?.aborted).toBe(true);
        expect(win.__MF_BRIDGE_PREFETCH__).toHaveLength(0);

        // 2) Signal aborts AFTER adoptEarlyBridgeServicePrefetches() takes over the open stream
        const nav2 = new AbortController();
        await prefetch({
          id: 'orders/App',
          instance: mockInstance,
          url: `${window.location.origin}/orders/open-2`,
          signal: nav2.signal,
        });
        await new Promise((r) => setTimeout(r, 15));
        const { adoptEarlyBridgeServicePrefetches } =
          await import('../src/service/browser');
        adoptEarlyBridgeServicePrefetches();
        expect(win.__MF_BRIDGE_PREFETCH__).toHaveLength(0);
        expect(transportSignals[1]?.aborted).toBe(false);

        nav2.abort('leave-after-adopt');
        expect(transportSignals[1]?.aborted).toBe(true);
      } finally {
        (globalThis as Record<PropertyKey, unknown>)[hookKey] = prevHook;
      }
    });

    it('enforces configured timeoutMs from POST start on hanging headers/body while keeping completed responses cached for TTL', async () => {
      const hookKey = Symbol.for('module-federation/bridge-service-prefetch');
      const prevHook = (globalThis as Record<PropertyKey, unknown>)[hookKey];
      delete (globalThis as Record<PropertyKey, unknown>)[hookKey];
      const win = window as unknown as Record<string, any>;
      delete win.__MF_BRIDGE_PREFETCH__;
      try {
        registerBridgeServiceIngress(mockInstance, '/_modern/mf/service');

        // 1) Hanging headers abort & evict after timeoutMs (15ms)
        let pendingSignal: AbortSignal | undefined;
        const hangingFetch = jest.fn(
          (_url: string, init?: RequestInit) =>
            new Promise<Response>(() => {
              pendingSignal = init?.signal ?? undefined;
            }),
        );
        registerBridgeServices(mockInstance, {
          orders: {
            timeoutMs: 15,
            fetch: hangingFetch as unknown as typeof fetch,
          },
        });
        await prefetch({
          id: 'orders/App',
          instance: mockInstance,
          url: `${window.location.origin}/orders/slow-headers`,
        });
        expect(win.__MF_BRIDGE_PREFETCH__).toHaveLength(1);
        await new Promise((r) => setTimeout(r, 45));
        expect(pendingSignal?.aborted).toBe(true);
        expect(win.__MF_BRIDGE_PREFETCH__).toHaveLength(0);

        // 2) Fast headers + hanging body also abort & evict after timeoutMs (15ms)
        let openBodySignal: AbortSignal | undefined;
        const hangingBodyFetch = jest.fn(
          async (_url: string, init?: RequestInit) => {
            openBodySignal = init?.signal ?? undefined;
            return new Response(new ReadableStream({ start() {} }), {
              status: 200,
              headers: { 'content-type': 'application/x-ndjson' },
            });
          },
        );
        registerBridgeServices(mockInstance, {
          orders: {
            timeoutMs: 15,
            fetch: hangingBodyFetch as unknown as typeof fetch,
          },
        });
        await prefetch({
          id: 'orders/App',
          instance: mockInstance,
          url: `${window.location.origin}/orders/slow-body`,
        });
        await new Promise((r) => setTimeout(r, 45));
        expect(openBodySignal?.aborted).toBe(true);
        expect(win.__MF_BRIDGE_PREFETCH__).toHaveLength(0);

        // 3) Fast completed response stays cached past timeoutMs (25ms) for the unconsumed cache TTL
        let fastSignal: AbortSignal | undefined;
        const fastFetch = jest.fn(async (_url: string, init?: RequestInit) => {
          fastSignal = init?.signal ?? undefined;
          const body = JSON.parse(String(init?.body || '{}'));
          return makeNdjsonResponse(body.request.identifierPrefix);
        });
        registerBridgeServices(mockInstance, {
          orders: {
            timeoutMs: 25,
            fetch: fastFetch as unknown as typeof fetch,
          },
        });
        const fastUrl = `${window.location.origin}/orders/fast-complete`;
        await prefetch({
          id: 'orders/App',
          instance: mockInstance,
          url: fastUrl,
          basename: '/orders',
        });
        await new Promise((r) => setTimeout(r, 60));
        expect(fastSignal?.aborted).toBe(false);
        expect(win.__MF_BRIDGE_PREFETCH__).toHaveLength(1);

        const resolved = resolveBrowserService(mockInstance, 'orders/App')!;
        const el = document.createElement('div');
        document.body.appendChild(el);
        const ac = new AbortController();
        try {
          const received = receiveBridgeService(
            el,
            'mount-fast-complete',
            {
              moduleName: resolved.moduleName,
              url: fastUrl,
              basename: '/orders',
              signal: ac.signal,
            },
            resolved,
          );
          await received.done;
          expect(fastFetch).toHaveBeenCalledTimes(1);
          expect(el.innerHTML).toContain('streamed-service');
          received.release();
        } finally {
          el.remove();
        }
      } finally {
        (globalThis as Record<PropertyKey, unknown>)[hookKey] = prevHook;
      }
    });
  });
});
