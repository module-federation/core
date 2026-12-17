import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { once } from 'node:events';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, rs } from '@rstest/core';
import ts from 'typescript';
import * as runtime from '@module-federation/runtime';
import { init } from '@module-federation/runtime';
import MetroCorePlugin from '../../src/modules/metroCorePlugin';

type SharedModule = Record<string, unknown>;
type Factory = () => SharedModule;
type Registry = {
  loadRemoteToRegistry: (id: string) => Promise<void>;
  getModuleFromRegistry: (id: string) => SharedModule;
  loadSharedToRegistry: (id: string) => Promise<void> | void;
};
type RequireShared = (id: string) => SharedModule;
type Provider = { lib?: Factory; shareConfig: { eager: boolean } };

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

// A registry of its own on `runtime`, and `requireShared`, which requires a
// remote or shared module the way the host bundle does.
function evaluateRegistry(runtime: unknown) {
  const registryModule = { exports: {} as Registry };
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
  return { registry: registryModule.exports, requireShared };
}

// A registry of its own for each test, on a runtime that provides `shared`.
// `registered` adds providers of other containers to the share scope.
function createRegistry(
  shared: (
    requireShared: RequireShared,
  ) => Record<string, { eager: boolean; factory: Factory }>,
  registered: Record<string, Record<string, Provider>> = {},
) {
  const loadShareSync = rs.fn((id: string) => provided[id].factory);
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
    loadRemote: async () => ({}),
    loadShare: async (id: string) => provided[id].factory,
    loadShareSync,
  };

  const { registry, requireShared } = evaluateRegistry(runtime);
  const provided = shared(requireShared);
  return { registry, requireShared, loadShareSync };
}

// A remote served over HTTP the way a Metro remote is: a manifest, and a
// container bundle that registers itself in `__FEDERATION__.__NATIVE__`.
// `failFirst` answers the first request for that file with a 503.
async function serveRemote(name: string, failFirst: string) {
  const requests: string[] = [];
  const server = createServer((request, response) => {
    const file = request.url!.split('?')[0].slice(1);
    requests.push(file);
    if (file === failFirst && requests.indexOf(file) === requests.length - 1) {
      response.writeHead(503).end('Service Unavailable');
    } else if (file === 'mf-manifest.json') {
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(
        JSON.stringify({
          id: name,
          name,
          metaData: {
            name,
            type: 'app',
            buildInfo: { buildVersion: '1.0.0', buildName: name, hash: '' },
            remoteEntry: { name: `${name}.bundle`, path: '', type: 'global' },
            types: { path: '', name: '', api: '', zip: '' },
            globalName: name,
            pluginVersion: '',
            publicPath: 'auto',
          },
          exposes: [
            {
              id: `${name}:Card`,
              name: 'Card',
              path: './Card',
              assets: {
                js: { sync: [], async: [] },
                css: { sync: [], async: [] },
              },
            },
          ],
          remotes: [],
          shared: [],
        }),
      );
    } else if (file === `${name}.bundle`) {
      response.writeHead(200, { 'Content-Type': 'application/javascript' })
        .end(`globalThis.__FEDERATION__.__NATIVE__[${JSON.stringify(name)}] = {
          exports: {
            init() {},
            get: async () => () => ({ greeting: 'remote recovered' }),
          },
        };`);
    } else {
      response.writeHead(404).end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as { port: number };
  return {
    manifestUrl: `http://127.0.0.1:${port}/mf-manifest.json`,
    requests,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

describe('remote module registry', () => {
  it('keeps each new load on the runtime that started it', async () => {
    const owners: string[] = [];
    const initializeOwner = (owner: string) => {
      init({
        name: `registryOwnerHost${owner}`,
        remotes: [
          {
            name: `registryOwnerRemote${owner}`,
            alias: 'registryOwnerRemote',
            entry: `http://localhost/registry-owner-${owner}.bundle`,
          },
        ],
        plugins: [
          {
            name: 'registry-owner-container',
            loadEntry: () => {
              owners.push(owner);
              return {
                init() {},
                get: () => () => ({ owner }),
              };
            },
          },
        ],
      });
    };
    initializeOwner('A');
    const { registry, requireShared } = evaluateRegistry(runtime);
    const firstId = 'registryOwnerRemote/Card';
    const first = registry.loadRemoteToRegistry(firstId);
    const imported = requireShared(firstId);

    initializeOwner('B');
    await first;

    expect(imported.owner).toBe('A');
    expect(requireShared(firstId)).toBe(imported);
    // A later uncached request uses the current runtime, while the first
    // request's consumers retain the exports from its original runtime.
    const nextId = 'registryOwnerRemote/Next';
    await registry.loadRemoteToRegistry(nextId);
    expect(requireShared(nextId).owner).toBe('B');
    expect(imported.owner).toBe('A');
    expect(owners).toEqual(['A', 'B']);
  });

  it.each(['manifest', 'bundle'])(
    'loads a remote again after its %s failed to load, into the module its importers hold',
    async (failing) => {
      const name = `${failing}Remote`;
      const failFirst =
        failing === 'manifest' ? 'mf-manifest.json' : `${name}.bundle`;
      const remote = await serveRemote(name, failFirst);
      const loads: string[] = [];
      const joined: Promise<string>[] = [];
      let reentering = false;
      try {
        // what React Native's bundle loader does: reject a response that is not
        // OK, and evaluate the bundle otherwise
        rs.stubGlobal('__DEV__', false);
        rs.stubGlobal('__METRO_GLOBAL_PREFIX__', '');
        rs.stubGlobal('__loadBundleAsync', async (url: string) => {
          const response = await fetch(url);
          if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
          }
          new Function(await response.text())();
        });
        init({
          name: `${name}Host`,
          remotes: [{ name, entry: remote.manifestUrl }],
          plugins: [
            MetroCorePlugin(),
            {
              name: 'record-loads',
              beforeRequest: (args) => {
                loads.push(args.id);
                // a hook that loads the module itself joins the load
                if (!reentering) {
                  reentering = true;
                  joined.push(
                    registry.loadRemoteToRegistry(args.id).then(
                      () => 'fulfilled',
                      () => 'rejected',
                    ),
                  );
                  reentering = false;
                }
                return args;
              },
            },
          ],
        });
        globalThis.__FEDERATION__.__NATIVE__ ??= {};
        const { registry, requireShared } = evaluateRegistry(runtime);
        const id = `${name}/Card`;

        const failed = Promise.allSettled([
          registry.loadRemoteToRegistry(id),
          registry.loadRemoteToRegistry(id),
        ]);
        const imported = requireShared(id);
        expect((await failed).map(({ status }) => status)).toEqual([
          'rejected',
          'rejected',
        ]);

        await Promise.all([
          registry.loadRemoteToRegistry(id),
          registry.loadRemoteToRegistry(id),
        ]);
        expect(imported.greeting).toBe('remote recovered');
        expect(requireShared(id)).toBe(imported);

        await registry.loadRemoteToRegistry(id);
        // concurrent loads share one attempt, and a loaded remote stays loaded
        expect(loads).toEqual([id, id]);
        expect(await Promise.all(joined)).toEqual(['rejected', 'fulfilled']);
        // the failed file is requested again, the rest once
        expect(remote.requests).toEqual(
          failing === 'manifest'
            ? ['mf-manifest.json', 'mf-manifest.json', `${name}.bundle`]
            : ['mf-manifest.json', `${name}.bundle`, `${name}.bundle`],
        );
      } finally {
        rs.unstubAllGlobals();
        await remote.close();
      }
    },
  );

  it('keeps a namespace-copy failure cached after publishing a partial export', async () => {
    const name = 'namespaceRemote';
    const id = `${name}/Card`;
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
        if (key === 'broken') throw copyError;
        return Object.getOwnPropertyDescriptor(target, key);
      },
    });
    const loads: string[] = [];
    init({
      name: 'namespaceHost',
      remotes: [{ name, entry: `http://localhost/${name}.bundle` }],
      plugins: [
        {
          name: 'namespace-container',
          beforeRequest: (args) => {
            loads.push(args.id);
            return args;
          },
          loadEntry: () => ({
            init() {},
            get: () => async () => remoteModule,
          }),
        },
      ],
    });
    const { registry, requireShared } = evaluateRegistry(runtime);
    const first = registry.loadRemoteToRegistry(id);
    const imported = requireShared(id);

    await expect(first).rejects.toBe(copyError);
    expect(imported.state).toBe(state);
    expect(Object.getOwnPropertyDescriptor(imported, 'state')).toMatchObject({
      configurable: false,
    });
    // loadRemote succeeded, but copying the namespace published an immutable
    // export before failing. A later namespace must not be mixed into it.
    remoteModule = { newOnly: true, state: { provider: 'replacement' } };
    const retries = await Promise.allSettled([
      registry.loadRemoteToRegistry(id),
      registry.loadRemoteToRegistry(id),
    ]);

    for (const retry of retries) {
      expect(retry.status).toBe('rejected');
      expect(retry.status === 'rejected' && retry.reason).toBe(copyError);
    }
    expect(loads).toEqual([id]);
    expect(requireShared(id)).toBe(imported);
    expect(imported.state).toBe(state);
    expect('newOnly' in imported).toBe(false);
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
