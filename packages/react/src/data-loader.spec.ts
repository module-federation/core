import { describe, expect, it, rs } from '@rstest/core';
import { defineDataLoader } from './data-loader';
import { prefetch, prefetchPlugin } from './prefetch';

describe('@module-federation/react/data-loader', () => {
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
    let loadCalls = 0;
    const loader = defineDataLoader(
      async (_params, ctx) => {
        loadCalls++;
        ctx?.signal?.addEventListener('abort', () => {
          aborted = true;
        });
        return new Promise((resolve) =>
          setTimeout(() => resolve(`slow-${loadCalls}`), 200),
        );
      },
      { ttlMs: 30 },
    );

    loader.prefetch();
    await new Promise((r) => setTimeout(r, 60));
    expect(aborted).toBe(true);

    // Expired slot was evicted so a subsequent load runs fresh
    const fresh = await loader();
    expect(fresh).toBe('slow-2');
    expect(loadCalls).toBe(2);
  });

  it('aborts prefetch signal on clear() without external signal', async () => {
    let receivedSignal: AbortSignal | undefined;
    let loadCalls = 0;
    const loader = defineDataLoader(async (_params, ctx) => {
      loadCalls++;
      receivedSignal = ctx?.signal;
      return new Promise((resolve) =>
        setTimeout(() => resolve(`res-${loadCalls}`), 100),
      );
    });

    loader.prefetch();
    expect(receivedSignal?.aborted).toBe(false);

    loader.clear();
    expect(receivedSignal?.aborted).toBe(true);

    // Cleared slot was evicted
    const res = await loader();
    expect(res).toBe('res-2');
    expect(loadCalls).toBe(2);
  });

  it('merges external context.signal with slot cancellation across caller abort, clear(), ttlMs expiry, and reload() without aborting external controller', async () => {
    // 1. Caller abort propagates reason to loadFn signal and evicts slot
    {
      let receivedSignal: AbortSignal | undefined;
      let loadCalls = 0;
      const loader = defineDataLoader(async (_params, ctx) => {
        loadCalls++;
        receivedSignal = ctx?.signal;
        return new Promise((resolve) =>
          setTimeout(() => resolve(`call-${loadCalls}`), 100),
        );
      });
      const external = new AbortController();
      const reason = new Error('caller-cancelled');

      loader.prefetch({ id: 'a' }, { signal: external.signal });
      expect(receivedSignal).toBeDefined();
      expect(receivedSignal).not.toBe(external.signal);
      expect(receivedSignal?.aborted).toBe(false);

      external.abort(reason);
      expect(receivedSignal?.aborted).toBe(true);
      expect(receivedSignal?.reason).toBe(reason);

      // Aborted prefetch slot was evicted so next load executes fresh
      const fresh = await loader({ id: 'a' });
      expect(fresh).toBe('call-2');
      expect(loadCalls).toBe(2);
    }

    // 2. Already-aborted external signal passes aborted signal to loadFn and does not poison cache
    {
      let receivedSignal: AbortSignal | undefined;
      let loadCalls = 0;
      const loader = defineDataLoader(async (_params, ctx) => {
        loadCalls++;
        receivedSignal = ctx?.signal;
        return `call-${loadCalls}`;
      });
      const external = new AbortController();
      external.abort('pre-aborted');

      await loader.prefetch({ id: 'pre' }, { signal: external.signal });
      expect(receivedSignal?.aborted).toBe(true);
      expect(receivedSignal?.reason).toBe('pre-aborted');

      const fresh = await loader({ id: 'pre' });
      expect(fresh).toBe('call-2');
      expect(loadCalls).toBe(2);
    }

    // 3. clear() aborts loadFn signal when external signal was provided, without aborting external controller
    {
      let receivedSignal: AbortSignal | undefined;
      let abortEvents = 0;
      const loader = defineDataLoader(async (_params, ctx) => {
        receivedSignal = ctx?.signal;
        ctx?.signal?.addEventListener('abort', () => {
          abortEvents++;
        });
        return new Promise((resolve) => setTimeout(() => resolve('slow'), 200));
      });
      const external = new AbortController();

      loader.prefetch({ id: 'b' }, { signal: external.signal });
      expect(receivedSignal?.aborted).toBe(false);
      expect(external.signal.aborted).toBe(false);

      loader.clear();
      expect(receivedSignal?.aborted).toBe(true);
      expect(abortEvents).toBe(1);
      expect(external.signal.aborted).toBe(false);
    }

    // 4. ttlMs expiration aborts loadFn signal when external signal was provided, without aborting external controller
    {
      let receivedSignal: AbortSignal | undefined;
      let abortEvents = 0;
      let loadCalls = 0;
      const loader = defineDataLoader(
        async (_params, ctx) => {
          loadCalls++;
          receivedSignal = ctx?.signal;
          ctx?.signal?.addEventListener('abort', () => {
            abortEvents++;
          });
          return new Promise((resolve) =>
            setTimeout(() => resolve(`ttl-${loadCalls}`), 200),
          );
        },
        { ttlMs: 30 },
      );
      const external = new AbortController();

      loader.prefetch({ id: 'c' }, { signal: external.signal });
      await new Promise((r) => setTimeout(r, 60));

      expect(receivedSignal?.aborted).toBe(true);
      expect(abortEvents).toBe(1);
      expect(external.signal.aborted).toBe(false);

      // Expired slot was evicted so subsequent load runs fresh
      const fresh = await loader({ id: 'c' });
      expect(fresh).toBe('ttl-2');
      expect(loadCalls).toBe(2);
    }

    // 5. reload() aborts pending prefetch slot signal without aborting external controller
    {
      let prefetchedSignal: AbortSignal | undefined;
      let loadCalls = 0;
      const loader = defineDataLoader(async (_params, ctx) => {
        loadCalls++;
        if (ctx?.isPrefetch) {
          prefetchedSignal = ctx.signal;
          return new Promise((resolve) =>
            setTimeout(() => resolve('stale'), 200),
          );
        }
        return 'reloaded';
      });
      const external = new AbortController();

      loader.prefetch({ id: 'd' }, { signal: external.signal });
      const reloaded = await loader.reload({ id: 'd' });

      expect(reloaded).toBe('reloaded');
      expect(prefetchedSignal?.aborted).toBe(true);
      expect(external.signal.aborted).toBe(false);
      expect(loadCalls).toBe(2);
    }

    // 6. Consumed in-flight prefetch still honors caller abort, while clear() after consumption does not abort it
    {
      let receivedSignal: AbortSignal | undefined;
      let resolveLoad!: (value: string) => void;
      const loader = defineDataLoader(async (_params, ctx) => {
        receivedSignal = ctx?.signal;
        return new Promise<string>((resolve) => {
          resolveLoad = resolve;
        });
      });
      const external = new AbortController();

      const prefetched = loader.prefetch(
        { id: 'e' },
        { signal: external.signal },
      );
      const consumed = loader({ id: 'e' });
      expect(consumed).toBe(prefetched);

      // Slot already consumed -> clear() must not abort the consumed in-flight request
      loader.clear();
      expect(receivedSignal?.aborted).toBe(false);

      // Caller external abort still propagates to the in-flight request
      external.abort('cancel-consumed');
      expect(receivedSignal?.aborted).toBe(true);
      expect(receivedSignal?.reason).toBe('cancel-consumed');

      resolveLoad('done');
      await consumed;
    }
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
