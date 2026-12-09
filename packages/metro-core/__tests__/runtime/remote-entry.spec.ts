import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from '@rstest/core';
import ts from 'typescript';
import type { ModuleFederationRuntimePlugin } from '@module-federation/runtime';
import { getRemoteEntryModule } from '../../src/plugin/generators';
import type { ShareObject } from '../../src/types';

type Factory = () => Record<string, unknown>;
type Runtime = typeof import('@module-federation/runtime');
type Container = {
  init: (shareScope: unknown, initScope?: unknown[]) => Promise<unknown>;
};
type Registry = {
  getModuleFromRegistry: (id: string) => Record<string, unknown>;
};

function transpile(source: string) {
  return ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2021,
    },
  }).outputText;
}

const read = (file: string) => readFileSync(path.resolve(file), 'utf8');
const remoteEntrySource = transpile(read('src/runtime/remote-entry.js'));
const registrySource = transpile(read('src/runtime/remote-module-registry.js'));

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
  get: () => Promise<Factory>;
};

// The runtime keeps its instances on the global federation state by name, so
// every test gets a host and a remote of its own
let id = 0;

// Runs a remote entry on a real runtime and the real module registry.
// `globals` are the values that the plugin and the serializer put in the
// bundle, and `packages` are the modules that the entry can require.
function runRemoteEntry(
  name: string,
  source: string,
  globals: Record<string, unknown>,
  packages: Record<string, unknown> = {},
) {
  const runtime = loadRuntime();
  const registryModule = { exports: {} as Registry };
  runInNewContext(registrySource, {
    __EARLY_MODULE_TEST__: /^react(-native(\/|$)|$)/,
    module: registryModule,
    exports: registryModule.exports,
    require: () => runtime,
  });

  const modules: Record<string, unknown> = {
    ...packages,
    'mf:async-require': {},
    'mf:remote-module-registry': registryModule.exports,
    '@module-federation/runtime': runtime,
  };
  const module = { exports: {} };
  const context: Record<string, any> = {
    ...globals,
    __DEV__: false,
    module,
    exports: module.exports,
    require: (id: string) => modules[id],
  };
  runInNewContext(source, context);

  const container: Container = context.__FEDERATION__.__NATIVE__[name].exports;
  return { name, container, registry: registryModule.exports };
}

// The remote's entry from remote-entry.js. `shared` is the remote's own shared
// config.
function createRemote(
  shared: Record<string, SharedEntry>,
  plugins: ModuleFederationRuntimePlugin[] = [],
  early: string[] = [],
) {
  const name = `remote${++id}`;
  return runRemoteEntry(name, remoteEntrySource, {
    __NAME__: name,
    __REMOTES__: [],
    __SHARED__: Object.fromEntries(
      Object.entries(shared).map(([id, { version, get }]) => [
        id,
        {
          version,
          scope: 'default',
          shareConfig: { singleton: true, eager: false, requiredVersion: '*' },
          get,
        },
      ]),
    ),
    __EXPOSES_MAP__: { './App': async () => ({ default: 'remote app' }) },
    __SHARE_STRATEGY__: 'loaded-first',
    __EARLY_SHARED__: early,
    __PLUGINS__: undefined,
    plugins,
  });
}

// The remote's entry as the plugin generates it from `shared`, the `shared`
// option of the remote's config. `packages` are the remote's own copies.
function createConfiguredRemote(
  shared: ShareObject,
  packages: Record<string, unknown>,
  early: string[],
) {
  const name = `remote${++id}`;
  const source = getRemoteEntryModule(
    {
      name,
      filename: `${name}.bundle`,
      remotes: {},
      exposes: { './App': './App' },
      shared,
      shareStrategy: 'loaded-first',
      plugins: [],
      dts: false,
    },
    { tmpDir: '/remote', projectDir: '/remote' },
  );
  return runRemoteEntry(
    name,
    transpile(source),
    { __EARLY_SHARED__: early },
    { ...packages, App: { __esModule: true, default: 'remote app' } },
  );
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

  describe.each([
    ['react-native', true],
    ['react-native-reanimated', false],
  ])(
    'when the host has a version of %s that the remote does not accept (early: %s)',
    (pkgName, early) => {
      const hostCopy = { name: 'host copy' };
      const loadWith = (strictVersion?: boolean) => {
        const remote = createConfiguredRemote(
          {
            [pkgName]: {
              singleton: true,
              eager: false,
              version: '2.0.0',
              requiredVersion: '2.0.0',
              strictVersion,
            },
          },
          { [pkgName]: { name: 'remote copy' } },
          early ? [pkgName] : [],
        );
        const host = createHost(remote, {
          [pkgName]: { version: '1.0.0', lib: () => hostCopy },
        });
        return { remote, loading: host.loadRemote(`${remote.name}/App`) };
      };

      it('fails to load the remote with shared.strictVersion', async () => {
        await expect(loadWith(true).loading).rejects.toThrow();
      });

      it.each([false, undefined])(
        'uses the host copy with shared.strictVersion %s',
        async (strictVersion) => {
          const { remote, loading } = loadWith(strictVersion);

          await expect(loading).resolves.toMatchObject({
            default: 'remote app',
          });
          expect(remote.registry.getModuleFromRegistry(pkgName)).toEqual(
            hostCopy,
          );
        },
      );
    },
  );
});
