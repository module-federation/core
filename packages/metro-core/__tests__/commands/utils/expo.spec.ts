import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ConfigT } from 'metro-config';
import type { CustomResolver, Resolution } from 'metro-resolver';
import { afterAll, afterEach, describe, expect, it } from '@rstest/core';
import {
  loadExpoEnv,
  withExpoCliDefaults,
} from '../../../src/commands/utils/expo';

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
  function createExpoStore(name: string, sdk: 'current' | 'legacy') {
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
      sdk === 'current' ? EXPO_ENV_WITH_ORIGINAL_ENV : EXPO_ENV,
    );
    writeFile(path.join(storeModules, '@expo/metro-config/package.json'), '{}');
    if (sdk === 'current') {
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

  const { storeModules, expoDir } = createExpoStore('store', 'current');
  const streamsPolyfill = path.join(expoDir, 'virtual/streams.js');
  const expoProject = createProject('project', expoDir);
  const legacyStore = createExpoStore('legacy-store', 'legacy');
  const legacyProject = createProject('legacy-project', legacyStore.expoDir);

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

  afterEach(() => {
    delete process.env.EXPO_PUBLIC_FIXTURE;
    delete process.env.EXPO_PUBLIC_KEPT;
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
      resolver: { resolveRequest: overrides.resolveRequest },
      serializer: {
        getPolyfills: () => overrides.polyfills ?? ['/polyfills/console.js'],
      },
      server: { unstable_serverRoot: tmpDir },
    } as unknown as ConfigT;
  }

  // Metro's own resolution, reduced to relative paths and the node_modules
  // lookup from the importing module
  const resolveFromOrigin: CustomResolver = (context, moduleName) => {
    let dir = path.dirname(context.originModulePath);
    if (moduleName.startsWith('.')) {
      const filePath = `${path.resolve(dir, moduleName)}.js`;
      if (fs.existsSync(filePath)) {
        return { type: 'sourceFile', filePath };
      }
      throw new Error(`Cannot find module '${moduleName}'`);
    }
    while (dir.startsWith(tmpDir)) {
      const base = path.join(dir, 'node_modules', moduleName);
      const filePath = [`${base}.js`, path.join(base, 'index.js')].find(
        (candidate) => fs.existsSync(candidate),
      );
      if (filePath) {
        return { type: 'sourceFile', filePath };
      }
      dir = path.dirname(dir);
    }
    throw new Error(`Cannot find module '${moduleName}'`);
  };

  function resolve(
    config: ConfigT,
    moduleName: string,
    originModulePath = path.join(expoProject, 'index.js'),
  ) {
    const context = {
      originModulePath,
      resolveRequest: resolveFromOrigin,
    } as unknown as ResolutionContext;
    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    return config.resolver.resolveRequest!(context, moduleName, 'ios');
  }

  it('resolves the dependencies of expo that the project cannot resolve', () => {
    const config = withExpoCliDefaults(createConfig(expoProject));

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

  it('reports the original failure for a module that expo does not depend on', () => {
    const config = withExpoCliDefaults(createConfig(expoProject));

    // a required peer dependency has to be installed by the project
    expect(() => resolve(config, 'react')).toThrow(
      /Cannot find module 'react'/,
    );
    expect(() => resolve(config, 'left-pad')).toThrow(
      /Cannot find module 'left-pad'/,
    );
  });

  it('does not resolve the Node-only dependencies of expo for the project', () => {
    const config = withExpoCliDefaults(createConfig(expoProject));

    expect(() => resolve(config, '@expo/config')).toThrow(
      /Cannot find module '@expo\/config'/,
    );
  });

  it('resolves the app of expo/AppEntry.js from the project', () => {
    const config = withExpoCliDefaults(createConfig(expoProject));

    expect(
      resolve(config, '../../App', path.join(expoDir, 'AppEntry.js')),
    ).toEqual({
      type: 'sourceFile',
      filePath: path.join(expoProject, 'App.js'),
    });
  });

  it("prefers the resolution of the project's own resolver", () => {
    const resolution: Resolution = {
      type: 'sourceFile',
      filePath: '/shared/runtime.js',
    };
    const config = withExpoCliDefaults(
      createConfig(expoProject, {
        resolveRequest: () => resolution,
      }),
    );

    expect(resolve(config, '@babel/runtime/helpers/extends')).toBe(resolution);
  });

  it("adds Expo's streams polyfill to a host once", () => {
    const getPolyfills = (polyfills: string[]) =>
      withExpoCliDefaults(
        createConfig(expoProject, { polyfills }),
      ).serializer.getPolyfills({ platform: 'ios' });

    expect(getPolyfills(['/polyfills/console.js'])).toEqual([
      '/polyfills/console.js',
      streamsPolyfill,
    ]);
    expect(getPolyfills(['/polyfills/console.js', streamsPolyfill])).toEqual([
      '/polyfills/console.js',
      streamsPolyfill,
    ]);
    // the plugin removes the polyfills of a remote
    expect(getPolyfills([])).toEqual([]);
  });

  it('serves from the project, where the bundle expects its assets', () => {
    const config = withExpoCliDefaults(createConfig(expoProject));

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
      const [store] = withExpoCliDefaults(
        createConfig(expoProject, { cacheStores: [createMemoryStore()] }),
      ).cacheStores;
      const key = Buffer.from('transform-key');

      process.env.EXPO_PUBLIC_FIXTURE = 'v1';
      await store.set(key, transformResult('v1') as never);
      process.env.EXPO_PUBLIC_KEPT = 'unrelated';
      expect(await store.get(key)).toEqual(transformResult('v1'));

      process.env.EXPO_PUBLIC_FIXTURE = 'v2';
      expect(await store.get(key)).toBeNull();
    });

    it('wraps a cache store once', () => {
      const [store] = withExpoCliDefaults(
        createConfig(expoProject, { cacheStores: [createMemoryStore()] }),
      ).cacheStores;

      expect(
        withExpoCliDefaults(createConfig(expoProject, { cacheStores: [store] }))
          .cacheStores[0],
      ).toBe(store);
    });

    it('keeps the cache stores when cache vary is off or unavailable', () => {
      const cacheStores = [createMemoryStore()];

      expect(
        withExpoCliDefaults(createConfig(legacyProject, { cacheStores }))
          .cacheStores,
      ).toBe(cacheStores);

      process.env.EXPO_NO_CACHE_VARY = 'true';
      expect(
        withExpoCliDefaults(createConfig(expoProject, { cacheStores }))
          .cacheStores,
      ).toBe(cacheStores);
    });
  });

  it('leaves the config of a project without expo as is', () => {
    const config = createConfig(bareProject);

    expect(withExpoCliDefaults(config)).toBe(config);
  });

  it('leaves a project that does not use the expo of its workspace as is', () => {
    const config = createConfig(workspaceBareProject);

    expect(withExpoCliDefaults(config)).toBe(config);

    loadExpoEnv(workspaceBareProject, false);
    expect(process.env.EXPO_PUBLIC_FIXTURE).toBeUndefined();
    expect(process.env.__EXPO_ENV_LOADED).toBeUndefined();
  });

  it('loads the env files of the mode that is bundled', () => {
    loadExpoEnv(expoProject, false);
    expect(process.env.EXPO_PUBLIC_FIXTURE).toBe(`${expoProject}:production`);

    loadExpoEnv(expoProject, true);
    expect(process.env.EXPO_PUBLIC_FIXTURE).toBe(`${expoProject}:development`);
  });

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
});
