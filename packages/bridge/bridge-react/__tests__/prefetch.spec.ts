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
  });
});
