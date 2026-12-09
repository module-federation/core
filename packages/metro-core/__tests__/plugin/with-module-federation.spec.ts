import path from 'node:path';
import { createContext, runInContext } from 'node:vm';
import { vol } from 'memfs';
import { afterEach, beforeEach, describe, expect, it, rs } from '@rstest/core';

rs.mock('node:fs', () => {
  const memfs = require('memfs').fs;
  return { ...memfs, default: memfs };
});

rs.mock('../../src/plugin/babel-transformer', () => ({
  createBabelTransformer: rs.fn(
    ({ tmpDirPath }: { tmpDirPath: string }) =>
      `${tmpDirPath}/babel-transformer.js`,
  ),
}));

import { toPosixPath } from '../../src/plugin/helpers';
import { withModuleFederation } from '../../src/plugin';

let projectCount = 0;

function createProjectRoot() {
  projectCount += 1;
  const projectRoot = `/virtual/metro-core-${projectCount}`;
  vol.fromJSON({
    [path.join(projectRoot, 'index.js')]: 'console.log("hello");',
    [path.join(projectRoot, 'babel-transformer.js')]: '',
    [path.join(projectRoot, 'package.json')]: JSON.stringify({
      dependencies: {
        react: '19.1.0',
        'react-native': '0.80.0',
      },
    }),
  });
  return projectRoot;
}

function getValidConfig() {
  return {
    name: 'MetroHost',
    remotes: {},
    shared: {
      react: {
        singleton: true,
        eager: true,
        version: '19.1.0',
        requiredVersion: '19.1.0',
      },
      'react-native': {
        singleton: true,
        eager: true,
        version: '0.80.0',
        requiredVersion: '0.80.0',
      },
    },
  };
}

function createMetroConfig(projectRoot: string) {
  return {
    projectRoot,
    serializer: {
      getModulesRunBeforeMainModule: rs.fn(() => []),
      getPolyfills: rs.fn(() => []),
    },
    transformer: {
      babelTransformerPath: path.join(projectRoot, 'babel-transformer.js'),
    },
    resolver: {},
    server: {},
  } as any;
}

describe('withModuleFederation', () => {
  const originalArgv = process.argv.slice();

  beforeEach(() => {
    process.argv[2] = 'start';
  });

  afterEach(() => {
    process.argv = originalArgv.slice();
    delete (global as any).__METRO_FEDERATION_CONFIG;
    delete (global as any).__METRO_FEDERATION_HOST_ENTRY_PATH;
    delete (global as any).__METRO_FEDERATION_REMOTE_ENTRY_PATH;
    delete (global as any).__METRO_FEDERATION_MANIFEST_PATH;
    vol.reset();
    rs.restoreAllMocks();
  });

  it.each([
    ['host', 'remote'],
    ['remote', 'host'],
  ])('keeps env values when configs load %s then %s', async (first, second) => {
    const original = process.env.EXPO_PUBLIC_VALUE;
    const runtimeEnv = { EXPO_PUBLIC_VALUE: 'runtime' };
    const realm = createContext({ process: { env: runtimeEnv } });
    const configs = new Map<string, ReturnType<typeof withModuleFederation>>();
    try {
      for (const owner of [first, second]) {
        process.argv = ['node', 'cli', 'bundle-mf-' + owner, '--dev', 'true'];
        process.env.EXPO_PUBLIC_VALUE = owner;
        const projectRoot = createProjectRoot();
        configs.set(
          owner,
          withModuleFederation(createMetroConfig(projectRoot), {
            ...getValidConfig(),
            name: owner,
            ...(owner === 'remote'
              ? { exposes: { './app': './index.js' } }
              : {}),
            dts: false,
          }),
        );
      }
      // Resolving either config after another build must not reread its env.
      process.env.EXPO_PUBLIC_VALUE = 'another-build';
      const modules: Record<string, { env: Record<string, string> }> = {};
      for (const owner of [second, first]) {
        const config = configs.get(owner)!;
        const bundler = {
          getDependencyGraph: async () => ({
            _fileSystem: { getSha1: () => 'source' },
          }),
          transformFile: async (
            _file: string,
            _options: unknown,
            source?: Buffer,
          ) => source?.toString(),
        };
        config.server.enhanceMiddleware(() => {}, {
          getBundler: () => ({ getBundler: () => bundler }),
        } as never);
        await config.transformer.getTransformOptions(
          [],
          {} as never,
          async () => [],
        );
        const resolved = config.resolver.resolveRequest!(
          {
            originModulePath: path.join(config.projectRoot, 'index.js'),
          } as never,
          'expo/virtual/env',
          'ios',
        );
        if (resolved.type !== 'sourceFile')
          throw Error('Expected an env module');
        const code = await bundler.transformFile(resolved.filePath, {});
        const module = { exports: {} as { env: Record<string, string> } };
        realm.module = module;
        runInContext(code!, realm);
        modules[owner] = module.exports;
      }
      expect(modules.host.env.EXPO_PUBLIC_VALUE).toBe('host');
      expect(modules.remote.env.EXPO_PUBLIC_VALUE).toBe('remote');
      expect(runtimeEnv).toEqual({ EXPO_PUBLIC_VALUE: 'runtime' });
    } finally {
      if (original === undefined) delete process.env.EXPO_PUBLIC_VALUE;
      else process.env.EXPO_PUBLIC_VALUE = original;
    }
  });

  it('uses runtimePlugins in normalized federation config', () => {
    const projectRoot = createProjectRoot();
    const metroConfig = createMetroConfig(projectRoot);
    const runtimePluginPath = path.join(projectRoot, 'runtime-plugin.js');
    vol.writeFileSync(runtimePluginPath, 'module.exports = () => ({})');

    withModuleFederation(metroConfig, {
      ...getValidConfig(),
      runtimePlugins: [runtimePluginPath],
    } as any);

    const normalized = (global as any).__METRO_FEDERATION_CONFIG;
    const tmpDirPath = path.join(projectRoot, 'node_modules', '.mf');
    expect(normalized.plugins).toContain(
      toPosixPath(path.relative(tmpDirPath, runtimePluginPath)),
    );
  });

  it('warns when deprecated plugins is used', () => {
    const projectRoot = createProjectRoot();
    const metroConfig = createMetroConfig(projectRoot);
    const runtimePluginPath = path.join(projectRoot, 'runtime-plugin.js');
    vol.writeFileSync(runtimePluginPath, 'module.exports = () => ({})');
    const warnSpy = rs
      .spyOn(console, 'warn')
      .mockImplementation(() => undefined);

    withModuleFederation(metroConfig, {
      ...getValidConfig(),
      plugins: [runtimePluginPath],
    } as any);

    expect(warnSpy).toHaveBeenCalled();
    expect(warnSpy.mock.calls.join('\n')).toContain('deprecated');
  });

  it('warns only once when runtime plugin params are provided', () => {
    const projectRoot = createProjectRoot();
    const metroConfig = createMetroConfig(projectRoot);
    const runtimePluginPath = path.join(projectRoot, 'runtime-plugin.js');
    vol.writeFileSync(runtimePluginPath, 'module.exports = () => ({})');
    const warnSpy = rs
      .spyOn(console, 'warn')
      .mockImplementation(() => undefined);

    withModuleFederation(metroConfig, {
      ...getValidConfig(),
      runtimePlugins: [[runtimePluginPath, { answer: 42 }]],
    } as any);

    const warnings = warnSpy.mock.calls
      .flat()
      .filter((entry) => String(entry).includes('runtimePlugins[0][1]'));

    expect(warnings).toHaveLength(1);
  });
});
