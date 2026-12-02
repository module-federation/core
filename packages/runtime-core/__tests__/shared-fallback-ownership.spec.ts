import { describe, expect, it, rs } from '@rstest/core';
import { ModuleFederation } from '../src/core';
import type { SharedGetter, ShareStrategy } from '../src/type';

type Value = { provider: string; state: { count: number } };
type Factory = () => Value;

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

const policies = [
  { strategy: 'version-first', treeShaken: false },
  { strategy: 'loaded-first', treeShaken: false },
  { strategy: 'version-first', treeShaken: true },
  { strategy: 'loaded-first', treeShaken: true },
] satisfies Array<{ strategy: ShareStrategy; treeShaken: boolean }>;

describe.each(policies)(
  'local fallback ownership: $strategy, treeShaken=$treeShaken',
  ({ strategy, treeShaken }) => {
    const share = (
      version: string,
      get: SharedGetter,
      getUnusedFull: SharedGetter,
    ) => ({
      version,
      get: treeShaken ? getUnusedFull : get,
      shareConfig: { singleton: false, requiredVersion: '^2.0.0' },
      treeShaking: treeShaken
        ? { mode: 'runtime-infer' as const, get }
        : undefined,
    });

    it.each([
      { peerState: 'loaded', outcome: 'success' },
      { peerState: 'loaded', outcome: 'failure' },
      { peerState: 'pending', outcome: 'success' },
      { peerState: 'pending', outcome: 'failure' },
    ] as const)(
      'preserves the $peerState compatible provider after fallback $outcome',
      async ({ peerState, outcome }) => {
        const fallbackStarted = deferred<void>();
        const fallbackAcquisition = deferred<Factory>();
        const peerStarted = deferred<void>();
        const peerAcquisition = deferred<Factory>();
        const laterPeerSelected = deferred<void>();
        let peerSelections = 0;
        const getFallback = rs.fn(() => {
          fallbackStarted.resolve();
          return fallbackAcquisition.promise;
        });
        const getPeer = rs.fn(() => {
          peerStarted.resolve();
          return peerAcquisition.promise;
        });
        const getUnusedFull = rs.fn(async () => () => ({ provider: 'full' }));
        const host = new ModuleFederation({
          name: 'local-fallback-host',
          shareStrategy: strategy,
          remotes: [],
          shared: { pkg: share('1.0.0', getFallback, getUnusedFull) },
        });

        // No registered version satisfies ^2. Plain loadShare must acquire
        // the local fallback; customShareInfo would instead return false.
        const fallback = Promise.allSettled([host.loadShare<Value>('pkg')]);
        await fallbackStarted.promise;
        const fallbackRecord = host.shareScopeMap.default.pkg['1.0.0'];
        const fallbackTarget = treeShaken
          ? fallbackRecord.treeShaking!
          : fallbackRecord;
        const fallbackLoading = fallbackTarget.loading;
        expect(fallbackLoading).toBeInstanceOf(Promise);

        const peer = new ModuleFederation({
          name: 'compatible-peer',
          shareStrategy: strategy,
          remotes: [],
          plugins: [
            {
              name: 'observe-peer-selection',
              resolveShare(args) {
                if (++peerSelections === 2) laterPeerSelected.resolve();
                return args;
              },
            },
          ],
          shared: { pkg: share('2.0.0', getPeer, getUnusedFull) },
        });
        peer.initShareScopeMap('default', host.shareScopeMap.default);
        await Promise.all(peer.initializeSharing('default'));
        const firstPeer = peer.loadShare<Value>('pkg');
        await peerStarted.promise;
        const peerRecord = peer.shareScopeMap.default.pkg['2.0.0'];
        const peerTarget = treeShaken ? peerRecord.treeShaking! : peerRecord;
        const peerLoading = peerTarget.loading;
        const valueV2 = { provider: 'v2', state: { count: 2 } };
        const factoryV2 = () => valueV2;
        let heldFactory: false | (() => Value | undefined) | undefined;
        let heldValue: false | Value | undefined;
        if (peerState === 'loaded') {
          peerAcquisition.resolve(factoryV2);
          heldFactory = await firstPeer;
          heldValue = heldFactory && heldFactory();
          expect(heldFactory).toBe(factoryV2);
          expect(heldValue).toBe(valueV2);
        }
        expect(peerRecord.from).toBe(peer.name);

        const valueV1 = { provider: 'v1', state: { count: 1 } };
        const factoryV1 = () => valueV1;
        const failure = new Error('local fallback failed');
        if (outcome === 'success') fallbackAcquisition.resolve(factoryV1);
        else fallbackAcquisition.reject(failure);
        const [fallbackResult] = await fallback;
        if (outcome === 'success') {
          expect(fallbackResult.status).toBe('fulfilled');
          if (fallbackResult.status === 'fulfilled') {
            expect(fallbackResult.value).toBe(factoryV1);
          }
        } else {
          expect(fallbackResult.status).toBe('rejected');
          if (fallbackResult.status === 'rejected') {
            expect(fallbackResult.reason).toBe(failure);
          }
        }

        expect
          .soft(peerTarget.lib)
          .toBe(peerState === 'loaded' ? factoryV2 : undefined);
        expect.soft(Boolean(peerTarget.loaded)).toBe(peerState === 'loaded');
        expect.soft(peerTarget.loading).toBe(peerLoading);
        expect.soft(peerRecord.from).toBe(peer.name);
        expect.soft(fallbackTarget.loading).toBe(fallbackLoading);

        // Observe this request before settling the peer. A wrong cached
        // fallback must not be hidden by v2 completing in the meantime.
        const laterPeer = peer.loadShare<Value>('pkg');
        await laterPeerSelected.promise;
        if (peerState === 'pending') peerAcquisition.resolve(factoryV2);
        expect.soft(await firstPeer).toBe(factoryV2);
        expect.soft(await laterPeer).toBe(factoryV2);
        expect.soft(peerTarget.lib).toBe(factoryV2);
        if (peerState === 'loaded') {
          expect(heldFactory && heldFactory()).toBe(heldValue);
        }
        expect(getFallback).toHaveBeenCalledTimes(1);
        expect(getPeer).toHaveBeenCalledTimes(1);
        expect(getUnusedFull).not.toHaveBeenCalled();
        if (treeShaken) {
          expect(peerRecord.lib).toBeUndefined();
          expect(peerRecord.loading).toBeNull();
          expect(fallbackRecord.lib).toBeUndefined();
          expect(fallbackRecord.loading).toBeNull();
        }
      },
    );

    it('keeps the published fallback available to a later matching consumer', async () => {
      const started = deferred<void>();
      const acquisition = deferred<Factory>();
      const get = rs.fn(() => {
        started.resolve();
        return acquisition.promise;
      });
      const getUnusedFull = rs.fn(async () => () => ({ provider: 'full' }));
      const host = new ModuleFederation({
        name: 'local-fallback-only',
        shareStrategy: strategy,
        remotes: [],
        shared: { pkg: share('1.0.0', get, getUnusedFull) },
      });
      const fallback = host.loadShare<Value>('pkg');
      await started.promise;
      const value = { provider: 'local', state: { count: 1 } };
      const factory = () => value;
      acquisition.resolve(factory);
      expect(await fallback).toBe(factory);

      const matching = await host.loadShare<Value>('pkg', {
        customShareInfo: {
          shareConfig: { singleton: false, requiredVersion: '^1.0.0' },
        },
      });
      expect(matching).toBe(factory);
      expect(matching && matching()).toBe(value);
      const record = host.shareScopeMap.default.pkg['1.0.0'];
      const target = treeShaken ? record.treeShaking! : record;
      expect(target.lib).toBe(factory);
      expect(target.loaded).toBe(true);
      expect(get).toHaveBeenCalledTimes(1);
      expect(getUnusedFull).not.toHaveBeenCalled();
    });

    it('publishes a completed fallback to each owning scope', async () => {
      const factory = () => ({ provider: 'local', state: { count: 1 } });
      const get = rs.fn(async () => factory);
      const getUnusedFull = rs.fn(async () => () => ({ provider: 'full' }));
      let firstSelection = true;
      const host = new ModuleFederation({
        name: 'fallback-across-scopes',
        shareStrategy: strategy,
        remotes: [],
        plugins: [
          {
            name: 'force-first-local-fallback',
            resolveShare(args) {
              if (firstSelection) {
                firstSelection = false;
                args.resolver = () => undefined;
              }
              return args;
            },
          },
        ],
        shared: {
          pkg: {
            ...share('1.0.0', get, getUnusedFull),
            scope: ['default', 'secondary'],
            shareConfig: { singleton: false, requiredVersion: '^1.0.0' },
          },
        },
      });

      expect(await host.loadShare('pkg')).toBe(factory);
      for (const scope of ['default', 'secondary']) {
        const record = host.shareScopeMap[scope].pkg['1.0.0'];
        const target = treeShaken ? record.treeShaking! : record;
        expect(target.lib).toBe(factory);
        expect(target.loaded).toBe(true);
        const options = { customShareInfo: { scope: [scope] } };
        expect(
          treeShaken
            ? await host.loadShare('pkg', options)
            : host.loadShareSync('pkg', options),
        ).toBe(factory);
      }
      expect(get).toHaveBeenCalledTimes(1);
      expect(getUnusedFull).not.toHaveBeenCalled();
    });
  },
);

it('makes a completed fallback available to the next synchronous load', async () => {
  const factory = () => 42;
  const get = rs.fn(async () => factory);
  let skipFirstResolution = true;
  const host = new ModuleFederation({
    name: 'sync-after-local-fallback',
    remotes: [],
    plugins: [
      {
        name: 'force-first-local-fallback',
        resolveShare(args) {
          if (skipFirstResolution) {
            skipFirstResolution = false;
            args.resolver = () => undefined;
          }
          return args;
        },
      },
    ],
    shared: { pkg: { version: '1.0.0', get } },
  });

  expect(await host.loadShare('pkg')).toBe(factory);
  expect(host.loadShareSync('pkg')).toBe(factory);
  expect(get).toHaveBeenCalledTimes(1);
});

it.each<ShareStrategy>(['version-first', 'loaded-first'])(
  'keeps a synchronous factory when the older local fallback completes (%s)',
  async (strategy) => {
    const started = deferred<void>();
    const acquisition = deferred<Factory>();
    const synchronousFactory = () => ({
      provider: 'synchronous',
      state: { count: 2 },
    });
    const get = rs
      .fn()
      .mockImplementationOnce(() => {
        started.resolve();
        return acquisition.promise;
      })
      .mockReturnValue(synchronousFactory);
    let firstSelection = true;
    const host = new ModuleFederation({
      name: 'synchronous-during-fallback',
      shareStrategy: strategy,
      remotes: [],
      plugins: [
        {
          name: 'force-first-local-fallback',
          resolveShare(args) {
            if (firstSelection) {
              firstSelection = false;
              args.resolver = () => undefined;
            }
            return args;
          },
        },
      ],
      shared: {
        pkg: {
          version: '1.0.0',
          get,
          shareConfig: { singleton: false, requiredVersion: '^1.0.0' },
        },
      },
    });

    const original = host.loadShare('pkg');
    await started.promise;
    expect(host.loadShareSync('pkg')).toBe(synchronousFactory);
    const originalFactory = () => ({
      provider: 'original',
      state: { count: 1 },
    });
    acquisition.resolve(originalFactory);
    expect(await original).toBe(originalFactory);
    expect(await host.loadShare('pkg')).toBe(synchronousFactory);
    const record = host.shareScopeMap.default.pkg['1.0.0'];
    expect(record.lib).toBe(synchronousFactory);
    expect(record.loaded).toBe(true);
    expect(get).toHaveBeenCalledTimes(2);
  },
);
