/**
 * Exercise public ModuleFederation sharing behavior with controlled barriers.
 * Factory acquisition and consumer execution are separate stages.
 * Named current-policy characterizations document today's behavior.
 * Intentional retry or negotiation changes must replace those expectations
 * with explicit tests for the new policy and its concurrency guarantees.
 */
import { describe, expect, it, rs } from '@rstest/core';
import { TreeShakingStatus } from '@module-federation/sdk';
import { ModuleFederation } from '../src';
import { getSharedVersions } from '../src/utils/share';
import type {
  ModuleFederationRuntimePlugin,
  Shared,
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
  plugins: ModuleFederationRuntimePlugin[] = [],
) {
  const peer = new ModuleFederation({
    name: 'sharing-concurrency-peer',
    shareStrategy: consumer.options.shareStrategy,
    remotes: [],
    plugins,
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

describe('shared acquisition callback boundaries', () => {
  it.each(['registered', 'local'] as const)(
    'preserves callback mutations while acquiring a %s share',
    async (mode) => {
      const acquisition = deferred<Factory>();
      const entered = deferred<void>();
      let selected!: Shared;
      let receivedSelected = false;
      let observedSelected: Shared | undefined;
      let resolutions = 0;
      const federation = new ModuleFederation({
        name: 'before-get',
        shared: {
          pkg: {
            version: '1.0.0',
            shareConfig: { requiredVersion: false },
            get: function (this: unknown) {
              receivedSelected = this === selected;
              federation.options.name = 'renamed-during-get';
              entered.resolve();
              return acquisition.promise;
            },
          },
        },
        plugins: [
          {
            name: 'observe-acquisition-callbacks',
            beforeLoadShare(args) {
              selected = { ...args.shareInfo, useIn: [] };
              if (mode === 'registered') {
                federation.shareScopeMap.default.pkg['1.0.0'] = selected;
              }
              return { ...args, shareInfo: selected };
            },
            resolveShare(args) {
              if (++resolutions === 1 && mode === 'local') {
                return { ...args, resolver: () => undefined };
              }
              return args;
            },
            afterLoadShare(args) {
              observedSelected = args.selectedShared;
            },
          },
        ],
      });

      const pending = federation.loadShare<SharedValue>('pkg');
      await entered.promise;
      expect(receivedSelected).toBe(true);
      const registered = federation.shareScopeMap.default.pkg['1.0.0'];
      expect(registered.from).toBe('renamed-during-get');
      expect(registered.loading).toBeInstanceOf(Promise);

      // A replacement made by a callback owns its own state. Completing the
      // pending getter must only update the original registration.
      const replacement = { ...registered, from: 'replacement', useIn: [] };
      if (mode === 'local') {
        federation.shareScopeMap.default.pkg['1.0.0'] = replacement;
      }
      federation.options.name = 'renamed-while-loading';
      const factory = () => ({ provider: 'selected', state: { count: 1 } });
      acquisition.resolve(factory);

      expect(await pending).toBe(factory);
      expect(selected.useIn).toEqual(['renamed-while-loading']);
      expect(selected.lib).toBe(factory);
      expect(selected.loaded).toBe(true);
      expect(observedSelected).toBe(selected);
      if (mode === 'local') {
        expect(resolutions).toBe(1);
        expect(federation.shareScopeMap.default.pkg['1.0.0']).toBe(replacement);
        expect(registered.lib).toBe(factory);
        expect(registered.loaded).toBe(true);
        expect(replacement.lib).toBeFalsy();
        expect(replacement.loaded).toBeFalsy();
        expect(replacement.from).toBe('replacement');
      } else {
        expect(resolutions).toBe(1);
        expect(federation.shareScopeMap.default.pkg['1.0.0']).toBe(selected);
      }
    },
  );
});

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
        expect(consumer.shareScopeMap.default.pkg['1.0.0']).toBe(record);
        expect(get).toHaveBeenCalledTimes(1);
        expect(record.loading).toBeInstanceOf(Promise);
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

  it.each(['success', 'failure'] as const)(
    'keeps a replacement acquisition pending after the old acquisition settles with %s',
    async (outcome) => {
      const originalAcquisition = deferred<Factory>();
      const replacementAcquisition = deferred<Factory>();
      const originalStarted = deferred<void>();
      const replacementStarted = deferred<void>();
      const replacementSelected = selections(2);
      const originalFactory = () => ({
        provider: 'original',
        state: { count: 1 },
      });
      const replacementFactory = () => ({
        provider: 'replacement',
        state: { count: 2 },
      });
      const getOriginal = rs.fn(() => {
        originalStarted.resolve();
        return originalAcquisition.promise;
      });
      const getReplacement = rs.fn(() => {
        replacementStarted.resolve();
        return replacementAcquisition.promise;
      });
      const federation = host('version-first', true, getOriginal);
      const original = Promise.allSettled([federation.loadShare('pkg')]);
      await originalStarted.promise;
      const originalRecord = federation.shareScopeMap.default.pkg['1.0.0'];
      const peer = await registerPeer(federation, getReplacement, '1.0.0', [
        replacementSelected.plugin,
      ]);
      const firstReplacement = peer.loadShare('pkg');
      await replacementStarted.promise;
      const replacementRecord = peer.shareScopeMap.default.pkg['1.0.0'];
      const replacementLoading = replacementRecord.loading;
      expect(replacementRecord).not.toBe(originalRecord);
      const failure = new Error('old acquisition failed');

      if (outcome === 'success') originalAcquisition.resolve(originalFactory);
      else originalAcquisition.reject(failure);

      const [result] = await original;
      if (outcome === 'success') {
        expect(result.status).toBe('fulfilled');
        if (result.status === 'fulfilled')
          expect(result.value).toBe(originalFactory);
      } else {
        expect(result.status).toBe('rejected');
        if (result.status === 'rejected') expect(result.reason).toBe(failure);
      }
      expect(peer.shareScopeMap.default.pkg['1.0.0']).toBe(replacementRecord);
      expect(replacementRecord.loading).toBe(replacementLoading);
      expect(replacementRecord.loaded).toBeFalsy();
      expect(replacementRecord.lib).toBeUndefined();

      const secondReplacement = peer.loadShare('pkg');
      await replacementSelected.reached;
      expect(getReplacement).toHaveBeenCalledTimes(1);
      replacementAcquisition.resolve(replacementFactory);
      expect(await firstReplacement).toBe(replacementFactory);
      expect(await secondReplacement).toBe(replacementFactory);
      expect(replacementRecord.lib).toBe(replacementFactory);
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
      const pending = Promise.allSettled([federation.loadShare('pkg')]);
      await selected.reached;

      const synchronous = federation.loadShareSync<SharedValue>('pkg');
      const heldValue = synchronous();
      const failure = new Error('older async acquisition failed');
      acquisition.reject(failure);

      const [result] = await pending;
      expect(result.status).toBe('rejected');
      if (result.status === 'rejected') expect(result.reason).toBe(failure);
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
      const left = Promise.allSettled([
        federation.loadShare('pkg', leftRequest),
      ]);
      await selected.reached;
      const right = await federation.loadShare<SharedValue>(
        'pkg',
        rightRequest,
      );
      const failure = new Error('left acquisition failed');
      acquisition.reject(failure);

      const [result] = await left;
      expect(result.status).toBe('rejected');
      if (result.status === 'rejected') expect(result.reason).toBe(failure);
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

describe.each<ShareStrategy>(['version-first', 'loaded-first'])(
  'sharing boundaries: %s',
  (strategy) => {
    it.each([
      { first: 'full', failed: 'full' },
      { first: 'full', failed: 'leaf' },
      { first: 'leaf', failed: 'full' },
      { first: 'leaf', failed: 'leaf' },
    ] as const)(
      'keeps full and tree-shaken acquisitions independent when $first starts first and $failed fails',
      async ({ first, failed }) => {
        const full = deferred<Factory>();
        const leaf = deferred<Factory>();
        const firstStarted = deferred<void>();
        const selected = selections(4);
        const getFull = rs.fn(() => {
          firstStarted.resolve();
          return full.promise;
        });
        const getLeaf = rs.fn(() => {
          firstStarted.resolve();
          return leaf.promise;
        });
        const federation = new ModuleFederation({
          name: 'sharing-full-leaf-concurrency',
          shareStrategy: strategy,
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
        const request = (variant: 'full' | 'leaf') =>
          federation.loadShare<SharedValue>(
            'pkg',
            variant === 'full'
              ? {
                  customShareInfo: {
                    treeShaking: {
                      mode: 'runtime-infer',
                      status: TreeShakingStatus.NO_USE,
                    },
                  },
                }
              : undefined,
          );
        const results: Record<
          'full' | 'leaf',
          Promise<PromiseSettledResult<unknown>>[]
        > = { full: [], leaf: [] };
        const capture = (variant: 'full' | 'leaf') => {
          results[variant].push(
            Promise.allSettled([request(variant)]).then(([result]) => result),
          );
        };
        capture(first);
        await firstStarted.promise;
        capture(first === 'full' ? 'leaf' : 'full');
        capture('full');
        capture('leaf');
        await selected.reached;
        const record = federation.shareScopeMap.default.pkg['1.0.0'];
        expect(getFull).toHaveBeenCalledTimes(1);
        expect(getLeaf).toHaveBeenCalledTimes(1);
        expect(record.loading).toBeInstanceOf(Promise);
        expect(record.treeShaking!.loading).toBeInstanceOf(Promise);
        expect(record.loading).not.toBe(record.treeShaking!.loading);

        const successful = failed === 'full' ? 'leaf' : 'full';
        const value = { provider: successful, state: { count: 1 } };
        const factory = () => value;
        (successful === 'full' ? full : leaf).resolve(factory);
        for (const result of await Promise.all(results[successful])) {
          expect(result.status).toBe('fulfilled');
          if (result.status === 'fulfilled') expect(result.value).toBe(factory);
        }
        const heldFactory = await request(successful);
        expect(heldFactory).toBe(factory);
        const heldValue = heldFactory && heldFactory();
        expect(heldValue).toBe(value);
        value.state.count++;

        const failure = new Error('other shared variant failed');
        (failed === 'full' ? full : leaf).reject(failure);
        for (const result of await Promise.all(results[failed])) {
          expect(result.status).toBe('rejected');
          if (result.status === 'rejected') expect(result.reason).toBe(failure);
        }
        await expect(request(failed)).rejects.toBe(failure);
        await expect(request(successful)).resolves.toBe(factory);
        expect(heldFactory && heldFactory()).toBe(heldValue);
        expect(value.state.count).toBe(2);
        expect(record.lib).toBe(successful === 'full' ? factory : undefined);
        expect(record.treeShaking!.lib).toBe(
          successful === 'leaf' ? factory : undefined,
        );
        expect(getFull).toHaveBeenCalledTimes(1);
        expect(getLeaf).toHaveBeenCalledTimes(1);
      },
    );

    it.each(['success', 'failure'] as const)(
      'pins an unlayered acquisition when an exact-layer provider appears before %s',
      async (outcome) => {
        const acquisition = deferred<Factory>();
        const selected = selections(2);
        const getGeneric = rs.fn(() => acquisition.promise);
        const genericFactory = () => ({
          provider: 'generic',
          state: { count: 1 },
        });
        const exactValue = { provider: 'server', state: { count: 1 } };
        const exactFactory = () => exactValue;
        const getExact = rs.fn(async () => exactFactory);
        const federation = host(strategy, true, getGeneric, [selected.plugin]);
        const request = (layer?: string) =>
          federation.loadShare<SharedValue>('pkg', {
            customShareInfo: {
              shareConfig: { layer, singleton: true, requiredVersion: false },
            },
          });
        const pending = Promise.allSettled([request(), request('server')]);
        await selected.reached;
        const genericRecord = getSharedVersions(
          federation.shareScopeMap.default,
          'pkg',
        )!['1.0.0'];
        expect(getGeneric).toHaveBeenCalledTimes(1);
        federation.initOptions({
          name: federation.name,
          remotes: [],
          shareStrategy: strategy,
          shared: {
            pkg: {
              version: '1.0.0',
              get: getExact,
              shareConfig: {
                layer: 'server',
                singleton: true,
                requiredVersion: false,
              },
            },
          },
        });
        const acquiredExact = await request('server');
        const heldExact = acquiredExact && acquiredExact();
        const exactRecord = getSharedVersions(
          federation.shareScopeMap.default,
          'pkg',
          'server',
        )!['1.0.0'];
        expect(acquiredExact).toBe(exactFactory);
        expect(exactRecord).not.toBe(genericRecord);
        const failure = new Error('unlayered acquisition failed');

        if (outcome === 'success') acquisition.resolve(genericFactory);
        else acquisition.reject(failure);

        for (const result of await pending) {
          if (outcome === 'success') {
            expect(result.status).toBe('fulfilled');
            if (result.status === 'fulfilled')
              expect(result.value).toBe(genericFactory);
          } else {
            expect(result.status).toBe('rejected');
            if (result.status === 'rejected')
              expect(result.reason).toBe(failure);
          }
        }
        await expect(request('server')).resolves.toBe(exactFactory);
        if (outcome === 'success')
          await expect(request()).resolves.toBe(genericFactory);
        else await expect(request()).rejects.toBe(failure);
        expect(exactRecord.lib).toBe(exactFactory);
        expect(acquiredExact && acquiredExact()).toBe(heldExact);
        expect(heldExact).toBe(exactValue);
        expect(getGeneric).toHaveBeenCalledTimes(1);
        expect(getExact).toHaveBeenCalledTimes(1);
      },
    );

    it('isolates a caller-local hook rejection after another caller succeeds', async () => {
      const hookEntered = deferred<void>();
      const releaseHook = deferred<void>();
      const failure = new Error('one caller hook failed');
      let calls = 0;
      const value = { provider: 'retained', state: { count: 1 } };
      const factory = () => value;
      const get = rs.fn(async () => factory);
      const federation = host(strategy, true, get, [
        {
          name: 'delay-first-caller',
          async beforeLoadShare(args) {
            if (++calls === 1) {
              hookEntered.resolve();
              await releaseHook.promise;
              throw failure;
            }
            return args;
          },
        },
      ]);
      const pending = Promise.allSettled([federation.loadShare('pkg')]);
      await hookEntered.promise;
      const acquired = await federation.loadShare<SharedValue>('pkg');
      expect(acquired).toBe(factory);
      const held = acquired && acquired();
      const record = federation.shareScopeMap.default.pkg['1.0.0'];
      const loading = record.loading;
      releaseHook.resolve();

      const [result] = await pending;
      expect(result.status).toBe('rejected');
      if (result.status === 'rejected') expect(result.reason).toBe(failure);
      expect(record.lib).toBe(factory);
      expect(record.loaded).toBe(true);
      expect(record.loading).toBe(loading);
      await expect(federation.loadShare('pkg')).resolves.toBe(factory);
      expect(acquired && acquired()).toBe(held);
      expect(held).toBe(value);
      expect(get).toHaveBeenCalledTimes(1);
      expect(record.useIn).toContain(federation.name);
    });

    it.each([false, true])(
      'isolates requested ranges across an async hook when v2 finishes first=%s',
      async (higherFirst) => {
        const hookEntered = deferred<void>();
        const releaseHook = deferred<void>();
        const lowAcquisition = deferred<Factory>();
        const highAcquisition = deferred<Factory>();
        const highStarted = deferred<void>();
        const selected = selections(2);
        const getLow = rs.fn(() => lowAcquisition.promise);
        const getHigh = rs.fn(() => {
          highStarted.resolve();
          return highAcquisition.promise;
        });
        const contexts: string[] = [];
        const federation = new ModuleFederation({
          name: 'sharing-request-isolation',
          remotes: [],
          shareStrategy: strategy,
          plugins: [
            {
              name: 'delay-lower-range-request',
              async beforeLoadShare(args) {
                if (args.loadContext?.moduleId === 'low') {
                  hookEntered.resolve();
                  await releaseHook.promise;
                }
                return args;
              },
              afterLoadShare(args) {
                contexts.push(String(args.loadContext?.moduleId));
              },
            },
            selected.plugin,
          ],
          shared: {
            pkg: [
              {
                version: '1.0.0',
                get: getLow,
                shareConfig: { singleton: false, requiredVersion: false },
              },
              {
                version: '2.0.0',
                get: getHigh,
                shareConfig: { singleton: false, requiredVersion: false },
              },
            ],
          },
        });
        const lowOptions = {
          context: { moduleId: 'low' },
          customShareInfo: {
            shareConfig: { singleton: false, requiredVersion: '^1.0.0' },
          },
        };
        const highOptions = {
          context: { moduleId: 'high' },
          customShareInfo: {
            shareConfig: { singleton: false, requiredVersion: '^2.0.0' },
          },
        };
        const low = federation.loadShare('pkg', lowOptions);
        await hookEntered.promise;
        const high = federation.loadShare('pkg', highOptions);
        await highStarted.promise;
        expect(getLow).not.toHaveBeenCalled();
        releaseHook.resolve();
        await selected.reached;
        const factoryLow = () => ({ provider: 'low', state: { count: 1 } });
        const factoryHigh = () => ({ provider: 'high', state: { count: 2 } });

        if (higherFirst) {
          highAcquisition.resolve(factoryHigh);
          expect(await high).toBe(factoryHigh);
          lowAcquisition.resolve(factoryLow);
        } else {
          lowAcquisition.resolve(factoryLow);
          expect(await low).toBe(factoryLow);
          highAcquisition.resolve(factoryHigh);
        }

        expect(await low).toBe(factoryLow);
        expect(await high).toBe(factoryHigh);
        expect(getLow).toHaveBeenCalledTimes(1);
        expect(getHigh).toHaveBeenCalledTimes(1);
        expect(lowOptions.customShareInfo.shareConfig.requiredVersion).toBe(
          '^1.0.0',
        );
        expect(highOptions.customShareInfo.shareConfig.requiredVersion).toBe(
          '^2.0.0',
        );
        expect(
          federation.options.shared.pkg.map(
            (s) => s.shareConfig.requiredVersion,
          ),
        ).toEqual([false, false]);
        expect(contexts.sort()).toEqual(['high', 'low']);
      },
    );
  },
);
