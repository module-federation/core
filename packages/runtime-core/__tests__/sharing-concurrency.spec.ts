/**
 * Exercise public ModuleFederation sharing behavior with controlled barriers.
 * Factory acquisition and consumer execution are separate stages.
 * Named current-policy characterizations document today's behavior.
 * Intentional retry or negotiation changes must replace those expectations
 * with explicit tests for the new policy and its concurrency guarantees.
 */
import { describe, expect, it, rs } from '@rstest/core';
import { ModuleFederation } from '../src/core';
import { getSharedVersions } from '../src/utils/share';
import type {
  ModuleFederationRuntimePlugin,
  SharedGetter,
  ShareStrategy,
} from '../src/type';

type SharedValue = { provider: string; state: { count: number } };
type Factory = () => SharedValue;

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

// Observe selection before releasing the getter, so both calls really overlap.
function selections(count: number) {
  const reached = deferred<void>();
  const plugin: ModuleFederationRuntimePlugin = {
    name: 'observe-shared-selections',
    resolveShare(args) {
      if (--count === 0) reached.resolve();
      return args;
    },
  };
  return { reached: reached.promise, plugin };
}

function host(
  strategy: ShareStrategy,
  singleton: boolean,
  get: SharedGetter,
  plugins: ModuleFederationRuntimePlugin[] = [],
) {
  return new ModuleFederation({
    name: 'sharing-concurrency-host',
    shareStrategy: strategy,
    remotes: [],
    plugins,
    shared: {
      pkg: {
        version: '1.0.0',
        get,
        shareConfig: { singleton, requiredVersion: false },
      },
    },
  });
}

async function registerPeer(
  consumer: ModuleFederation,
  get: SharedGetter,
  version = '2.0.0',
) {
  const peer = new ModuleFederation({
    name: 'sharing-concurrency-peer',
    shareStrategy: consumer.options.shareStrategy,
    remotes: [],
    shared: {
      pkg: {
        version,
        get,
        shareConfig: { requiredVersion: false },
      },
    },
  });
  peer.initShareScopeMap('default', consumer.shareScopeMap.default);
  await Promise.all(peer.initializeSharing('default'));
  expect(consumer.shareScopeMap.default.pkg[version]).toBeDefined();
  return peer;
}

const policies = [
  { strategy: 'version-first', singleton: true },
  { strategy: 'version-first', singleton: false },
  { strategy: 'loaded-first', singleton: true },
  { strategy: 'loaded-first', singleton: false },
] satisfies Array<{ strategy: ShareStrategy; singleton: boolean }>;

describe.each(policies)(
  'shared acquisition: $strategy, singleton=$singleton',
  ({ strategy, singleton }) => {
    it.each(['success', 'failure'] as const)(
      'coalesces the same provider across two joined instances on %s',
      async (outcome) => {
        const acquisition = deferred<Factory>();
        const providerSelected = selections(1);
        const consumerSelected = selections(1);
        const get = rs.fn(() => acquisition.promise);
        const providerHost = host(strategy, singleton, get, [
          providerSelected.plugin,
        ]);
        const consumer = new ModuleFederation({
          name: 'sharing-second-consumer',
          shareStrategy: strategy,
          remotes: [],
          plugins: [consumerSelected.plugin],
        });
        consumer.initShareScopeMap(
          'default',
          providerHost.shareScopeMap.default,
        );
        const pending = Promise.allSettled([
          providerHost.loadShare<SharedValue>('pkg'),
          consumer.loadShare<SharedValue>('pkg', {
            customShareInfo: {
              scope: ['default'],
              strategy,
              shareConfig: { singleton, requiredVersion: false },
            },
          }),
        ]);
        await Promise.all([providerSelected.reached, consumerSelected.reached]);
        const record = providerHost.shareScopeMap.default.pkg['1.0.0'];
        const loading = record.loading;
        expect(consumer.shareScopeMap.default.pkg['1.0.0']).toBe(record);
        expect(get).toHaveBeenCalledTimes(1);
        expect(record.lib).toBeUndefined();
        const value = { provider: 'shared', state: { count: 1 } };
        const factory = () => value;
        const failure = new Error('shared acquisition failed');

        if (outcome === 'success') acquisition.resolve(factory);
        else acquisition.reject(failure);

        for (const result of await pending) {
          if (outcome === 'success') {
            expect(result.status).toBe('fulfilled');
            if (result.status === 'fulfilled') {
              expect(result.value).toBe(factory);
              expect(result.value && result.value()).toBe(value);
            }
          } else {
            expect(result.status).toBe('rejected');
            if (result.status === 'rejected')
              expect(result.reason).toBe(failure);
          }
        }
        expect(get).toHaveBeenCalledTimes(1);
        if (outcome === 'success') {
          expect(record.loading).toBe(loading);
          expect(record.lib).toBe(factory);
          expect(record.loaded).toBe(true);
          expect(record.useIn).toEqual(
            expect.arrayContaining([providerHost.name, consumer.name]),
          );
        } else {
          expect(record.lib).toBeUndefined();
          expect(record.loaded).toBeFalsy();
        }
      },
    );

    it('coalesces pending consumers and keeps their selected factory when another host consumes v2', async () => {
      const acquisition = deferred<Factory>();
      const selected = selections(2);
      const getV1 = rs.fn(() => acquisition.promise);
      const valueV1 = { provider: 'v1', state: { count: 1 } };
      const factoryV1 = () => valueV1;
      const valueV2 = { provider: 'v2', state: { count: 2 } };
      const factoryV2 = () => valueV2;
      const getV2 = rs.fn(async () => factoryV2);
      const federation = host(strategy, singleton, getV1, [selected.plugin]);
      const pending = Promise.all([
        federation.loadShare<SharedValue>('pkg'),
        federation.loadShare<SharedValue>('pkg'),
      ]);
      await selected.reached;
      const providerV1 = federation.shareScopeMap.default.pkg['1.0.0'];
      const loadingV1 = providerV1.loading;
      expect(getV1).toHaveBeenCalledTimes(1);
      expect(loadingV1).toBeInstanceOf(Promise);
      expect(providerV1.lib).toBeUndefined();

      const peer = await registerPeer(federation, getV2);
      const other = await peer.loadShare<SharedValue>('pkg', {
        customShareInfo: {
          shareConfig: { singleton: false, requiredVersion: '^2.0.0' },
        },
      });
      expect(other).toBe(factoryV2);
      expect(other && other()).toBe(valueV2);
      expect(providerV1.loading).toBe(loadingV1);
      expect(providerV1.lib).toBeUndefined();

      acquisition.resolve(factoryV1);
      const [first, second] = await pending;

      expect(first).toBe(factoryV1);
      expect(second).toBe(factoryV1);
      expect(first && first()).toBe(valueV1);
      expect(second && second()).toBe(valueV1);
      expect(providerV1.lib).toBe(factoryV1);
      expect(federation.shareScopeMap.default.pkg['2.0.0'].lib).toBe(factoryV2);
      expect(getV1).toHaveBeenCalledTimes(1);
      expect(getV2).toHaveBeenCalledTimes(1);
    });

    it('characterizes the current no-automatic-retry policy for a coalesced acquisition failure', async () => {
      const acquisition = deferred<Factory>();
      const selected = selections(2);
      const get = rs.fn(() => acquisition.promise);
      const federation = host(strategy, singleton, get, [selected.plugin]);
      const failed = Promise.allSettled([
        federation.loadShare('pkg'),
        federation.loadShare('pkg'),
      ]);
      await selected.reached;
      const provider = federation.shareScopeMap.default.pkg['1.0.0'];
      const loading = provider.loading;
      const failure = new Error('provider acquisition failed');
      acquisition.reject(failure);

      expect(await failed).toEqual([
        { status: 'rejected', reason: failure },
        { status: 'rejected', reason: failure },
      ]);
      // An intentional retry policy must replace this contract explicitly;
      // deleting loading alone also changes version negotiation.
      await expect(federation.loadShare('pkg')).rejects.toBe(failure);
      expect(get).toHaveBeenCalledTimes(1);
      expect(provider.loading).toBe(loading);
      expect(provider.loaded).toBeFalsy();
      expect(provider.lib).toBeUndefined();
    });

    it('keeps an acquired factory and retained consumer state after factory execution throws', async () => {
      const state = { count: 1 };
      let retained: typeof state | undefined;
      const failure = new Error('consumer factory execution failed');
      const factoryV1 = rs.fn(() => {
        retained = state;
        throw failure;
      });
      const getV1 = rs.fn(async () => factoryV1);
      const getV2 = rs.fn(async () => () => ({ provider: 'v2' }));
      const federation = host(strategy, singleton, getV1);
      const acquired = await federation.loadShare('pkg');
      const provider = federation.shareScopeMap.default.pkg['1.0.0'];

      expect(acquired).toBe(factoryV1);
      expect(factoryV1).not.toHaveBeenCalled();
      expect(provider.loaded).toBe(true);
      expect(provider.lib).toBe(factoryV1);
      await registerPeer(federation, getV2);
      expect(() => acquired && acquired()).toThrow(failure);

      const later = await federation.loadShare('pkg');

      expect(later).toBe(acquired);
      expect(retained).toBe(state);
      expect(provider.loaded).toBe(true);
      expect(provider.lib).toBe(factoryV1);
      expect(provider.useIn).toContain(federation.name);
      expect(getV1).toHaveBeenCalledTimes(1);
      expect(factoryV1).toHaveBeenCalledTimes(1);
      expect(getV2).not.toHaveBeenCalled();
    });
  },
);

describe('sharing negotiation across pending and completed acquisitions', () => {
  it.each(['success', 'failure'] as const)(
    'keeps a same-version replacement record intact after the old acquisition settles with %s',
    async (outcome) => {
      const acquisition = deferred<Factory>();
      const selected = selections(1);
      const getOriginal = rs.fn(() => acquisition.promise);
      const federation = host('version-first', true, getOriginal, [
        selected.plugin,
      ]);
      const original = Promise.allSettled([federation.loadShare('pkg')]);
      await selected.reached;
      const originalRecord = federation.shareScopeMap.default.pkg['1.0.0'];
      const originalValue = { provider: 'original', state: { count: 1 } };
      const originalFactory = () => originalValue;
      const replacementValue = { provider: 'replacement', state: { count: 2 } };
      const replacementFactory = () => replacementValue;
      const getReplacement = rs.fn(async () => replacementFactory);

      // version-first permits same-version registration to replace a pending
      // record; the peer's name wins the existing registration tie breaker.
      const peer = await registerPeer(federation, getReplacement, '1.0.0');
      const replacementRecord = federation.shareScopeMap.default.pkg['1.0.0'];
      expect(replacementRecord).not.toBe(originalRecord);
      const peerFactory = await peer.loadShare<SharedValue>('pkg');
      const heldValue = peerFactory && peerFactory();
      expect(peerFactory).toBe(replacementFactory);
      expect(heldValue).toBe(replacementValue);

      if (outcome === 'success') {
        acquisition.resolve(originalFactory);
        expect(await original).toEqual([
          { status: 'fulfilled', value: originalFactory },
        ]);
      } else {
        const failure = new Error('replaced provider failed');
        acquisition.reject(failure);
        expect(await original).toEqual([
          { status: 'rejected', reason: failure },
        ]);
      }

      expect(federation.shareScopeMap.default.pkg['1.0.0']).toBe(
        replacementRecord,
      );
      expect(replacementRecord.lib).toBe(replacementFactory);
      expect(replacementRecord.loaded).toBe(true);
      await expect(federation.loadShare('pkg')).resolves.toBe(
        replacementFactory,
      );
      expect(peerFactory && peerFactory()).toBe(heldValue);
      expect(getOriginal).toHaveBeenCalledTimes(1);
      expect(getReplacement).toHaveBeenCalledTimes(1);
    },
  );

  it('keeps a coalesced tree-shaken failure on its selected leaf under the current cache policy', async () => {
    const acquisition = deferred<Factory>();
    const selected = selections(2);
    const getLeaf = rs.fn(() => acquisition.promise);
    const getFull = rs.fn(async () => () => ({ provider: 'full' }));
    const federation = new ModuleFederation({
      name: 'sharing-tree-shaken-concurrency',
      shareStrategy: 'loaded-first',
      remotes: [],
      plugins: [selected.plugin],
      shared: {
        pkg: {
          version: '1.0.0',
          get: getFull,
          shareConfig: { singleton: true, requiredVersion: false },
          treeShaking: { mode: 'runtime-infer', get: getLeaf },
        },
      },
    });
    const pending = Promise.allSettled([
      federation.loadShare('pkg'),
      federation.loadShare('pkg'),
    ]);
    await selected.reached;
    const record = federation.shareScopeMap.default.pkg['1.0.0'];
    const leaf = record.treeShaking!;
    const leafLoading = leaf.loading;
    const fullLoading = record.loading;
    expect(leafLoading).toBeInstanceOf(Promise);
    expect(fullLoading).toBeNull();
    const failure = new Error('tree-shaken acquisition failed');
    acquisition.reject(failure);

    expect(await pending).toEqual([
      { status: 'rejected', reason: failure },
      { status: 'rejected', reason: failure },
    ]);
    await expect(federation.loadShare('pkg')).rejects.toBe(failure);
    expect(leaf.loading).toBe(leafLoading);
    expect(leaf.lib).toBeUndefined();
    expect(record.loading).toBe(fullLoading);
    expect(record.lib).toBeUndefined();
    expect(getLeaf).toHaveBeenCalledTimes(1);
    expect(getFull).not.toHaveBeenCalled();
  });

  it('characterizes loaded-first cached failure without silently selecting a new idle singleton provider', async () => {
    const failure = new Error('selected provider failed');
    const getV1 = rs.fn(async () => {
      throw failure;
    });
    const getV2 = rs.fn(async () => () => ({ provider: 'v2' }));
    const federation = host('loaded-first', true, getV1);

    await expect(federation.loadShare('pkg')).rejects.toBe(failure);
    const provider = federation.shareScopeMap.default.pkg['1.0.0'];
    const loading = provider.loading;
    await registerPeer(federation, getV2);

    await expect(federation.loadShare('pkg')).rejects.toBe(failure);
    expect(provider.loading).toBe(loading);
    expect(getV1).toHaveBeenCalledTimes(1);
    expect(getV2).not.toHaveBeenCalled();
  });

  it('characterizes loaded-first preference for higher pending v2 without changing the held v1 factory', async () => {
    const valueV1 = { provider: 'v1', state: { count: 1 } };
    const factoryV1 = () => valueV1;
    const selected = selections(2);
    const federation = host('loaded-first', true, async () => factoryV1, [
      selected.plugin,
    ]);
    const heldFactory = await federation.loadShare<SharedValue>('pkg');
    const heldValue = heldFactory && heldFactory();
    const acquisitionV2 = deferred<Factory>();
    const startedV2 = deferred<void>();
    const valueV2 = { provider: 'v2', state: { count: 2 } };
    const factoryV2 = () => valueV2;
    const getV2 = rs.fn(() => {
      startedV2.resolve();
      return acquisitionV2.promise;
    });
    const peer = await registerPeer(federation, getV2);
    const peerPending = peer.loadShare('pkg', {
      customShareInfo: {
        shareConfig: { singleton: false, requiredVersion: '^2.0.0' },
      },
    });
    await startedV2.promise;
    const later = federation.loadShare('pkg');
    await selected.reached;
    expect(getV2).toHaveBeenCalledTimes(1);

    acquisitionV2.resolve(factoryV2);

    expect(await peerPending).toBe(factoryV2);
    expect(await later).toBe(factoryV2);
    expect(heldFactory).toBe(factoryV1);
    expect(heldValue).toBe(valueV1);
    expect(heldFactory && heldFactory()).toBe(heldValue);
    expect(federation.shareScopeMap.default.pkg['1.0.0'].lib).toBe(factoryV1);
  });

  it.each<ShareStrategy>(['version-first', 'loaded-first'])(
    'preserves synchronous acquisition when an older async getter rejects (%s)',
    async (strategy) => {
      const acquisition = deferred<Factory>();
      const selected = selections(1);
      const value = { provider: 'v1', state: { count: 1 } };
      const factory = () => value;
      const get = rs
        .fn()
        .mockImplementationOnce(() => acquisition.promise)
        .mockReturnValue(factory);
      const federation = host(strategy, true, get, [selected.plugin]);
      const pending = federation.loadShare('pkg').catch((error) => error);
      await selected.reached;

      const synchronous = federation.loadShareSync<SharedValue>('pkg');
      const heldValue = synchronous();
      const failure = new Error('older async acquisition failed');
      acquisition.reject(failure);

      expect(await pending).toBe(failure);
      await expect(federation.loadShare('pkg')).resolves.toBe(synchronous);
      expect(synchronous).toBe(factory);
      expect(heldValue).toBe(value);
      expect(federation.shareScopeMap.default.pkg['1.0.0'].lib).toBe(factory);
      expect(federation.shareScopeMap.default.pkg['1.0.0'].loaded).toBe(true);
      expect(get).toHaveBeenCalledTimes(2);
    },
  );

  it.each<ShareStrategy>(['version-first', 'loaded-first'])(
    'enforces strict and non-singleton ranges without disturbing a pending request (%s)',
    async (strategy) => {
      const acquisition = deferred<Factory>();
      const selected = selections(1);
      const get = rs.fn(() => acquisition.promise);
      const federation = host(strategy, true, get, [selected.plugin]);
      const pending = federation.loadShare('pkg');
      await selected.reached;
      const provider = federation.shareScopeMap.default.pkg['1.0.0'];
      const loading = provider.loading;

      await expect(
        federation.loadShare('pkg', {
          customShareInfo: {
            shareConfig: {
              singleton: true,
              strictVersion: true,
              requiredVersion: '^2.0.0',
            },
          },
        }),
      ).rejects.toThrow('does not satisfy');
      await expect(
        federation.loadShare('pkg', {
          customShareInfo: {
            shareConfig: { singleton: false, requiredVersion: '^2.0.0' },
          },
        }),
      ).resolves.toBe(false);
      expect(provider.loading).toBe(loading);
      expect(get).toHaveBeenCalledTimes(1);

      const factory = () => ({ provider: 'v1', state: { count: 1 } });
      acquisition.resolve(factory);
      await expect(pending).resolves.toBe(factory);
      expect(provider.lib).toBe(factory);
    },
  );

  it.each([
    {
      boundary: 'scope',
      leftScope: 'default',
      rightScope: 'tenant',
      leftLayer: undefined,
      rightLayer: undefined,
    },
    {
      boundary: 'layer',
      leftScope: 'default',
      rightScope: 'default',
      leftLayer: 'server',
      rightLayer: 'client',
    },
  ])(
    'isolates failed and successful same-version providers by $boundary',
    async ({ leftScope, rightScope, leftLayer, rightLayer }) => {
      const acquisition = deferred<Factory>();
      const selected = selections(1);
      const getLeft = rs.fn(() => acquisition.promise);
      const valueRight = { provider: 'right', state: { count: 1 } };
      const factoryRight = () => valueRight;
      const getRight = rs.fn(async () => factoryRight);
      const federation = new ModuleFederation({
        name: 'sharing-isolation',
        shareStrategy: 'loaded-first',
        remotes: [],
        plugins: [selected.plugin],
        shared: {
          pkg: [
            {
              version: '1.0.0',
              scope: leftScope,
              get: getLeft,
              shareConfig: { requiredVersion: false, layer: leftLayer },
            },
            {
              version: '1.0.0',
              scope: rightScope,
              get: getRight,
              shareConfig: { requiredVersion: false, layer: rightLayer },
            },
          ],
        },
      });
      const leftRequest = {
        customShareInfo: {
          scope: [leftScope],
          shareConfig: { requiredVersion: false as const, layer: leftLayer },
        },
      };
      const rightRequest = {
        customShareInfo: {
          scope: [rightScope],
          shareConfig: { requiredVersion: false as const, layer: rightLayer },
        },
      };
      const left = federation
        .loadShare('pkg', leftRequest)
        .catch((error) => error);
      await selected.reached;
      const right = await federation.loadShare<SharedValue>(
        'pkg',
        rightRequest,
      );
      const failure = new Error('left acquisition failed');
      acquisition.reject(failure);

      expect(await left).toBe(failure);
      await expect(federation.loadShare('pkg', leftRequest)).rejects.toBe(
        failure,
      );
      await expect(federation.loadShare('pkg', rightRequest)).resolves.toBe(
        right,
      );
      expect(right).toBe(factoryRight);
      expect(right && right()).toBe(valueRight);
      expect(getLeft).toHaveBeenCalledTimes(1);
      expect(getRight).toHaveBeenCalledTimes(1);
      const leftRecord = getSharedVersions(
        federation.shareScopeMap[leftScope],
        'pkg',
        leftLayer,
      )!['1.0.0'];
      const rightRecord = getSharedVersions(
        federation.shareScopeMap[rightScope],
        'pkg',
        rightLayer,
      )!['1.0.0'];
      expect(leftRecord).not.toBe(rightRecord);
      expect(leftRecord.lib).toBeUndefined();
      expect(rightRecord.lib).toBe(factoryRight);
    },
  );
});
