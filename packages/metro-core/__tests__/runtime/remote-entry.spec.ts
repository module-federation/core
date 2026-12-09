import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from '@rstest/core';
import ts from 'typescript';
import type { ModuleFederationRuntimePlugin } from '@module-federation/runtime';

type Factory = () => Record<string, unknown>;
type Runtime = typeof import('@module-federation/runtime');
type Container = {
  init: (shareScope: unknown, initScope?: unknown[]) => Promise<unknown>;
};
type Registry = {
  getModuleFromRegistry: (id: string) => Record<string, unknown>;
};

function transpile(file: string) {
  return ts.transpileModule(readFileSync(path.resolve(file), 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2021,
    },
  }).outputText;
}

const remoteEntrySource = transpile('src/runtime/remote-entry.js');
const registrySource = transpile('src/runtime/remote-module-registry.js');

const nodeRequire = createRequire(path.resolve('package.json'));
const runtimeDist = /[\\/](runtime|runtime-core|sdk|error-codes)[\\/]dist[\\/]/;

// Every Metro bundle carries its own copy of the runtime, so the host and the
// remote each get a fresh one, sharing only the global federation state
function loadRuntime(): Runtime {
  for (const id of Object.keys(nodeRequire.cache)) {
    if (runtimeDist.test(id)) delete nodeRequire.cache[id];
  }
  return nodeRequire('@module-federation/runtime');
}

type SharedEntry = {
  version: string;
  requiredVersion?: string;
  strictVersion?: boolean;
  get: () => Promise<Factory>;
};

// The runtime keeps its instances on the global federation state by name, so
// every test gets a host and a remote of its own
let id = 0;

// The remote's entry from remote-entry.js, on a real runtime and the real
// module registry. `shared` is the remote's own shared config.
function createRemote(
  shared: Record<string, SharedEntry>,
  plugins: ModuleFederationRuntimePlugin[] = [],
  early: string[] = [],
) {
  const name = `remote${++id}`;
  const runtime = loadRuntime();
  const registryModule = { exports: {} as Registry };
  runInNewContext(registrySource, {
    __EARLY_MODULE_TEST__: /^react(-native(\/|$)|$)/,
    module: registryModule,
    exports: registryModule.exports,
    require: () => runtime,
  });

  const modules: Record<string, unknown> = {
    'mf:async-require': {},
    'mf:remote-module-registry': registryModule.exports,
    '@module-federation/runtime': runtime,
  };
  const module = { exports: {} };
  const context: Record<string, any> = {
    __NAME__: name,
    __REMOTES__: [],
    __SHARED__: Object.fromEntries(
      Object.entries(shared).map(
        ([id, { version, requiredVersion, strictVersion, get }]) => [
          id,
          {
            version,
            scope: 'default',
            shareConfig: {
              singleton: true,
              eager: false,
              requiredVersion: requiredVersion ?? '*',
              ...(typeof strictVersion === 'boolean' ? { strictVersion } : {}),
            },
            get,
          },
        ],
      ),
    ),
    __EXPOSES_MAP__: { './App': async () => ({ default: 'remote app' }) },
    __SHARE_STRATEGY__: 'loaded-first',
    __EARLY_SHARED__: early,
    __PLUGINS__: undefined,
    plugins,
    __DEV__: false,
    module,
    exports: module.exports,
    require: (id: string) => modules[id],
  };
  runInNewContext(remoteEntrySource, context);

  const container: Container = context.__FEDERATION__.__NATIVE__[name].exports;
  return { name, container, registry: registryModule.exports };
}

// A host on a real runtime that loads `container` as its remote
function createHost(
  { name, container }: { name: string; container: Container },
  shared: Record<string, { version: string; lib: Factory }>,
) {
  return loadRuntime().init({
    name: `host${id}`,
    remotes: [{ name, entry: `http://localhost:8082/${name}.js` }],
    shared: Object.fromEntries(
      Object.entries(shared).map(([id, { version, lib }]) => [
        id,
        {
          version,
          lib,
          shareConfig: { singleton: true, requiredVersion: '*' },
        },
      ]),
    ),
    plugins: [{ name: 'metro-container', loadEntry: async () => container }],
  });
}

const provide = (module: Record<string, unknown>) => async () => () => module;
// a provider whose module arrives on a later task, as a network load does
const provideLater = (module: Record<string, unknown>) => async () => {
  await new Promise((resolve) => setTimeout(resolve, 10));
  return () => module;
};

describe('remote entry', () => {
  it('initializes when the host shares a package that the remote does not declare', async () => {
    const hostReact = { name: 'host react' };
    const remote = createRemote({
      react: { version: '19.0.0', get: provide({ name: 'remote react' }) },
    });
    const host = createHost(remote, {
      react: { version: '19.0.0', lib: () => hostReact },
      'expo-status-bar': { version: '2.0.0', lib: () => ({}) },
    });

    await expect(host.loadRemote(`${remote.name}/App`)).resolves.toEqual({
      default: 'remote app',
    });
    // the remote uses the host's copy of the package that both declare
    expect(remote.registry.getModuleFromRegistry('react')).toEqual(hostReact);
  });

  it('has its own copy of a declared package that the host does not share loaded once it initializes', async () => {
    const lodash = { name: 'remote lodash' };
    const remote = createRemote({
      react: { version: '19.0.0', get: provide({}) },
      lodash: { version: '4.18.1', get: provideLater(lodash) },
    });
    const host = createHost(remote, {
      react: { version: '19.0.0', lib: () => ({}) },
    });

    await host.loadRemote(`${remote.name}/App`);

    // Metro modules read shared packages synchronously from the registry
    expect(remote.registry.getModuleFromRegistry('lodash')).toEqual(lodash);
  });

  it.each([
    [false, false],
    [false, true],
    [true, false],
    [true, true],
  ])(
    'skips a removed declaration (host provides it: %s, early: %s)',
    async (hostProvidesFiltered, early) => {
      const remote = createRemote(
        { filtered: { version: '1.0.0', get: provide({ name: 'unused' }) } },
        [
          {
            name: 'filter-shared-declaration',
            beforeInit(args) {
              return {
                ...args,
                userOptions: { ...args.userOptions, shared: {} },
              };
            },
          },
        ],
        early ? ['filtered'] : [],
      );
      const host = createHost(
        remote,
        hostProvidesFiltered
          ? { filtered: { version: '1.0.0', lib: () => ({ name: 'host' }) } }
          : {},
      );

      await expect(host.loadRemote(`${remote.name}/App`)).resolves.toEqual({
        default: 'remote app',
      });
      expect(() => remote.registry.getModuleFromRegistry('filtered')).toThrow(
        'Module filtered not found in registry',
      );
    },
  );

  it.each([
    ['react-native', true],
    ['react-native-reanimated', false],
  ])(
    'rejects remote initialization when strictVersion is true and %s mismatches (early: %s)',
    async (pkgName, early) => {
      const remote = createRemote(
        {
          [pkgName]: {
            version: '2.0.0',
            requiredVersion: '2.0.0',
            strictVersion: true,
            get: provide({ name: 'remote copy' }),
          },
        },
        [],
        early ? [pkgName] : [],
      );
      const host = createHost(remote, {
        [pkgName]: { version: '1.0.0', lib: () => ({ name: 'host copy' }) },
      });

      await expect(host.loadRemote(`${remote.name}/App`)).rejects.toThrow(
        /does not satisfy the requirement/,
      );
    },
  );
});
