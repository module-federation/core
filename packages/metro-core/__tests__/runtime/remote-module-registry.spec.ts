import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { once } from 'node:events';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, rs } from '@rstest/core';
import ts from 'typescript';

type SharedModule = Record<string, unknown>;
type Factory = () => SharedModule;
type Registry = {
  loadRemoteToRegistry: (id: string) => Promise<void>;
  getModuleFromRegistry: (id: string) => SharedModule;
  loadSharedToRegistry: (id: string) => Promise<void> | void;
};
type RequireShared = (id: string) => SharedModule;
type Provider = { lib?: Factory; shareConfig: { eager: boolean } };

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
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
  remoteLoader: (id: string) => Promise<SharedModule> = async () => ({}),
) {
  const registryModule = { exports: {} as Registry };
  const loadShareSync = rs.fn((id: string) => provided[id].factory);
  const loadRemote = rs.fn(remoteLoader);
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
    loadShare: async (id: string) => provided[id].factory,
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
    loadShareSync,
    loadRemote,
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
      () => {
        if (++attempts === 1) {
          reentered = registry.loadRemoteToRegistry('remote/Card');
        }
        return entry.promise;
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

  it('retries a failed remote HTTP request once for concurrent callers without replacing its placeholder', async () => {
    let requests = 0;
    const server = createServer((_request, response) => {
      const failed = ++requests === 1;
      response.writeHead(failed ? 503 : 200, {
        'Content-Type': 'application/json',
      });
      response.end(JSON.stringify({ greeting: 'remote recovered' }));
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const { port } = server.address() as { port: number };
    const { registry, requireShared, loadRemote } = createRegistry(
      () => ({}),
      {},
      async () => {
        const response = await fetch('http://127.0.0.1:' + port + '/remote');
        if (!response.ok) {
          throw new Error('HTTP ' + response.status);
        }
        return response.json() as Promise<SharedModule>;
      },
    );

    try {
      const failed = Promise.allSettled([
        registry.loadRemoteToRegistry('remote/Card'),
        registry.loadRemoteToRegistry('remote/Card'),
      ]);
      const required = requireShared('remote/Card');
      const failures = await failed;
      expect(failures.map(({ status }) => status)).toEqual([
        'rejected',
        'rejected',
      ]);
      for (const failure of failures) {
        expect(failure.status === 'rejected' && failure.reason.message).toBe(
          'HTTP 503',
        );
      }
      expect(loadRemote).toHaveBeenCalledTimes(1);
      expect(requests).toBe(1);

      await Promise.all([
        registry.loadRemoteToRegistry('remote/Card'),
        registry.loadRemoteToRegistry('remote/Card'),
      ]);

      expect(requests).toBe(2);
      expect(loadRemote).toHaveBeenCalledTimes(2);
      expect(requireShared('remote/Card')).toBe(required);
      expect(registry.getModuleFromRegistry('remote/Card')).toBe(required);
      expect(required.greeting).toBe('remote recovered');
      await registry.loadRemoteToRegistry('remote/Card');
      expect(loadRemote).toHaveBeenCalledTimes(2);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('keeps a namespace-copy failure cached after publishing a partial export', async () => {
    const state = { provider: 'original' };
    const copyError = new Error('namespace descriptor failed');
    const original = Object.defineProperties(
      {},
      {
        state: { value: state, enumerable: true },
        broken: { value: true, enumerable: true },
      },
    );
    let remoteModule: SharedModule = new Proxy(original, {
      getOwnPropertyDescriptor(target, key) {
        if (key === 'broken') {
          throw copyError;
        }
        return Object.getOwnPropertyDescriptor(target, key);
      },
    });
    const { registry, requireShared, loadRemote } = createRegistry(
      () => ({}),
      {},
      async () => remoteModule,
    );
    const first = registry.loadRemoteToRegistry('remote/Card');
    const required = requireShared('remote/Card');

    await expect(first).rejects.toBe(copyError);
    expect(required.state).toBe(state);
    remoteModule = { newOnly: true, state: { provider: 'replacement' } };

    const retries = await Promise.allSettled([
      registry.loadRemoteToRegistry('remote/Card'),
      registry.loadRemoteToRegistry('remote/Card'),
    ]);
    expect(retries).toEqual([
      { status: 'rejected', reason: copyError },
      { status: 'rejected', reason: copyError },
    ]);
    expect(loadRemote).toHaveBeenCalledTimes(1);
    expect(required.state).toBe(state);
    expect(required.newOnly).toBeUndefined();
    expect(registry.getModuleFromRegistry('remote/Card')).toBe(required);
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
