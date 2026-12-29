import { afterEach, beforeEach, describe, expect, it, rs } from '@rstest/core';
import { cache, clearStore, configureCache, revalidateTag } from './cache';

describe('data fetch size-limited cache', () => {
  beforeEach(() => {
    globalThis.__MF_DATA_FETCH_CACHE__ = undefined;
  });

  it('evicts the least recently used result when full', async () => {
    const dataFetch = rs.fn(async ({ key }) => key);
    const cachedDataFetch = cache(dataFetch, {
      getKey: (...args: any[]) => args[0].key,
    });
    configureCache({ maxSize: 28 });

    await cachedDataFetch({ _id: 'id', isDowngrade: false, key: 'a' });
    await cachedDataFetch({ _id: 'id', isDowngrade: false, key: 'b' });
    await cachedDataFetch({ _id: 'id', isDowngrade: false, key: 'a' });
    await cachedDataFetch({ _id: 'id', isDowngrade: false, key: 'c' });
    await cachedDataFetch({ _id: 'id', isDowngrade: false, key: 'b' });

    expect(dataFetch).toHaveBeenCalledTimes(4);
  });

  it('does not retain a result larger than the configured limit', async () => {
    const dataFetch = rs.fn(async () => 'large result');
    const cachedDataFetch = cache(dataFetch, {
      getKey: () => 'large',
    });
    configureCache({ maxSize: 10 });

    await cachedDataFetch({ _id: 'id', isDowngrade: false });
    await cachedDataFetch({ _id: 'id', isDowngrade: false });

    expect(dataFetch).toHaveBeenCalledTimes(2);
  });

  it('clears cached results', async () => {
    const dataFetch = rs.fn(async () => 'result');
    const cachedDataFetch = cache(dataFetch);

    await cachedDataFetch({ _id: 'id', isDowngrade: false });
    clearStore();
    await cachedDataFetch({ _id: 'id', isDowngrade: false });

    expect(dataFetch).toHaveBeenCalledTimes(2);
  });
});

describe('data fetch cache write ownership', () => {
  const params = { _id: 'id', isDowngrade: false };
  let now: number;

  function createLoader() {
    const calls: Array<{
      resolve: (value: string) => void;
      reject: (error: Error) => void;
    }> = [];
    const loader = rs.fn(
      () =>
        new Promise<string>((resolve, reject) => {
          calls.push({ resolve, reject });
        }),
    );
    return { loader, calls };
  }

  const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

  async function startStaleRefresh(tag: string) {
    const { loader, calls } = createLoader();
    const read = cache(loader, { tag, maxAge: 10, revalidate: 10 });
    const primed = read(params);
    calls[0].resolve('primed');
    await primed;
    now += 10;
    await expect(read(params)).resolves.toBe('primed');
    await flush();
    expect(loader).toHaveBeenCalledTimes(2);
    return { loader, calls, read };
  }

  beforeEach(() => {
    globalThis.__MF_DATA_FETCH_CACHE__ = undefined;
    now = 1000;
    rs.spyOn(Date, 'now').mockImplementation(() => now);
  });

  afterEach(() => {
    rs.restoreAllMocks();
    globalThis.__MF_DATA_FETCH_CACHE__ = undefined;
  });

  it('keeps a post-invalidation value when an earlier miss settles', async () => {
    const { loader, calls } = createLoader();
    const read = cache(loader, { tag: 'a' });

    const old = read(params);
    revalidateTag('a');
    const fresh = read(params);
    calls[1].resolve('fresh');
    await fresh;
    calls[0].resolve('old');

    await expect(old).resolves.toBe('old');
    await expect(read(params)).resolves.toBe('fresh');
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it('keeps a replacement pending when an invalidated miss settles first', async () => {
    const { loader, calls } = createLoader();
    const read = cache(loader, { tag: 'a' });
    const old = read(params);
    revalidateTag('a');
    const replacement = read(params);
    calls[0].resolve('old');
    await expect(old).resolves.toBe('old');
    calls[1].resolve('replacement');
    await expect(replacement).resolves.toBe('replacement');

    const hit = read(params);
    expect(loader).toHaveBeenCalledTimes(2);
    await expect(hit).resolves.toBe('replacement');
  });

  it.each([
    ['revalidateTag', () => revalidateTag('a')],
    ['clearStore', () => clearStore()],
  ])('does not cache a miss that was pending during %s', async (_, drop) => {
    const { loader, calls } = createLoader();
    const read = cache(loader, { tag: 'a' });

    const old = read(params);
    drop();
    calls[0].resolve('old');
    await expect(old).resolves.toBe('old');

    const fresh = read(params);
    expect(loader).toHaveBeenCalledTimes(2);
    calls[1].resolve('fresh');
    await expect(fresh).resolves.toBe('fresh');
    await expect(read(params)).resolves.toBe('fresh');
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it('keeps a post-invalidation value when an earlier refresh settles', async () => {
    const { loader, calls, read } = await startStaleRefresh('a');

    revalidateTag('a');
    const fresh = read(params);
    calls[2].resolve('fresh');
    await fresh;
    calls[1].resolve('old');
    await flush();

    await expect(read(params)).resolves.toBe('fresh');
    expect(loader).toHaveBeenCalledTimes(3);
  });

  it.each([
    ['revalidateTag', () => revalidateTag('a')],
    ['clearStore', () => clearStore()],
  ])('does not cache a refresh that was pending during %s', async (_, drop) => {
    const { loader, calls, read } = await startStaleRefresh('a');

    drop();
    calls[1].resolve('old');
    await flush();

    const fresh = read(params);
    expect(loader).toHaveBeenCalledTimes(3);
    calls[2].resolve('fresh');
    await expect(fresh).resolves.toBe('fresh');
  });

  it('keeps the newer value when a refresh outlives the stale window', async () => {
    const { calls, read } = await startStaleRefresh('a');

    now += 10;
    const newer = read(params);
    calls[2].resolve('newer');
    await newer;
    calls[1].resolve('older');
    await flush();

    await expect(read(params)).resolves.toBe('newer');
  });

  it.each([
    ['newest first', [1, 0]],
    ['oldest first', [0, 1]],
  ])('keeps the latest-started miss: %s', async (_, order) => {
    const { loader, calls } = createLoader();
    const read = cache(loader);

    const pending = [read(params), read(params)];
    for (const index of order) {
      calls[index].resolve(`value ${index}`);
      await pending[index];
    }

    await expect(read(params)).resolves.toBe('value 1');
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it('still caches an older miss when the newer one fails', async () => {
    const { loader, calls } = createLoader();
    const read = cache(loader);

    const older = read(params);
    const newer = read(params);
    calls[1].reject(new Error('offline'));
    await expect(newer).rejects.toThrow('offline');
    calls[0].resolve('older');
    await older;

    await expect(read(params)).resolves.toBe('older');
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it('keeps no pending state after fetches settle', async () => {
    const { loader, calls } = createLoader();
    const read = cache(loader, { tag: 'a' });

    const invalidated = read(params);
    revalidateTag('a');
    const failed = read(params);
    const stored = read(params);
    calls[1].reject(new Error('offline'));
    await expect(failed).rejects.toThrow('offline');
    calls[2].resolve('stored');
    calls[0].resolve('invalidated');
    await Promise.all([stored, invalidated]);

    expect(globalThis.__MF_DATA_FETCH_CACHE__?.pendingWrites?.size).toBe(0);
    await expect(read(params)).resolves.toBe('stored');
  });

  it('caches a pending miss when an unrelated tag is invalidated', async () => {
    const other = createLoader();
    const readOther = cache(other.loader, { tag: 'b', getKey: () => 'other' });
    const { loader, calls } = createLoader();
    const read = cache(loader, { tag: 'a', getKey: () => 'key' });

    const pendingOther = readOther(params);
    const pending = read(params);
    revalidateTag('b');
    other.calls[0].resolve('other');
    calls[0].resolve('value');
    await Promise.all([pendingOther, pending]);

    await expect(read(params)).resolves.toBe('value');
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it('caches concurrent misses that share a key under different ids', async () => {
    const { loader, calls } = createLoader();
    const read = cache(loader, { getKey: () => 'shared' });

    const first = read({ ...params, _id: 'first' });
    const second = read({ ...params, _id: 'second' });
    calls[1].resolve('second');
    await second;
    calls[0].resolve('first');
    await first;

    await expect(read({ ...params, _id: 'first' })).resolves.toBe('first');
    await expect(read({ ...params, _id: 'second' })).resolves.toBe('second');
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it('starts maxAge when the value is written', async () => {
    const { loader, calls } = createLoader();
    const read = cache(loader, { maxAge: 2 });

    const pending = read(params);
    now += 2;
    calls[0].resolve('value');
    await pending;

    now += 1;
    await expect(read(params)).resolves.toBe('value');
    expect(loader).toHaveBeenCalledTimes(1);

    now += 1;
    const expired = read(params);
    expect(loader).toHaveBeenCalledTimes(2);
    calls[1].resolve('next');
    await expect(expired).resolves.toBe('next');
  });
});
