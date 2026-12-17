import { describe, expect, it, rs } from '@rstest/core';
import { defineDataLoader } from './data-loader';
import { prefetch, prefetchPlugin } from './prefetch';

describe('@module-federation/bridge-react/data-loader', () => {
  it('supports Consume-Once prefetch and fresh subsequent calls', async () => {
    const loadSpy = rs.fn(async (params: { page: number }) => ({
      page: params.page,
      items: [`item-${params.page}`],
    }));
    const queryArticles = defineDataLoader(loadSpy);

    const p1 = queryArticles.prefetch({ page: 1 });
    // Single-flight deduplication for same canonical params
    const p1Dup = queryArticles.prefetch({ page: 1 });
    expect(p1Dup).toBe(p1);
    expect(loadSpy).toHaveBeenCalledTimes(1);

    // First component call consumes the prefetched promise once (0 duplicate network requests)
    const first = await queryArticles({ page: 1 });
    expect(first).toEqual({ page: 1, items: ['item-1'] });
    expect(loadSpy).toHaveBeenCalledTimes(1);

    // Second call with same params runs fresh load (Consume-Once)
    const second = await queryArticles({ page: 1 });
    expect(second).toEqual({ page: 1, items: ['item-1'] });
    expect(loadSpy).toHaveBeenCalledTimes(2);

    // Pagination call runs fresh load
    const page2 = await queryArticles({ page: 2 });
    expect(page2).toEqual({ page: 2, items: ['item-2'] });
    expect(loadSpy).toHaveBeenCalledTimes(3);
  });

  it('auto-populates slot when invoked with 2nd arg { isPrefetch: true } and strips internal keys', async () => {
    const loadSpy = rs.fn(async (params?: { id?: string }) => ({
      id: params?.id || 'none',
    }));
    const fetchData = defineDataLoader(loadSpy);

    // Consumer prefetch() calls fetchData(params, { isPrefetch: true })
    await fetchData(
      { id: '42', _id: 'remote/Card.data:host', isDowngrade: false } as any,
      { isPrefetch: true, url: 'https://host.test/card' },
    );
    expect(loadSpy).toHaveBeenCalledTimes(1);

    // Component mount calls fetchData(params) without isPrefetch
    const result = await fetchData({
      id: '42',
      _id: 'remote/Card.data:host',
      isDowngrade: false,
    } as any);
    expect(result).toEqual({ id: '42' });
    expect(loadSpy).toHaveBeenCalledTimes(1);
  });

  it('clears slot on rejection or non-2xx response so component mount retries cleanly', async () => {
    let attempt = 0;
    const loader = defineDataLoader(async () => {
      attempt++;
      if (attempt === 1) {
        throw new Error('401 Unauthorized');
      }
      return { ok: true, attempt };
    });

    // Prefetch fails silently without unhandled rejection
    loader.prefetch();
    await new Promise((r) => setTimeout(r, 20));
    expect(attempt).toBe(1);

    // Component mount retries and succeeds
    const data = await loader();
    expect(data).toEqual({ ok: true, attempt: 2 });

    // Non-2xx Response object also drops slot
    let respCalls = 0;
    const respLoader = defineDataLoader(async () => {
      respCalls++;
      if (respCalls === 1) {
        return { ok: false, status: 500 };
      }
      return { ok: true, status: 200 };
    });
    await respLoader.prefetch();
    const retryRes = await respLoader();
    expect(retryRes).toEqual({ ok: true, status: 200 });
    expect(respCalls).toBe(2);
  });

  it('aborts and evicts unconsumed prefetch slots after ttlMs', async () => {
    let aborted = false;
    const loader = defineDataLoader(
      async (_params, ctx) => {
        ctx?.signal?.addEventListener('abort', () => {
          aborted = true;
        });
        return new Promise((resolve) => setTimeout(() => resolve('slow'), 200));
      },
      { ttlMs: 30 },
    );

    loader.prefetch();
    await new Promise((r) => setTimeout(r, 60));
    expect(aborted).toBe(true);
  });

  it('reload() discards pending prefetch slot and fetches fresh data', async () => {
    let count = 0;
    const loader = defineDataLoader(async () => ({ count: ++count }));

    loader.prefetch();
    expect(count).toBe(1);
    const reloaded = await loader.reload();
    expect(reloaded).toEqual({ count: 2 });
  });
});

describe('prefetchPlugin & prefetch (React-free subpath)', () => {
  it('attaches instance.prefetch via prefetchPlugin without React', async () => {
    const plugin = prefetchPlugin();
    expect(plugin.name).toBe('prefetch-plugin');
    const mockInstance: any = {
      name: 'host',
      options: { remotes: [] },
    };
    plugin.apply!(mockInstance);
    expect(typeof mockInstance.prefetch).toBe('function');
  });

  it('preloads sync assets and calls fetchData via module.getEntry() without init(shareScope)', async () => {
    const fetchDataSpy = rs.fn(async () => ({ articles: [1, 2] }));
    const initSpy = rs.fn();
    const getEntrySpy = rs.fn(async () => ({
      init: initSpy,
      get: rs.fn(async () => () => ({ fetchData: fetchDataSpy })),
    }));
    const emitPreloadSpy = rs.fn(async () => null);

    const mockInstance: any = {
      name: 'host',
      options: {
        remotes: [
          {
            name: 'cms',
            alias: 'cms',
            entry: 'http://localhost:3001/mf-manifest.json',
          },
        ],
      },
      snapshotHandler: {
        loadRemoteSnapshotInfo: rs.fn(async () => ({
          remoteSnapshot: {
            modules: [
              { moduleName: 'App', modulePath: './App', render: 'bridge' },
              {
                moduleName: 'App.data.client',
                modulePath: './App.data.client',
              },
            ],
          },
          globalSnapshot: {},
        })),
      },
      remoteHandler: {
        hooks: {
          lifecycle: {
            generatePreloadAssets: {
              emit: emitPreloadSpy,
            },
          },
        },
        getRemoteModuleAndOptions: rs.fn(async () => ({
          module: { getEntry: getEntrySpy },
        })),
      },
    };

    const result = await prefetch({
      id: 'cms/App',
      instance: mockInstance,
      dataFetchParams: { page: 1 },
    });

    expect(emitPreloadSpy).toHaveBeenCalledTimes(1);
    expect(getEntrySpy).toHaveBeenCalledWith('./App.data.client');
    expect(initSpy).not.toHaveBeenCalled();
    expect(result).toEqual({ articles: [1, 2] });
    expect(fetchDataSpy).toHaveBeenCalledWith(
      { page: 1 },
      expect.objectContaining({ isPrefetch: true }),
    );
  });

  it('forwards explicit target url and basename in prefetchContext instead of window.location.href', async () => {
    const fetchDataSpy = rs.fn(async () => ({ ok: true }));
    const mockInstance: any = {
      name: 'host',
      options: {
        remotes: [
          {
            name: 'shop',
            alias: 'shop',
            entry: 'http://localhost:3002/mf-manifest.json',
          },
        ],
      },
      snapshotHandler: {
        loadRemoteSnapshotInfo: rs.fn(async () => ({
          remoteSnapshot: {
            modules: [
              { moduleName: 'App', modulePath: './App', render: 'bridge' },
              {
                moduleName: 'App.data.client',
                modulePath: './App.data.client',
              },
            ],
          },
          globalSnapshot: {},
        })),
      },
      remoteHandler: {
        hooks: {
          lifecycle: {
            generatePreloadAssets: { emit: rs.fn(async () => null) },
          },
        },
        getRemoteModuleAndOptions: rs.fn(async () => ({
          module: {
            getEntry: rs.fn(async () => ({
              get: rs.fn(async () => () => ({ fetchData: fetchDataSpy })),
            })),
          },
        })),
      },
    };

    await prefetch({
      id: 'shop/App',
      instance: mockInstance,
      url: 'https://example.com/shop/detail?sku=42',
      basename: '/shop',
    });

    expect(fetchDataSpy).toHaveBeenCalledWith(undefined, {
      isPrefetch: true,
      url: 'https://example.com/shop/detail?sku=42',
      basename: '/shop',
    });
  });
});
