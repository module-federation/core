import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createContext, runInContext } from 'node:vm';
import type { ConfigT } from 'metro-config';
import type { CustomResolver, Resolution } from 'metro-resolver';
import MetroResolver from 'metro-resolver';
import { afterAll, afterEach, describe, expect, it } from '@rstest/core';
import {
  getExpoDevEnvModuleCode,
  getExpoPublicEnvSnapshot,
  getExpoBundleOptions,
  loadExpoEnv,
  withExpoCliDefaults,
  withExpoStreamsPolyfill,
} from '../../../src/commands/utils/expo';

// a CommonJS module whose exports a named import does not find
const {
  FailedToResolveNameError,
  InvalidPackageError,
  resolve: resolveWithMetro,
} = MetroResolver;

type ResolutionContext = Parameters<CustomResolver>[0];
type CacheStore = ConfigT['cacheStores'][number];

function writeFile(filePath: string, contents: string) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, contents);
}

// `@expo/env`, reduced to the marker that it leaves for child processes
const EXPO_ENV = `
const LOADED = '__EXPO_ENV_LOADED';
exports.loadProjectEnv = (projectRoot, { mode }) => {
  if (process.env[LOADED]) return;
  process.env.EXPO_PUBLIC_FIXTURE = projectRoot + ':' + mode;
  // what an env file reads when it refers to \${NODE_ENV}
  process.env.EXPO_PUBLIC_NODE_ENV = String(process.env.NODE_ENV);
  process.env[LOADED] = JSON.stringify(['EXPO_PUBLIC_FIXTURE']);
};`;
const EXPO_ENV_WITH_ORIGINAL_ENV = `${EXPO_ENV}
exports.getOriginalEnv = () => {
  const env = { ...process.env };
  for (const key of JSON.parse(env[LOADED] || '[]')) delete env[key];
  delete env[LOADED];
  return env;
};`;

// The contract of Expo's VaryingCacheStore, reduced to the base entry: a
// transform result that recorded other values than the current ones misses.
const VARYING_CACHE_STORE = `
class VaryingCacheStore {
  constructor(inner) { this.inner = inner; }
  async get(key) {
    const value = await this.inner.get(key);
    const dims = (value && value.output[0].data.expoCacheVary) || [];
    return dims.every((dim) => dim.fp === String(process.env[dim.name]))
      ? value
      : null;
  }
  set(key, value) { return this.inner.set(key, value); }
  clear() { return this.inner.clear(); }
}
exports.VaryingCacheStore = VaryingCacheStore;`;

describe('Expo CLI defaults for the bundle commands', () => {
  const tmpDir = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'mf-metro-expo-')),
  );

  // pnpm layout: the project links to expo in the store, and the dependencies
  // of expo are only installed next to it there
  function createExpoStore(name: string, metroConfigVersion: string) {
    // SDK 58 added what tells a parent's env files apart and the cache store
    const isCurrent = metroConfigVersion.startsWith('58.');
    const storeModules = path.join(tmpDir, name, 'node_modules');
    const expoDir = path.join(storeModules, 'expo');
    writeFile(
      path.join(expoDir, 'package.json'),
      JSON.stringify({
        name: 'expo',
        dependencies: {
          '@babel/runtime': '*',
          '@expo/cli': '*',
          '@expo/config': '*',
          '@expo/metro-config': '*',
          'not-installed': '*',
        },
        peerDependencies: { react: '*', 'react-native-webview': '*' },
        peerDependenciesMeta: { 'react-native-webview': { optional: true } },
      }),
    );
    writeFile(path.join(expoDir, 'virtual/streams.js'), '');
    writeFile(path.join(expoDir, 'AppEntry.js'), '');
    for (const dependency of [
      '@babel/runtime',
      '@expo/config',
      'react-native-webview',
      'react',
    ]) {
      writeFile(path.join(storeModules, dependency, 'package.json'), '{}');
      writeFile(path.join(storeModules, dependency, 'index.js'), '');
    }
    writeFile(path.join(storeModules, '@babel/runtime/helpers/extends.js'), '');
    // the CLI declares `@expo/env`, which pnpm installs next to it
    writeFile(path.join(storeModules, '@expo/cli/package.json'), '{}');
    writeFile(path.join(storeModules, '@expo/env/package.json'), '{}');
    writeFile(
      path.join(storeModules, '@expo/env/index.js'),
      isCurrent ? EXPO_ENV_WITH_ORIGINAL_ENV : EXPO_ENV,
    );
    writeFile(
      path.join(storeModules, '@expo/metro-config/package.json'),
      JSON.stringify({ version: metroConfigVersion }),
    );
    if (isCurrent) {
      writeFile(
        path.join(
          storeModules,
          '@expo/metro-config/build/cache-vary/VaryingCacheStore.js',
        ),
        VARYING_CACHE_STORE,
      );
    }
    return { storeModules, expoDir };
  }

  function linkExpo(dir: string, expoDir: string) {
    fs.mkdirSync(path.join(dir, 'node_modules'), { recursive: true });
    fs.symlinkSync(expoDir, path.join(dir, 'node_modules/expo'), 'junction');
  }

  function createProject(name: string, expoDir: string) {
    const projectRoot = path.join(tmpDir, name);
    writeFile(
      path.join(projectRoot, 'package.json'),
      JSON.stringify({ dependencies: { expo: '*' } }),
    );
    writeFile(path.join(projectRoot, 'App.js'), '');
    linkExpo(projectRoot, expoDir);
    return projectRoot;
  }

  const { storeModules, expoDir } = createExpoStore('store', '58.0.25');
  const streamsPolyfill = path.join(expoDir, 'virtual/streams.js');
  const expoProject = createProject('project', expoDir);
  // SDK 53
  const legacyStore = createExpoStore('legacy-store', '0.20.10');
  const legacyProject = createProject('legacy-project', legacyStore.expoDir);
  // expo 53.0.1
  const firstLegacyStore = createExpoStore('first-legacy-store', '0.20.9');
  const firstLegacyProject = createProject(
    'first-legacy-project',
    firstLegacyStore.expoDir,
  );

  const bareProject = path.join(tmpDir, 'bare');
  fs.mkdirSync(bareProject);

  // a workspace whose root installs expo for another app
  const workspace = path.join(tmpDir, 'workspace');
  linkExpo(workspace, expoDir);
  const workspaceBareProject = path.join(workspace, 'apps/bare');
  writeFile(
    path.join(workspaceBareProject, 'package.json'),
    JSON.stringify({ dependencies: { 'react-native': '*' } }),
  );

  afterAll(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const nodeEnv = process.env.NODE_ENV;

  afterEach(() => {
    process.env.NODE_ENV = nodeEnv;
    delete process.env.EXPO_NO_CLIENT_ENV_VARS;
    delete process.env.EXPO_PUBLIC_NODE_ENV;
    delete process.env.EXPO_PUBLIC_FIXTURE;
    delete process.env.EXPO_PUBLIC_KEPT;
    delete process.env.EXPO_PUBLIC_REVIEW_SHELL_ONLY;
    delete process.env.__EXPO_ENV_LOADED;
    delete process.env.EXPO_NO_CACHE_VARY;
  });

  function createConfig(
    projectRoot: string,
    overrides: {
      polyfills?: string[];
      resolveRequest?: CustomResolver;
      cacheStores?: CacheStore[];
    } = {},
  ) {
    return {
      projectRoot,
      cacheStores: overrides.cacheStores ?? [],
      cacheVersion: 'metro',
      resolver: { resolveRequest: overrides.resolveRequest },
      serializer: {
        getPolyfills: () => overrides.polyfills ?? ['/polyfills/console.js'],
      },
      server: { unstable_serverRoot: tmpDir },
    } as unknown as ConfigT;
  }

  // the context that Metro resolves with, reading the fixture from disk
  function createMetroContext(
    originModulePath: string,
    resolveRequest: CustomResolver,
  ) {
    const readPackage = (packageJsonPath: string) =>
      fs.existsSync(packageJsonPath)
        ? JSON.parse(fs.readFileSync(packageJsonPath, 'utf-8'))
        : null;
    return {
      allowHaste: false,
      assetExts: new Set<string>(),
      customResolverOptions: {},
      disableHierarchicalLookup: false,
      doesFileExist: (filePath: string) => fs.existsSync(filePath),
      extraNodeModules: null,
      fileSystemLookup: (filePath: string) => {
        const stats = fs.statSync(filePath, { throwIfNoEntry: false });
        return stats
          ? {
              exists: true,
              type: stats.isDirectory() ? 'd' : 'f',
              realPath: fs.realpathSync(filePath),
            }
          : { exists: false };
      },
      getPackage: readPackage,
      getPackageForModule: (modulePath: string) => {
        for (
          let dir = path.dirname(modulePath);
          dir.startsWith(tmpDir);
          dir = path.dirname(dir)
        ) {
          const packageJson = readPackage(path.join(dir, 'package.json'));
          if (packageJson) {
            return {
              packageJson,
              packageRelativePath: path.relative(dir, modulePath),
              rootPath: dir,
            };
          }
        }
        return null;
      },
      mainFields: ['main'],
      nodeModulesPaths: [],
      originModulePath,
      preferNativePlatform: false,
      redirectModulePath: (modulePath: string) => modulePath,
      resolveAsset: () => undefined,
      resolveHasteModule: () => undefined,
      resolveHastePackage: () => undefined,
      resolveRequest,
      sourceExts: ['js'],
      unstable_conditionNames: [],
      unstable_conditionsByPlatform: {},
      unstable_enablePackageExports: false,
      unstable_logWarning: () => undefined,
    } as unknown as ResolutionContext;
  }

  // resolves like Metro does: through the resolver of the config, which gets
  // Metro's own resolution to delegate to
  function resolve(
    config: ConfigT,
    moduleName: string,
    originModulePath = path.join(expoProject, 'index.js'),
  ) {
    return resolveWithMetro(
      createMetroContext(
        originModulePath,
        config.resolver.resolveRequest as CustomResolver,
      ),
      moduleName,
      'ios',
    );
  }

  // the defaults of an app whose Metro project is the app itself
  const withDefaults = (
    appRoot: string,
    overrides?: Parameters<typeof createConfig>[1],
  ) => withExpoCliDefaults(createConfig(appRoot, overrides), appRoot);

  it('resolves the dependencies of expo that the app cannot resolve', () => {
    const config = withDefaults(expoProject);

    expect(resolve(config, '@babel/runtime/helpers/extends')).toEqual({
      type: 'sourceFile',
      filePath: path.join(storeModules, '@babel/runtime/helpers/extends.js'),
    });
    // an optional peer dependency can be installed next to expo only
    expect(resolve(config, 'react-native-webview')).toEqual({
      type: 'sourceFile',
      filePath: path.join(storeModules, 'react-native-webview/index.js'),
    });
  });

  it('reports the failure of the app for a module that expo cannot provide', () => {
    const config = withDefaults(expoProject);
    const failure = (moduleName: string) => {
      try {
        resolve(config, moduleName);
      } catch (error) {
        return error;
      }
      return undefined;
    };

    // a required peer dependency has to be installed by the app
    expect(failure('react')).toBeInstanceOf(FailedToResolveNameError);
    expect(failure('left-pad')).toBeInstanceOf(FailedToResolveNameError);
    // a dependency of expo that is not installed: the lookup from the app is
    // reported, not the one from expo
    expect(failure('not-installed')).toMatchObject({
      dirPaths: expect.arrayContaining([
        path.join(expoProject, 'node_modules'),
      ]),
    });
  });

  it('does not resolve the Node-only dependencies of expo for the app', () => {
    const config = withDefaults(expoProject);

    expect(() => resolve(config, '@expo/config')).toThrow(
      FailedToResolveNameError,
    );
  });

  it('resolves the app of expo/AppEntry.js from the app', () => {
    const config = withDefaults(expoProject);

    expect(
      resolve(config, '../../App', path.join(expoDir, 'AppEntry.js')),
    ).toEqual({
      type: 'sourceFile',
      filePath: path.join(expoProject, 'App.js'),
    });
  });

  it("prefers the resolution of the app's own resolver", () => {
    const resolution: Resolution = {
      type: 'sourceFile',
      filePath: '/shared/runtime.js',
    };
    const config = withDefaults(expoProject, {
      resolveRequest: () => resolution,
    });

    expect(resolve(config, '@babel/runtime/helpers/extends')).toBe(resolution);
  });

  it("resolves the specifier that the app's own resolver asked for", () => {
    const config = withDefaults(expoProject, {
      resolveRequest: (context, moduleName, platform) =>
        context.resolveRequest(
          context,
          moduleName === 'legacy-helper'
            ? '@babel/runtime/helpers/extends'
            : moduleName,
          platform,
        ),
    });

    expect(resolve(config, 'legacy-helper')).toEqual({
      type: 'sourceFile',
      filePath: path.join(storeModules, '@babel/runtime/helpers/extends.js'),
    });
  });

  it('reports a broken package of the app instead of using the one of expo', () => {
    const brokenProject = createProject('broken-project', expoDir);
    writeFile(
      path.join(
        brokenProject,
        'node_modules/react-native-webview/package.json',
      ),
      JSON.stringify({ main: './missing.js' }),
    );
    const config = withDefaults(brokenProject);

    expect(() =>
      resolve(
        config,
        'react-native-webview',
        path.join(brokenProject, 'index.js'),
      ),
    ).toThrow(InvalidPackageError);
  });

  describe('streams polyfill of a host', () => {
    const getPolyfills = (appRoot: string, polyfills: string[]) =>
      withExpoStreamsPolyfill(
        createConfig(appRoot, { polyfills }),
        appRoot,
      ).serializer.getPolyfills({ platform: 'ios' });

    it('is added once', () => {
      expect(getPolyfills(expoProject, ['/polyfills/console.js'])).toEqual([
        '/polyfills/console.js',
        streamsPolyfill,
      ]);
      expect(
        getPolyfills(expoProject, ['/polyfills/console.js', streamsPolyfill]),
      ).toEqual(['/polyfills/console.js', streamsPolyfill]);
    });

    it('is added to a host that lists its polyfills elsewhere', () => {
      // `serializer.polyfillModuleNames` leaves `getPolyfills` empty
      expect(getPolyfills(expoProject, [])).toEqual([streamsPolyfill]);
    });

    it('includes the streams polyfill for Expo 53.0.0 and 53.0.1 too', () => {
      // The generated Federation transformer rewrites the helper require that
      // older @expo/metro-config injects into this script.
      expect(getPolyfills(legacyProject, [])).toEqual([
        path.join(legacyStore.expoDir, 'virtual/streams.js'),
      ]);
      expect(getPolyfills(firstLegacyProject, [])).toEqual([
        path.join(firstLegacyStore.expoDir, 'virtual/streams.js'),
      ]);
    });

    it('is left out of an app without expo', () => {
      const config = createConfig(bareProject);

      expect(withExpoStreamsPolyfill(config, bareProject)).toBe(config);
    });
  });

  describe('development environment snapshot', () => {
    it.each([
      ['host', 'remote'],
      ['remote', 'host'],
    ])('isolates snapshots loaded %s then %s in one realm', (first, second) => {
      const publicEnv = { EXPO_PUBLIC_VALUE: 'runtime' };
      const context = createContext({ process: { env: publicEnv } });
      const snapshots: Record<string, string> = {};
      for (const owner of [first, second]) {
        const module = { exports: {} as { env: Record<string, string> } };
        context.module = module;
        const env = { EXPO_PUBLIC_VALUE: owner };
        const code = getExpoDevEnvModuleCode(env);
        env.EXPO_PUBLIC_VALUE = 'changed after generation';
        runInContext(code, context);
        snapshots[owner] = module.exports.env.EXPO_PUBLIC_VALUE;
      }
      expect(snapshots).toEqual({ host: 'host', remote: 'remote' });
      expect(publicEnv).toEqual({ EXPO_PUBLIC_VALUE: 'runtime' });
    });

    it('sorts and snapshots only public Expo variables', () => {
      const env = {
        EXPO_PUBLIC_ZEBRA: 'z',
        EXPO_PUBLIC_ALPHA: 'a',
        NODE_ENV: 'development',
        EXPO_PRIVATE: 'secret',
        EXPO_PUBLIC_EMPTY: '',
      } as NodeJS.ProcessEnv;

      expect(getExpoPublicEnvSnapshot(env)).toEqual({
        EXPO_PUBLIC_ALPHA: 'a',
        EXPO_PUBLIC_EMPTY: '',
        EXPO_PUBLIC_ZEBRA: 'z',
      });
      expect(getExpoDevEnvModuleCode(env)).toBe(
        'module.exports = { env: {"EXPO_PUBLIC_ALPHA":"a","EXPO_PUBLIC_EMPTY":"","EXPO_PUBLIC_ZEBRA":"z"} };',
      );
    });
  });

  it("serves from Metro's project root, where the bundle expects its assets", () => {
    const config = withDefaults(expoProject);

    expect(config.server.unstable_serverRoot).toBe(expoProject);
  });

  describe('transform cache', () => {
    function createMemoryStore(): CacheStore {
      const entries = new Map<string, unknown>();
      return {
        get: (key: Buffer) => entries.get(key.toString('hex')),
        set: (key: Buffer, value: unknown) => {
          entries.set(key.toString('hex'), value);
        },
        clear: () => entries.clear(),
      } as unknown as CacheStore;
    }

    // a transform result in which Expo's transformer inlined a variable
    const transformResult = (value: string) => ({
      output: [
        {
          data: {
            expoCacheVary: [
              { scheme: 'env', name: 'EXPO_PUBLIC_FIXTURE', fp: value },
            ],
          },
        },
      ],
    });

    it('misses when a value that the transformer inlined changed', async () => {
      const [store] = withDefaults(expoProject, {
        cacheStores: [createMemoryStore()],
      }).cacheStores;
      const key = Buffer.from('transform-key');

      process.env.EXPO_PUBLIC_FIXTURE = 'v1';
      await store.set(key, transformResult('v1') as never);
      process.env.EXPO_PUBLIC_KEPT = 'unrelated';
      expect(await store.get(key)).toEqual(transformResult('v1'));

      process.env.EXPO_PUBLIC_FIXTURE = 'v2';
      expect(await store.get(key)).toBeNull();
    });

    it('wraps a cache store once', () => {
      const [store] = withDefaults(expoProject, {
        cacheStores: [createMemoryStore()],
      }).cacheStores;

      expect(
        withDefaults(expoProject, { cacheStores: [store] }).cacheStores[0],
      ).toBe(store);
    });

    it('uses another cache when a public variable changed before SDK 58', () => {
      const cacheStores = [createMemoryStore()];
      const getCache = () => {
        const config = withDefaults(legacyProject, { cacheStores });
        expect(config.cacheStores).toBe(cacheStores);
        return config.cacheVersion;
      };

      process.env.EXPO_PUBLIC_FIXTURE = 'v1';
      const cache = getCache();
      expect(getCache()).toBe(cache);

      process.env.EXPO_PUBLIC_FIXTURE = 'v2';
      expect(getCache()).not.toBe(cache);

      // the same variables give the same cache, in whatever order they were set
      delete process.env.EXPO_PUBLIC_FIXTURE;
      process.env.EXPO_PUBLIC_KEPT = 'kept';
      process.env.EXPO_PUBLIC_FIXTURE = 'v1';
      const cacheWithBoth = getCache();
      expect(cacheWithBoth).not.toBe(cache);
      delete process.env.EXPO_PUBLIC_KEPT;
      process.env.EXPO_PUBLIC_KEPT = 'kept';
      expect(getCache()).toBe(cacheWithBoth);
    });

    it('keeps the cache as is when cache vary is off', () => {
      const cacheStores = [createMemoryStore()];
      process.env.EXPO_NO_CACHE_VARY = 'true';
      process.env.EXPO_PUBLIC_FIXTURE = 'v1';

      for (const appRoot of [expoProject, legacyProject]) {
        const config = withDefaults(appRoot, { cacheStores });

        expect(config.cacheStores).toBe(cacheStores);
        expect(config.cacheVersion).toBe('metro');
      }
    });
  });

  it('leaves the config of an app without expo as is', () => {
    const config = createConfig(bareProject);

    expect(withExpoCliDefaults(config, bareProject)).toBe(config);
  });

  it('leaves an app that does not use the expo of its workspace as is', () => {
    const config = createConfig(workspaceBareProject);

    expect(withExpoCliDefaults(config, workspaceBareProject)).toBe(config);
    expect(withExpoStreamsPolyfill(config, workspaceBareProject)).toBe(config);

    loadExpoEnv(workspaceBareProject, false);
    expect(process.env.EXPO_PUBLIC_FIXTURE).toBeUndefined();
    expect(process.env.__EXPO_ENV_LOADED).toBeUndefined();
    expect(process.env.NODE_ENV).toBe(nodeEnv);
  });

  it('goes by the app, not by the project root of Metro', () => {
    // a bare app that bundles from the root of an Expo workspace
    const expoRootConfig = createConfig(expoProject);
    expect(withExpoCliDefaults(expoRootConfig, bareProject)).toBe(
      expoRootConfig,
    );

    // an Expo app that bundles from a root without expo
    const bareRootConfig = withExpoCliDefaults(
      createConfig(bareProject),
      expoProject,
    );
    expect(resolve(bareRootConfig, '@babel/runtime/helpers/extends')).toEqual({
      type: 'sourceFile',
      filePath: path.join(storeModules, '@babel/runtime/helpers/extends.js'),
    });
    expect(bareRootConfig.server.unstable_serverRoot).toBe(bareProject);
  });

  it('loads the env files of the mode that is bundled', () => {
    loadExpoEnv(expoProject, false);
    expect(process.env.EXPO_PUBLIC_FIXTURE).toBe(`${expoProject}:production`);

    loadExpoEnv(expoProject, true);
    expect(process.env.EXPO_PUBLIC_FIXTURE).toBe(`${expoProject}:development`);
  });

  it.each([
    ['SDK 58', expoProject],
    ['SDK 53', legacyProject],
  ])(
    'sets NODE_ENV to the mode before the env files are read (%s)',
    (_sdk, appRoot) => {
      loadExpoEnv(appRoot, false);
      expect(process.env.EXPO_PUBLIC_NODE_ENV).toBe('production');
      expect(process.env.NODE_ENV).toBe('production');

      delete process.env.__EXPO_ENV_LOADED;
      loadExpoEnv(appRoot, true);
      expect(process.env.EXPO_PUBLIC_NODE_ENV).toBe('development');
    },
  );

  it('replaces what a parent Expo CLI loaded from env files', () => {
    process.env.EXPO_PUBLIC_FIXTURE = 'parent';
    process.env.EXPO_PUBLIC_KEPT = 'set';
    process.env.__EXPO_ENV_LOADED = JSON.stringify(['EXPO_PUBLIC_FIXTURE']);

    loadExpoEnv(expoProject, false);

    expect(process.env.EXPO_PUBLIC_FIXTURE).toBe(`${expoProject}:production`);
    expect(process.env.EXPO_PUBLIC_KEPT).toBe('set');
  });

  it('keeps what a parent loaded when @expo/env cannot tell it apart', () => {
    process.env.EXPO_PUBLIC_FIXTURE = 'parent';
    process.env.__EXPO_ENV_LOADED = JSON.stringify(['EXPO_PUBLIC_FIXTURE']);

    loadExpoEnv(legacyProject, false);

    expect(process.env.EXPO_PUBLIC_FIXTURE).toBe('parent');
  });

  it('keeps the reads of public variables when the app opts out of inlining', () => {
    const preserved = { customTransformOptions: { preserveEnvVars: true } };

    expect(getExpoBundleOptions(expoProject, false)).toEqual({});

    process.env.EXPO_NO_CLIENT_ENV_VARS = '1';
    expect(getExpoBundleOptions(expoProject, false)).toEqual(preserved);
    // Expo CLI does not inline in a development bundle
    expect(getExpoBundleOptions(expoProject, true)).toEqual({});
    expect(getExpoBundleOptions(bareProject, false)).toEqual({});
  });
});
