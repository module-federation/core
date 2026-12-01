import { beforeEach, describe, expect, it, rs } from '@rstest/core';
import { FederationKernel } from '../src/kernel';
import { remote } from '../src/remote/capability';
import { web } from '../src/platform/web';
import { globalLoading, resetFederationGlobalInfo } from '../src/global';
import { getRemoteEntry, getRemoteEntryUniqueKey } from '../src/utils/load';
import type { ModuleFederationRuntimePlugin, Platform } from '../src/type';

const remoteInfo = {
  name: 'catalog',
  entry: 'https://example.test/remoteEntry.js',
  type: 'global' as const,
  entryGlobalName: 'catalog',
  shareScope: 'default',
};

function container(value: string) {
  return { init: rs.fn(), get: async () => () => ({ value }) };
}

function platform(value: string): Platform {
  return {
    isBrowser: () => false,
    loadScript: async () => undefined,
    loadEntry: rs.fn(async () => container(value)),
  };
}

function host(
  name: string,
  evaluator: Platform,
  plugins: ModuleFederationRuntimePlugin[] = [],
) {
  return new FederationKernel(
    { name, remotes: [remoteInfo], plugins },
    { remote, platform: evaluator },
  );
}

describe('evaluated entry cache identity', () => {
  beforeEach(resetFederationGlobalInfo);

  it('runs incompatible evaluators independently and reuses each result', async () => {
    const a = host('host-a', platform('A'));
    const b = host('host-b', platform('B'));
    const [aResult, bResult] = await Promise.all([
      a.loadRemote('catalog/Button'),
      b.loadRemote('catalog/Button'),
    ]);
    expect(aResult).toEqual({ value: 'A' });
    expect(bResult).toEqual({ value: 'B' });
    expect(a.platform.loadEntry).toHaveBeenCalledTimes(1);
    expect(b.platform.loadEntry).toHaveBeenCalledTimes(1);
    expect(Object.keys(globalLoading)).toHaveLength(2);
    const aEntry = await getRemoteEntry({ origin: a, remoteInfo });
    expect(await getRemoteEntry({ origin: a, remoteInfo })).toBe(aEntry);
    expect(a.platform.loadEntry).toHaveBeenCalledTimes(1);
  });

  it('shares equivalent built-in copies and still emits both hosts completion hooks', async () => {
    const entry = container('shared');
    const firstLoad = rs.fn(() => entry);
    const secondLoad = rs.fn(() => entry);
    const completedA = rs.fn();
    const completedB = rs.fn();
    const a = host('builtin-a', { ...web }, [
      { name: 'entry-a', loadEntry: firstLoad, afterLoadEntry: completedA },
    ]);
    const b = host('builtin-b', { ...web }, [
      { name: 'entry-b', loadEntry: secondLoad, afterLoadEntry: completedB },
    ]);
    const results = await Promise.all([
      getRemoteEntry({ origin: a, remoteInfo }),
      getRemoteEntry({ origin: b, remoteInfo }),
    ]);
    expect(results).toEqual([entry, entry]);
    expect(firstLoad).toHaveBeenCalledTimes(1);
    expect(secondLoad).not.toHaveBeenCalled();
    expect(completedA).toHaveBeenCalledTimes(1);
    expect(completedB).toHaveBeenCalledTimes(1);
    expect(Object.keys(globalLoading)).toEqual([
      getRemoteEntryUniqueKey(remoteInfo),
    ]);
  });

  it('lets custom platforms explicitly share an evaluator identity', async () => {
    const a = host('named-a', {
      ...platform('A'),
      entryCacheKey: 'custom/realm-a/1',
    });
    const b = host('named-b', {
      ...platform('A'),
      entryCacheKey: 'custom/realm-a/1',
    });
    const first = await getRemoteEntry({ origin: a, remoteInfo });
    expect(await getRemoteEntry({ origin: b, remoteInfo })).toBe(first);
    expect(b.platform.loadEntry).not.toHaveBeenCalled();
  });

  it('does not adopt a legacy cache entry with an unknown evaluator', async () => {
    const legacy = container('legacy');
    globalLoading[getRemoteEntryUniqueKey(remoteInfo)] =
      Promise.resolve(legacy);
    const a = host('new-host', platform('new'));
    expect(await a.loadRemote('catalog/Button')).toEqual({ value: 'new' });
    expect(a.platform.loadEntry).toHaveBeenCalledTimes(1);
    expect(Object.keys(globalLoading)).toHaveLength(2);
  });

  it('gives retry hooks the actual scoped key and preserves another evaluator cache', async () => {
    const a = host('retry-a', platform('A'));
    const aEntry = await getRemoteEntry({ origin: a, remoteInfo });
    const aKey = getRemoteEntryUniqueKey(remoteInfo, a.platform);
    const aPromise = globalLoading[aKey];
    const loadEntry = rs
      .fn()
      .mockRejectedValueOnce(
        new Error('RUNTIME-008: temporary evaluator failure'),
      )
      .mockResolvedValue(container('B'));
    let retryKey: string | undefined;
    const b = host('retry-b', { ...platform('B'), loadEntry }, [
      {
        name: 'retry-scoped-entry',
        async loadEntryError(args) {
          retryKey = args.uniqueKey;
          expect(args.globalLoading[retryKey]).toBeDefined();
          delete args.globalLoading[retryKey];
          const recovered = await args.getRemoteEntry({
            origin: args.origin,
            remoteInfo: args.remoteInfo,
          });
          return recovered || undefined;
        },
      },
    ]);

    expect(await b.loadRemote('catalog/Button')).toEqual({ value: 'B' });
    expect(retryKey).not.toBe(aKey);
    expect(loadEntry).toHaveBeenCalledTimes(2);
    expect(globalLoading[aKey]).toBe(aPromise);
    expect(await getRemoteEntry({ origin: a, remoteInfo })).toBe(aEntry);
  });

  it('evicts a rejected scoped entry and allows a later retry', async () => {
    const a = host('failure-a', platform('A'));
    await getRemoteEntry({ origin: a, remoteInfo });
    const loadEntry = rs
      .fn()
      .mockRejectedValueOnce(new Error('evaluation failed'))
      .mockResolvedValue(container('B'));
    const b = host('failure-b', { ...platform('B'), loadEntry });
    const bKey = getRemoteEntryUniqueKey(remoteInfo, b.platform);
    await expect(getRemoteEntry({ origin: b, remoteInfo })).rejects.toThrow(
      'evaluation failed',
    );
    expect(globalLoading[bKey]).toBeUndefined();
    await getRemoteEntry({ origin: b, remoteInfo });
    expect(loadEntry).toHaveBeenCalledTimes(2);
  });

  it('removes only the requesting evaluator entry when replacing a remote', async () => {
    const a = host('remove-a', platform('A'));
    const b = host('remove-b', platform('B'));
    await a.loadRemote('catalog/Button');
    await b.loadRemote('catalog/Button');
    const aKey = getRemoteEntryUniqueKey(remoteInfo, a.platform);
    const aPromise = globalLoading[aKey];
    const bKey = getRemoteEntryUniqueKey(remoteInfo, b.platform);

    b.registerRemotes([remoteInfo], { force: true });

    expect(globalLoading[bKey]).toBeUndefined();
    expect(globalLoading[aKey]).toBe(aPromise);
    expect(await b.loadRemote('catalog/Button')).toEqual({ value: 'B' });
    expect(b.platform.loadEntry).toHaveBeenCalledTimes(2);
    expect(a.platform.loadEntry).toHaveBeenCalledTimes(1);
  });

  it('clears every evaluator entry on a global reset', async () => {
    const a = host('reset-a', platform('A'));
    const b = host('reset-b', platform('B'));
    await getRemoteEntry({ origin: a, remoteInfo });
    await getRemoteEntry({ origin: b, remoteInfo });
    resetFederationGlobalInfo();
    expect(Object.keys(globalLoading)).toEqual([]);
    await getRemoteEntry({ origin: b, remoteInfo });
    expect(b.platform.loadEntry).toHaveBeenCalledTimes(2);
    expect(Object.keys(globalLoading)).toEqual([
      getRemoteEntryUniqueKey(remoteInfo),
    ]);
  });
});
