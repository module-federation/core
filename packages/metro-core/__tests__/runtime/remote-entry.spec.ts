import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from '@rstest/core';
import ts from 'typescript';
import type { ModuleFederationRuntimePlugin } from '@module-federation/runtime';
import {
  getInitHostModule,
  getRemoteEntryModule,
} from '../../src/plugin/generators';
import { normalizeOptions } from '../../src/plugin/normalize-options';
import type { ModuleFederationConfig } from '../../src/types';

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

// Runs an entry on a real runtime and the real module registry.
// `globals` are the values that the plugin and the serializer put in the
// bundle, and `packages` are the modules that the entry can require.
function runEntry(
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

  const state = context.__FEDERATION__.__NATIVE__[name] as {
    exports: Container;
    init: Promise<unknown>;
  };
  return { name, state, registry: registryModule.exports };
}

// The remote's entry from remote-entry.js. `shared` is the remote's own shared
// config.
function createRemote(
  shared: Record<string, SharedEntry>,
  plugins: ModuleFederationRuntimePlugin[] = [],
  early: string[] = [],
) {
  const name = `remote${++id}`;
  const entry = runEntry(name, remoteEntrySource, {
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
  return { name, container: entry.state.exports, registry: entry.registry };
}

// An entry as the plugin generates it from the `shared` option, in a project
// with `packageJson`. `packages` are the bundle's own copies of the
// shared packages.
function createConfiguredEntry({
  entry,
  shared,
  packageJson = {},
  packages,
  early,
}: {
  entry: 'host' | 'remote';
  shared: ModuleFederationConfig['shared'];
  packageJson?: Record<string, unknown>;
  packages: Record<string, unknown>;
  early: string[];
}) {
  const name = `${entry}${++id}`;
  const projectRoot = mkdtempSync(path.join(tmpdir(), 'mf-metro-entry-'));
  try {
    writeFileSync(
      path.join(projectRoot, 'package.json'),
      JSON.stringify(packageJson),
    );
    const options = normalizeOptions(
      {
        name,
        ...(entry === 'remote' ? { exposes: { './App': './App' } } : {}),
        shared,
      },
      { projectRoot, tmpDirPath: projectRoot },
    );
    // These bundles have no remotes of their own for the plugins to load.
    const plugins = Object.fromEntries(
      options.plugins.map((plugin) => [
        plugin,
        { __esModule: true, default: () => ({ name: plugin }) },
      ]),
    );
    const source =
      entry === 'host'
        ? getInitHostModule(options)
        : getRemoteEntryModule(options, {
            tmpDir: projectRoot,
            projectDir: projectRoot,
          });
    return runEntry(
      name,
      transpile(source),
      { __EARLY_SHARED__: early, __EARLY_REMOTES__: [] },
      {
        ...plugins,
        ...packages,
        App: { __esModule: true, default: 'remote app' },
      },
    );
  } finally {
    rmSync(projectRoot, { recursive: true, force: true });
  }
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

function versionMismatch(pkg: string, requiredVersion: string) {
  const range = requiredVersion.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(
    `shared singleton module ${pkg} does not satisfy the requirement of \\S+ which needs ${range}\\)`,
  );
}

const gitReferences = [
  'github:org/repo#main',
  'github:org/repo#feature/metro',
  'git+https://github.com/org/repo.git#abcdef1234567890abcdef1234567890abcdef12',
  'git+https://github.com/org/repo.git#1234567890abcdef1234567890abcdef12345678',
];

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

  const EARLY = /^react(-native(\/|$)|$)/;

  describe.each(['react-native', 'lodash'])('a shared %s singleton', (pkg) => {
    const hostCopy = { name: 'host copy' };

    // `config` is the remote's shared config of `pkg`, which requires 2.x, and
    // the host has `hostVersion` of it
    function load(
      config: { requiredVersion?: string | false; strictVersion?: boolean },
      hostVersion: string,
      packageJson?: Record<string, unknown>,
    ) {
      const shared: Record<string, Record<string, unknown>> = {
        react: { version: '19.0.0', requiredVersion: '19.0.0' },
        'react-native': { version: '0.80.0', requiredVersion: '0.80.0' },
        [pkg]: { version: '2.0.0', ...config },
      };
      const hostVersions: Record<string, string> = {
        react: '19.0.0',
        'react-native': '0.80.0',
        [pkg]: hostVersion,
      };
      // shared with the config of react-native
      const networking = 'react-native/Libraries/Network/RCTNetworking';
      hostVersions[networking] = hostVersions['react-native'];

      const remote = createConfiguredEntry({
        entry: 'remote',
        shared: Object.fromEntries(
          Object.entries(shared).map(([id, entry]) => [
            id,
            { singleton: true, eager: false, ...entry },
          ]),
        ),
        packageJson,
        packages: Object.fromEntries(
          Object.keys(hostVersions).map((id) => [id, { name: 'remote copy' }]),
        ),
        // loaded synchronously while the remote initializes
        early: Object.keys(hostVersions).filter((id) => EARLY.test(id)),
      });
      const host = createHost(
        { name: remote.name, container: remote.state.exports },
        Object.fromEntries(
          Object.entries(hostVersions).map(([id, version]) => [
            id,
            { version, lib: () => (id === pkg ? hostCopy : {}) },
          ]),
        ),
      );
      return {
        loading: host.loadRemote(`${remote.name}/App`),
        provider: () => remote.registry.getModuleFromRegistry(pkg),
      };
    }

    it('fails to load the remote with strictVersion when the host version does not satisfy requiredVersion', async () => {
      const { loading } = load(
        { requiredVersion: '^2.0.0', strictVersion: true },
        '1.0.0',
      );

      await expect(loading).rejects.toThrow(versionMismatch(pkg, '^2.0.0'));
    });

    it('uses the host copy with strictVersion when the host version satisfies requiredVersion', async () => {
      const { loading, provider } = load(
        { requiredVersion: '^2.0.0', strictVersion: true },
        '2.1.0',
      );

      await expect(loading).resolves.toMatchObject({ default: 'remote app' });
      expect(provider()).toEqual(hostCopy);
    });

    it.each([false, undefined])(
      'uses the host copy that does not satisfy requiredVersion with strictVersion %s',
      async (strictVersion) => {
        const { loading, provider } = load(
          { requiredVersion: '^2.0.0', strictVersion },
          '1.0.0',
        );

        await expect(loading).resolves.toMatchObject({ default: 'remote app' });
        expect(provider()).toEqual(hostCopy);
      },
    );

    it('uses any host version with strictVersion when requiredVersion is false', async () => {
      const { loading, provider } = load(
        { requiredVersion: false, strictVersion: true },
        '1.0.0',
        { dependencies: { [pkg]: '^2.0.0' } },
      );

      await expect(loading).resolves.toMatchObject({ default: 'remote app' });
      expect(provider()).toEqual(hostCopy);
    });

    it.each([
      'dependencies',
      'devDependencies',
      'peerDependencies',
      'optionalDependencies',
    ])(
      'requires the range in package.json %s when requiredVersion is not set',
      async (field) => {
        const packageJson = { [field]: { [pkg]: '>=1.0.0' } };
        const accepted = load({ strictVersion: true }, '1.5.0', packageJson);
        const rejected = load({ strictVersion: true }, '0.9.0', packageJson);

        await expect(accepted.loading).resolves.toMatchObject({
          default: 'remote app',
        });
        expect(accepted.provider()).toEqual(hostCopy);
        await expect(rejected.loading).rejects.toThrow(
          versionMismatch(pkg, '>=1.0.0'),
        );
      },
    );

    it.each([
      ['github:org/repo#semver:^2.0.0', '^2.0.0', '2.1.0', '1.0.0'],
      ['github:org/repo#v2.1.0', 'v2.1.0', '2.1.0', '2.2.0'],
      [
        'github:org/repo#semver:2.1.0-RC.1',
        '2.1.0-RC.1',
        '2.1.0-RC.1',
        '2.1.0-rc.1',
      ],
      [
        'git+https://github.com/org/repo.git#v2.1.0-RC.1',
        'v2.1.0-RC.1',
        '2.1.0-RC.1',
        '2.1.0-rc.1',
      ],
    ])(
      'enforces the version in the git dependency %s',
      async (dependency, range, matchingVersion, mismatchingVersion) => {
        const packageJson = { dependencies: { [pkg]: dependency } };
        const accepted = load(
          { strictVersion: true },
          matchingVersion,
          packageJson,
        );

        await expect(accepted.loading).resolves.toMatchObject({
          default: 'remote app',
        });
        expect(accepted.provider()).toEqual(hostCopy);

        const rejected = load(
          { strictVersion: true },
          mismatchingVersion,
          packageJson,
        );
        await expect(rejected.loading).rejects.toThrow(
          versionMismatch(pkg, range),
        );
      },
    );

    it.each(gitReferences)(
      'accepts the host version with strictVersion when the git ref is not a version: %s',
      async (dependency) => {
        const { loading, provider } = load({ strictVersion: true }, '1.0.0', {
          dependencies: { [pkg]: dependency },
        });

        await expect(loading).resolves.toMatchObject({ default: 'remote app' });
        expect(provider()).toEqual(hostCopy);
      },
    );

    // a range that is not semver, as in webpack, accepts any version
    it.each(['workspace:*', 'workspace:^2.0.0', 'npm:other@^2.0.0'])(
      'uses any host version with strictVersion when package.json has %s',
      async (range) => {
        const { loading, provider } = load({ strictVersion: true }, '1.0.0', {
          dependencies: { [pkg]: range },
        });

        await expect(loading).resolves.toMatchObject({ default: 'remote app' });
        expect(provider()).toEqual(hostCopy);
      },
    );
  });
});

describe('generated host entry', () => {
  const hostCopy = { name: 'host copy' };

  function start(dependency: string, pkg: 'react' | 'lodash' = 'lodash') {
    return createConfiguredEntry({
      entry: 'host',
      shared: {
        react: {
          singleton: true,
          version: '19.0.0',
          requiredVersion: '19.0.0',
        },
        'react-native': {
          singleton: true,
          version: '0.80.0',
          requiredVersion: '0.80.0',
        },
        [pkg]: { singleton: true, version: '1.0.0', strictVersion: true },
      },
      packageJson: { dependencies: { [pkg]: dependency } },
      packages: {
        react: {},
        'react-native': {},
        'react-native/Libraries/Network/RCTNetworking': {},
        [pkg]: hostCopy,
      },
      early: ['react', 'react-native'],
    });
  }

  it.each(gitReferences)(
    'loads its own eager copy with strictVersion for the git ref %s',
    async (dependency) => {
      const host = start(dependency);

      await expect(host.state.init).resolves.toBeDefined();
      expect(host.registry.getModuleFromRegistry('lodash')).toEqual(hostCopy);
    },
  );

  it.each([gitReferences[0], gitReferences[3]])(
    'loads its own early React singleton synchronously for the git ref %s',
    async (dependency) => {
      const host = start(dependency, 'react');

      expect(host.registry.getModuleFromRegistry('react')).toBe(hostCopy);
      await expect(host.state.init).resolves.toBeDefined();
    },
  );

  it('rejects its own copy when a git semver range does not match', async () => {
    const host = start('github:org/repo#semver:^2.0.0');

    await expect(host.state.init).rejects.toThrow(
      versionMismatch('lodash', '^2.0.0'),
    );
  });
});
