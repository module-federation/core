import { readFileSync } from 'node:fs';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, rs } from '@rstest/core';
import ts from 'typescript';

type SharedModule = Record<string, unknown>;
type Factory = () => SharedModule;
type Registry = {
  loadRemoteToRegistry: (id: string) => Promise<void>;
  loadSharedToRegistry: (id: string) => Promise<void> | void;
  getModuleFromRegistry: (id: string) => SharedModule;
};
type RequireShared = (id: string) => SharedModule;
type Provider = { lib?: Factory; shareConfig: { eager: boolean } };
type Loaders = {
  loadRemote?: (id: string) => Promise<SharedModule>;
  loadShare?: (id: string) => Promise<Factory>;
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function transpile(file: string) {
  return ts.transpileModule(readFileSync(path.resolve(file), 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2021,
    },
  }).outputText;
}

const registrySource = transpile('src/runtime/remote-module-registry.js');
// the module that an import of a shared module resolves to
const sharedModuleSource = transpile('src/runtime/remote-module.js');

// A registry of its own for each test, on a runtime that provides `shared`.
// `registered` adds providers of other containers to the share scope.
function createRegistry(
  shared: (
    requireShared: RequireShared,
  ) => Record<string, { eager: boolean; factory: Factory }>,
  registered: Record<string, Record<string, Provider>> = {},
  loaders: Loaders = {},
) {
  const registryModule = { exports: {} as Registry };
  const loadShareSync = rs.fn((id: string) => provided[id].factory);
  const loadRemote = rs.fn(loaders.loadRemote ?? (async () => ({})));
  const loadShare = rs.fn(
    loaders.loadShare ?? (async (id: string) => provided[id].factory),
  );
  const runtime = {
    getInstance: () => ({
      options: {
        shared: Object.fromEntries(
          Object.entries(provided).map(([id, { eager }]) => [
            id,
            [{ scope: ['default'], shareConfig: { eager } }],
          ]),
        ),
      },
      shareScopeMap: {
        default: Object.fromEntries(
          Object.entries(provided).map(([id, { eager }]) => [
            id,
            { '1.0.0': { shareConfig: { eager } }, ...registered[id] },
          ]),
        ),
      },
    }),
    loadRemote,
    loadShare,
    loadShareSync,
  };

  runInNewContext(registrySource, {
    __EARLY_MODULE_TEST__: /^react(-native(\/|$)|$)/,
    module: registryModule,
    exports: registryModule.exports,
    require: () => runtime,
  });

  // Metro's module cache: a require of a module that is still loading returns
  // what the module exports so far
  const modules: Record<string, { exports: SharedModule }> = {};
  const requireShared: RequireShared = (id) => {
    if (!modules[id]) {
      modules[id] = { exports: {} };
      runInNewContext(
        sharedModuleSource.replaceAll('__MODULE_ID__', JSON.stringify(id)),
        {
          module: modules[id],
          exports: modules[id].exports,
          require: () => registryModule.exports,
        },
      );
    }
    return modules[id].exports;
  };

  const provided = shared(requireShared);
  return {
    registry: registryModule.exports,
    requireShared,
    loadRemote,
    loadShare,
    loadShareSync,
  };
}

describe('remote module registry', () => {
  it('deduplicates a remote load reentered synchronously by a runtime hook', async () => {
    const entry = deferred<SharedModule>();
    let registry!: Registry;
    let reentered: Promise<void> | undefined;
    let attempts = 0;
    const created = createRegistry(
      () => ({}),
      {},
      {
        loadRemote: () => {
          if (++attempts === 1) {
            reentered = registry.loadRemoteToRegistry('remote/Card');
          }
          return entry.promise;
        },
      },
    );
    registry = created.registry;

    const loaded = registry.loadRemoteToRegistry('remote/Card');
    expect(reentered).toBeDefined();
    expect(created.loadRemote).toHaveBeenCalledTimes(1);
    entry.resolve({ greeting: 'hello' });
    await Promise.all([loaded, reentered]);
    expect(registry.getModuleFromRegistry('remote/Card').greeting).toBe(
      'hello',
    );
  });

  it('owns the async attempt before a loadShare hook synchronously fills its placeholder', async () => {
    const lookup = deferred<Factory>();
    const factory = rs.fn(() => ({ greeting: 'selected provider' }));
    const replacement = rs.fn(() => ({ greeting: 'different provider' }));
    const provided = { pkg: { eager: true, factory } };
    let requireFromHook!: RequireShared;
    let attempts = 0;
    const { registry, requireShared, loadShare, loadShareSync } =
      createRegistry(
        (requireShared) => {
          requireFromHook = requireShared;
          return provided;
        },
        {},
        {
          loadShare: () => {
            if (++attempts === 1) {
              requireFromHook('pkg');
              return lookup.promise;
            }
            return Promise.resolve(provided.pkg.factory);
          },
        },
      );

    const loaded = Promise.resolve(registry.loadSharedToRegistry('pkg'));
    // Provider initialization and runtime hooks must not move to a microtask.
    expect(loadShareSync).toHaveBeenCalledTimes(1);
    const required = requireShared('pkg');
    expect(required.greeting).toBe('selected provider');
    provided.pkg.factory = replacement;

    lookup.reject(new Error('older lookup failed'));
    await expect(loaded).rejects.toThrow('older lookup failed');
    await registry.loadSharedToRegistry('pkg');

    expect(registry.getModuleFromRegistry('pkg')).toBe(required);
    expect(required.greeting).toBe('selected provider');
    expect(loadShare).toHaveBeenCalledTimes(1);
    expect(replacement).not.toHaveBeenCalled();
  });

  it('retries a failed remote load once for concurrent callers and fills the original placeholder', async () => {
    const first = deferred<SharedModule>();
    const retry = deferred<SharedModule>();
    let attempts = 0;
    const { registry, requireShared, loadRemote } = createRegistry(
      () => ({}),
      {},
      {
        loadRemote: () => (++attempts === 1 ? first.promise : retry.promise),
      },
    );

    const failed = Promise.allSettled([
      registry.loadRemoteToRegistry('remote/Card'),
      registry.loadRemoteToRegistry('remote/Card'),
    ]);
    const required = requireShared('remote/Card');
    expect(loadRemote).toHaveBeenCalledTimes(1);
    const failure = new Error('remote unavailable');
    first.reject(failure);
    expect(await failed).toEqual([
      { status: 'rejected', reason: failure },
      { status: 'rejected', reason: failure },
    ]);

    const retried = Promise.allSettled([
      registry.loadRemoteToRegistry('remote/Card'),
      registry.loadRemoteToRegistry('remote/Card'),
    ]);
    expect(loadRemote).toHaveBeenCalledTimes(2);
    retry.resolve({ greeting: 'remote recovered' });
    expect(await retried).toEqual([
      { status: 'fulfilled', value: undefined },
      { status: 'fulfilled', value: undefined },
    ]);

    expect(requireShared('remote/Card')).toBe(required);
    expect(registry.getModuleFromRegistry('remote/Card')).toBe(required);
    expect(required.greeting).toBe('remote recovered');
    await registry.loadRemoteToRegistry('remote/Card');
    expect(loadRemote).toHaveBeenCalledTimes(2);
  });

  it('retries a failed shared lookup once for concurrent callers without replacing an exported placeholder', async () => {
    const first = deferred<Factory>();
    const retry = deferred<Factory>();
    const factory = rs.fn(() => ({ greeting: 'shared recovered' }));
    let attempts = 0;
    const { registry, requireShared, loadShare } = createRegistry(
      () => ({ pkg: { eager: false, factory } }),
      {},
      {
        loadShare: () => (++attempts === 1 ? first.promise : retry.promise),
      },
    );

    const failed = Promise.allSettled([
      registry.loadSharedToRegistry('pkg'),
      registry.loadSharedToRegistry('pkg'),
    ]);
    const required = requireShared('pkg');
    expect(loadShare).toHaveBeenCalledTimes(1);
    const failure = new Error('provider unavailable');
    first.reject(failure);
    expect(await failed).toEqual([
      { status: 'rejected', reason: failure },
      { status: 'rejected', reason: failure },
    ]);

    const retried = Promise.allSettled([
      registry.loadSharedToRegistry('pkg'),
      registry.loadSharedToRegistry('pkg'),
    ]);
    expect(loadShare).toHaveBeenCalledTimes(2);
    retry.resolve(factory);
    expect(await retried).toEqual([
      { status: 'fulfilled', value: undefined },
      { status: 'fulfilled', value: undefined },
    ]);

    expect(requireShared('pkg')).toBe(required);
    expect(registry.getModuleFromRegistry('pkg')).toBe(required);
    expect(required.greeting).toBe('shared recovered');
    expect(factory).toHaveBeenCalledTimes(1);
    await registry.loadSharedToRegistry('pkg');
    expect(loadShare).toHaveBeenCalledTimes(2);
  });

  it('retries a shared factory that throws without abandoning its placeholder', async () => {
    const factory = rs
      .fn(() => ({ greeting: 'factory recovered' }))
      .mockImplementationOnce(() => {
        throw new Error('factory failed');
      });
    const { registry, requireShared, loadShare } = createRegistry(() => ({
      pkg: { eager: false, factory },
    }));
    const loaded = Promise.resolve(registry.loadSharedToRegistry('pkg'));
    const required = requireShared('pkg');
    await expect(loaded).rejects.toThrow('factory failed');

    await registry.loadSharedToRegistry('pkg');
    expect(requireShared('pkg')).toBe(required);
    expect(required.greeting).toBe('factory recovered');
    expect(loadShare).toHaveBeenCalledTimes(2);
    expect(factory).toHaveBeenCalledTimes(2);
  });

  it('does not leave a failed shared lookup pending for a later synchronous require', async () => {
    const lookup = deferred<Factory>();
    const factory = rs.fn(() => ({ greeting: 'hello' }));
    const { registry, requireShared, loadShareSync } = createRegistry(
      () => ({ pkg: { eager: true, factory } }),
      {},
      { loadShare: () => lookup.promise },
    );
    const loaded = Promise.resolve(registry.loadSharedToRegistry('pkg'));
    lookup.reject(new Error('lookup failed'));
    await expect(loaded).rejects.toThrow('lookup failed');

    expect(requireShared('pkg').greeting).toBeUndefined();
    expect(loadShareSync).not.toHaveBeenCalled();
    expect(factory).not.toHaveBeenCalled();
  });

  it('keeps a successful synchronous provider when an older asynchronous lookup rejects', async () => {
    const lookup = deferred<Factory>();
    const factory = rs.fn(() => ({ greeting: 'selected provider' }));
    const replacement = rs.fn(() => ({ greeting: 'different provider' }));
    const provided = { pkg: { eager: true, factory } };
    const { registry, requireShared, loadShare, loadShareSync } =
      createRegistry(() => provided, {}, { loadShare: () => lookup.promise });

    const failed = Promise.allSettled([
      registry.loadSharedToRegistry('pkg'),
      registry.loadSharedToRegistry('pkg'),
    ]);
    const required = requireShared('pkg');
    expect(required.greeting).toBe('selected provider');
    provided.pkg.factory = replacement;

    const failure = new Error('older lookup failed');
    lookup.reject(failure);
    expect(await failed).toEqual([
      { status: 'rejected', reason: failure },
      { status: 'rejected', reason: failure },
    ]);

    await registry.loadSharedToRegistry('pkg');
    expect(registry.getModuleFromRegistry('pkg')).toBe(required);
    expect(required.greeting).toBe('selected provider');
    expect(loadShare).toHaveBeenCalledTimes(1);
    expect(loadShareSync).toHaveBeenCalledTimes(1);
    expect(replacement).not.toHaveBeenCalled();
  });

  it('ignores a late asynchronous factory after synchronous hydration', async () => {
    const lookup = deferred<Factory>();
    const staleFactory = rs.fn(() => ({ greeting: 'stale provider' }));
    const { registry, requireShared } = createRegistry(
      () => ({
        pkg: {
          eager: true,
          factory: () => ({ greeting: 'selected provider' }),
        },
      }),
      {},
      { loadShare: () => lookup.promise },
    );

    const loaded = registry.loadSharedToRegistry('pkg');
    const required = requireShared('pkg');
    lookup.resolve(staleFactory);
    await loaded;

    expect(required.greeting).toBe('selected provider');
    expect(staleFactory).not.toHaveBeenCalled();
  });

  it('does not overwrite a provider loaded by a require cycle inside the async factory', async () => {
    let requireSharedAgain!: RequireShared;
    const selectedFactory = rs.fn(() => ({ greeting: 'selected provider' }));
    const staleFactory = rs.fn(() => {
      requireSharedAgain('pkg');
      return { greeting: 'stale provider', staleOnly: true };
    });
    const { registry, requireShared } = createRegistry(
      (requireShared) => {
        requireSharedAgain = requireShared;
        return { pkg: { eager: true, factory: selectedFactory } };
      },
      {},
      { loadShare: async () => staleFactory },
    );

    await registry.loadSharedToRegistry('pkg');

    expect(requireShared('pkg').greeting).toBe('selected provider');
    expect(requireShared('pkg').staleOnly).toBeUndefined();
    expect(staleFactory).toHaveBeenCalledTimes(1);
    expect(selectedFactory).toHaveBeenCalledTimes(1);
  });

  it('gives a synchronous require an eager shared module that is still loading', async () => {
    const factory = rs.fn(() => ({ greeting: 'hello' }));
    const { registry, requireShared } = createRegistry(() => ({
      pkg: { eager: true, factory },
    }));

    // the host loads its early shared modules, then its entry requires one
    const loaded = registry.loadSharedToRegistry('pkg');
    const required = requireShared('pkg');
    expect(required.greeting).toBe('hello');

    await loaded;
    expect(requireShared('pkg')).toBe(required);
    expect(factory).toHaveBeenCalledTimes(1);
  });

  it('gives an eager shared module the one it requires while it loads', async () => {
    const { registry, requireShared } = createRegistry((requireShared) => ({
      a: {
        eager: true,
        factory: () => ({
          greeting: (requireShared('b').greet as Factory)(),
        }),
      },
      b: { eager: true, factory: () => ({ greet: () => 'hello from b' }) },
    }));

    await Promise.all(['a', 'b'].map(registry.loadSharedToRegistry));

    expect(requireShared('a').greeting).toBe('hello from b');
  });

  it('gives eager shared modules that require each other the loaded modules', async () => {
    const { registry, requireShared } = createRegistry((requireShared) => ({
      a: {
        eager: true,
        factory: () => {
          const b = requireShared('b');
          return { name: 'a', readB: () => b.name };
        },
      },
      b: {
        eager: true,
        factory: () => {
          const a = requireShared('a');
          return { name: 'b', readA: () => a.name };
        },
      },
    }));

    const loaded = ['a', 'b'].map(registry.loadSharedToRegistry);
    const a = requireShared('a');
    expect((a.readB as Factory)()).toBe('b');

    await Promise.all(loaded);
    expect((requireShared('b').readA as Factory)()).toBe('a');
  });

  it('fails the load of an eager shared module that throws when required', async () => {
    const { registry, requireShared } = createRegistry(() => ({
      pkg: {
        eager: true,
        factory: () => {
          throw new Error('boom');
        },
      },
    }));

    const loaded = Promise.resolve(registry.loadSharedToRegistry('pkg'));
    expect(() => requireShared('pkg')).toThrow('boom');

    await expect(loaded).rejects.toThrow('boom');
  });

  it('leaves a shared module that is not eager to its async load', async () => {
    const { registry, requireShared, loadShareSync } = createRegistry(() => ({
      pkg: { eager: false, factory: () => ({ greeting: 'hello' }) },
    }));

    const loaded = registry.loadSharedToRegistry('pkg');
    const required = requireShared('pkg');
    expect(required.greeting).toBeUndefined();
    expect(loadShareSync).not.toHaveBeenCalled();

    await loaded;
    expect(required.greeting).toBe('hello');
  });

  it('leaves an eager shared module to its async load while another provider is still to load', async () => {
    // a remote has registered its own version, which the async load can select
    const { registry, requireShared, loadShareSync } = createRegistry(
      () => ({ pkg: { eager: true, factory: () => ({ greeting: 'hello' }) } }),
      { pkg: { '1.2.0': { shareConfig: { eager: false } } } },
    );

    const loaded = registry.loadSharedToRegistry('pkg');
    const required = requireShared('pkg');
    expect(required.greeting).toBeUndefined();
    expect(loadShareSync).not.toHaveBeenCalled();

    await loaded;
    expect(required.greeting).toBe('hello');
  });
});
