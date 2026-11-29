import { describe, it, expect, rs } from '@rstest/core';
import { ModuleFederation, Module } from '../src/index';
import type { ModuleFederationRuntimePlugin } from '../src/type/plugin';

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

describe('ModuleFederation', () => {
  it('should initialize with provided arguments', () => {
    const GM = new ModuleFederation({
      name: '@federation/instance',
      version: '1.0.1',
      remotes: [],
    });
  });

  it('caches shared factories returned by synchronous getters', () => {
    const factory = () => ({ value: 'shared' });
    const getShared = rs.fn(() => factory);
    const federation = new ModuleFederation({
      name: '@federation/sync-shared-cache',
      remotes: [],
      shared: {
        'sync-shared': {
          version: '1.0.0',
          get: getShared,
        },
      },
    });

    const firstFactory = federation.loadShareSync('sync-shared');
    const secondFactory = federation.loadShareSync('sync-shared');

    expect(firstFactory).toBe(factory);
    expect(secondFactory).toBe(factory);
    expect(getShared).toHaveBeenCalledTimes(1);
    expect(federation.shareScopeMap.default['sync-shared']['1.0.0'].lib).toBe(
      factory,
    );
  });

  describe('shared provider load retry', () => {
    it.each([false, true])(
      'retries a rejected provider and deduplicates concurrent attempts (tree shaking: %s)',
      async (treeShaking) => {
        const factory = () => ({ value: 'shared' });
        const firstAttempt = deferred<typeof factory>();
        const retryAttempt = deferred<typeof factory>();
        const firstStarted = deferred<void>();
        const retryStarted = deferred<void>();
        const getShared = rs
          .fn()
          .mockImplementationOnce(() => {
            firstStarted.resolve();
            return firstAttempt.promise;
          })
          .mockImplementation(() => {
            retryStarted.resolve();
            return retryAttempt.promise;
          });
        const getUnselected = rs.fn(() => () => ({ value: 'unselected' }));
        const federation = new ModuleFederation({
          name: '@federation/shared-retry',
          remotes: [],
          shared: {
            shared: {
              version: '1.0.0',
              get: treeShaking ? getUnselected : getShared,
              ...(treeShaking && {
                treeShaking: { mode: 'runtime-infer', get: getShared },
              }),
            },
          },
        });
        const failures = Promise.allSettled([
          federation.loadShare('shared'),
          federation.loadShare('shared'),
        ]);
        await firstStarted.promise;
        const provider = federation.shareScopeMap.default.shared['1.0.0'];
        const target = treeShaking ? provider.treeShaking! : provider;
        const loadError = new Error('transient shared-provider failure');

        firstAttempt.reject(loadError);

        expect(await failures).toEqual([
          { status: 'rejected', reason: loadError },
          { status: 'rejected', reason: loadError },
        ]);
        expect(getShared).toHaveBeenCalledTimes(1);
        expect(target.loading).toBeNull();
        expect(target.loaded).toBeFalsy();
        expect(target.lib).toBeFalsy();

        const retries = Promise.all([
          federation.loadShare('shared'),
          federation.loadShare('shared'),
        ]);
        await retryStarted.promise;
        const inFlight = target.loading;
        retryAttempt.resolve(factory);

        expect(await retries).toEqual([factory, factory]);
        expect(await federation.loadShare('shared')).toBe(factory);
        expect(getShared).toHaveBeenCalledTimes(2);
        expect(getUnselected).not.toHaveBeenCalled();
        expect(federation.shareScopeMap.default.shared['1.0.0']).toBe(provider);
        expect(target.loading).toBe(inFlight);
        expect(target.loaded).toBe(true);
        expect(target.lib).toBe(factory);
      },
    );

    it('retries a provider whose getter threw synchronously', async () => {
      const factory = () => ({ value: 'shared' });
      const loadError = new Error('synchronous provider failure');
      const getShared = rs
        .fn()
        .mockImplementationOnce(() => {
          throw loadError;
        })
        .mockReturnValue(factory);
      const federation = new ModuleFederation({
        name: '@federation/shared-sync-getter-retry',
        remotes: [],
        shared: { shared: { version: '1.0.0', get: getShared } },
      });

      await expect(federation.loadShare('shared')).rejects.toBe(loadError);
      await expect(federation.loadShare('shared')).resolves.toBe(factory);
      expect(getShared).toHaveBeenCalledTimes(2);
    });

    it('clears a failed fallback load from each registered scope', async () => {
      const factory = () => ({ value: 'shared' });
      const loadError = new Error('fallback provider failure');
      const getShared = rs
        .fn()
        .mockRejectedValueOnce(loadError)
        .mockResolvedValue(factory);
      const federation = new ModuleFederation({
        name: '@federation/shared-fallback-retry',
        remotes: [],
        shared: {
          shared: {
            version: '1.0.0',
            scope: ['default', 'secondary'],
            get: getShared,
            // No registered version matches, so the first call loads locally.
            shareConfig: { requiredVersion: '^2.0.0' },
          },
        },
      });

      await expect(federation.loadShare('shared')).rejects.toBe(loadError);
      for (const scope of ['default', 'secondary']) {
        expect(
          federation.shareScopeMap[scope].shared['1.0.0'].loading,
        ).toBeNull();
      }

      // A matching consumer must not inherit the fallback's rejected promise.
      await expect(
        federation.loadShare('shared', {
          customShareInfo: {
            scope: ['secondary'],
            shareConfig: { requiredVersion: '^1.0.0' },
          },
        }),
      ).resolves.toBe(factory);
      expect(getShared).toHaveBeenCalledTimes(2);
    });

    it('does not let an older rejection clear a newer provider load', async () => {
      const factory = () => ({ value: 'shared' });
      const firstAttempt = deferred<typeof factory>();
      const retryAttempt = deferred<typeof factory>();
      const firstStarted = deferred<void>();
      const retryStarted = deferred<void>();
      const getShared = rs
        .fn()
        .mockImplementationOnce(() => {
          firstStarted.resolve();
          return firstAttempt.promise;
        })
        .mockImplementation(() => {
          retryStarted.resolve();
          return retryAttempt.promise;
        });
      const federation = new ModuleFederation({
        name: '@federation/shared-retry-ownership',
        remotes: [],
        shared: { shared: { version: '1.0.0', get: getShared } },
      });
      const first = federation.loadShare('shared').catch((error) => error);
      await firstStarted.promise;
      const provider = federation.shareScopeMap.default.shared['1.0.0'];

      // A plugin can invalidate an in-flight provider before its old load settles.
      provider.loading = null;
      const retry = federation.loadShare('shared');
      await retryStarted.promise;
      const newerLoading = provider.loading;
      const loadError = new Error('older provider request failed');
      firstAttempt.reject(loadError);

      expect(await first).toBe(loadError);
      expect(provider.loading).toBe(newerLoading);
      const concurrentRetry = federation.loadShare('shared');
      retryAttempt.resolve(factory);

      expect(await Promise.all([retry, concurrentRetry])).toEqual([
        factory,
        factory,
      ]);
      expect(getShared).toHaveBeenCalledTimes(2);
    });

    it('keeps a synchronous success when an older async provider load rejects', async () => {
      const factory = () => ({ value: 'shared' });
      const firstAttempt = deferred<typeof factory>();
      const started = deferred<void>();
      const getShared = rs
        .fn()
        .mockImplementationOnce(() => {
          started.resolve();
          return firstAttempt.promise;
        })
        .mockReturnValue(factory);
      const federation = new ModuleFederation({
        name: '@federation/shared-sync-success-race',
        remotes: [],
        shared: { shared: { version: '1.0.0', get: getShared } },
      });
      const first = federation.loadShare('shared').catch((error) => error);
      await started.promise;

      expect(federation.loadShareSync('shared')).toBe(factory);
      const provider = federation.shareScopeMap.default.shared['1.0.0'];
      const loadError = new Error('older async provider failed');
      firstAttempt.reject(loadError);

      expect(await first).toBe(loadError);
      expect(provider.loaded).toBe(true);
      expect(provider.lib).toBe(factory);
      await expect(federation.loadShare('shared')).resolves.toBe(factory);
      expect(getShared).toHaveBeenCalledTimes(2);
    });
  });

  it('deduplicates concurrent remote module init', async () => {
    let beforeInitContainerCalls = 0;
    let initContainerCalls = 0;
    const initSpy = rs.fn(
      () => new Promise<void>((resolve) => setTimeout(resolve, 10)),
    );

    const initCounterPlugin: ModuleFederationRuntimePlugin = {
      name: 'init-counter',
      beforeInitContainer(args) {
        beforeInitContainerCalls += 1;
        return args;
      },
      initContainer(args) {
        initContainerCalls += 1;
        return args;
      },
    };

    const GM = new ModuleFederation({
      name: '@federation/instance',
      version: '1.0.1',
      remotes: [],
      plugins: [initCounterPlugin],
    });

    const module = new Module({
      remoteInfo: {
        name: '@test/remote',
        entry:
          'http://localhost:1111/resources/main/federation-remote-entry.js',
        type: 'global',
        entryGlobalName: '__test_remote__',
        shareScope: 'default',
      },
      host: GM,
    });

    module.remoteEntryExports = {
      init: initSpy,
      get: rs.fn(),
    } as any;

    const firstInit = module.init('first');
    const secondInit = module.init('second');

    await Promise.all([firstInit, secondInit]);

    expect(initSpy).toHaveBeenCalledTimes(1);
    expect(beforeInitContainerCalls).toBe(1);
    expect(initContainerCalls).toBe(1);
    expect(module.inited).toBe(true);
    expect(module.initing).toBe(false);
    expect((module as any).initPromise).toBeUndefined();
  });
});
