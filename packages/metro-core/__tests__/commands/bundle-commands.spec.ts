import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import { afterAll, afterEach, describe, expect, it } from '@rstest/core';
import bundleFederatedHost from '../../src/commands/bundle-host';
import bundleFederatedRemote from '../../src/commands/bundle-remote';
import { withModuleFederation } from '../../src/plugin';

describe('bundle commands in an Expo app', () => {
  const tmpDir = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'mf-metro-commands-')),
  );
  const nodeEnv = process.env.NODE_ENV;

  afterEach(() => {
    process.env.NODE_ENV = nodeEnv;
    delete process.env.EXPO_PUBLIC_FIXTURE;
  });

  afterAll(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  function createExpoApp(name: string) {
    const root = path.join(tmpDir, name);
    const files = {
      'package.json': JSON.stringify({ dependencies: { expo: '*' } }),
      'node_modules/expo/package.json': '{}',
      'node_modules/@expo/cli/package.json': '{}',
      'node_modules/@expo/env/package.json': '{}',
      // `@expo/env`, reduced to one variable that names the env file it read
      'node_modules/@expo/env/index.js': `
        exports.loadProjectEnv = (projectRoot, { mode }) => {
          process.env.EXPO_PUBLIC_FIXTURE = '.env.' + mode;
        };`,
      // a Metro config that records what it could read when it was loaded
      'metro.config.js': `
        require('fs').writeFileSync(
          __dirname + '/config-env.json',
          JSON.stringify({
            fixture: process.env.EXPO_PUBLIC_FIXTURE,
            nodeEnv: process.env.NODE_ENV,
          }),
        );
        module.exports = {};`,
    };
    for (const [file, contents] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), contents);
    }
    return root;
  }

  it.each([
    ['bundle-mf-host', bundleFederatedHost],
    ['bundle-mf-remote', bundleFederatedRemote],
  ] as const)(
    "%s lets the Metro config read the app's env files",
    async (name, command) => {
      const root = createExpoApp(name);
      const noop = () => undefined;
      const cfg = {
        root,
        platforms: {},
        reactNativePath: path.join(root, 'node_modules/react-native'),
        logger: {
          success: noop,
          info: noop,
          warn: noop,
          error: noop,
          debug: noop,
          log: noop,
        },
      };

      // the config is not a Module Federation one, which ends the command
      await expect(
        command([], cfg, { dev: false, platform: 'ios' } as never),
      ).rejects.toThrow('Bundling failed');

      expect(
        JSON.parse(
          fs.readFileSync(path.join(root, 'config-env.json'), 'utf-8'),
        ),
      ).toEqual({ fixture: '.env.production', nodeEnv: 'production' });
    },
  );
});

describe('bundle-mf-remote in a workspace project', () => {
  const localRequire = createRequire(import.meta.url);
  const metroRequire = createRequire(localRequire.resolve('metro'));
  const testGlobal = globalThis as { __MF_REMOTE_TEST_CONFIG__?: unknown };
  // Everything the test or withModuleFederation sets on the global object.
  const globalNames = [
    '__MF_REMOTE_TEST_CONFIG__',
    '__METRO_FEDERATION_CONFIG',
    '__METRO_FEDERATION_ORIGINAL_ENTRY_PATH',
    '__METRO_FEDERATION_HOST_ENTRY_PATH',
    '__METRO_FEDERATION_REMOTE_ENTRY_PATH',
    '__METRO_FEDERATION_MANIFEST_PATH',
    '__METRO_FEDERATION_DTS_ASSETS',
  ];

  it("requests exposed and shared bundles relative to Metro's server root", async () => {
    const workspace = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'mf-metro-remote-')),
    );
    const project = path.join(workspace, 'apps/remote');
    const write = (name: string, contents: string) => {
      const file = path.join(project, name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, contents);
    };
    const argv = [...process.argv];
    const nodeEnv = process.env.NODE_ENV;
    const savedGlobals = globalNames.map(
      (name) =>
        [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
    );
    try {
      write('package.json', '{"name":"remote","version":"1.0.0"}');
      // A real source file can have the same server-relative path as the split bundle.
      write(
        'src/native.js',
        'module.exports = require("../../../exposed/native.bundle");',
      );
      fs.mkdirSync(path.join(workspace, 'exposed'));
      fs.writeFileSync(
        path.join(workspace, 'exposed/native.bundle'),
        'module.exports = 42;',
      );
      write(
        'babel.config.json',
        JSON.stringify({
          presets: [localRequire.resolve('@babel/preset-typescript')],
          plugins: [
            localRequire.resolve('@babel/plugin-transform-modules-commonjs', {
              paths: [localRequire.resolve('@babel/preset-env')],
            }),
          ],
        }),
      );
      write(
        'node_modules/react/package.json',
        '{"name":"react","version":"19.0.0"}',
      );
      write('node_modules/react/index.js', 'module.exports = {};');
      write(
        'node_modules/react-native/package.json',
        '{"name":"react-native","version":"0.80.0"}',
      );
      write('node_modules/react-native/index.js', 'module.exports = {};');
      write('node_modules/react-native/Libraries/Core/InitializeCore.js', '');
      write(
        'node_modules/react-native/Libraries/Network/RCTNetworking.js',
        'module.exports = {};',
      );
      write(
        'node_modules/@module-federation/runtime/index.js',
        'exports.init = () => ({ initializeSharing: () => [] });',
      );
      write(
        'node_modules/@expo/metro-runtime/src/async-require/buildAsyncRequire.js',
        'exports.buildAsyncRequire = () => {};',
      );
      write(
        'metro.config.js',
        'module.exports = globalThis.__MF_REMOTE_TEST_CONFIG__;',
      );

      const config =
        await localRequire('metro-config').getDefaultConfig(project);
      config.watchFolders = [
        workspace,
        path.dirname(
          localRequire.resolve('../../src/modules/metroCorePlugin.ts'),
        ),
        path.dirname(metroRequire.resolve('metro-runtime/package.json')),
      ];
      config.maxWorkers = 1;
      config.resolver.useWatchman = false;
      config.resolver.nodeModulesPaths = [path.join(project, 'node_modules')];
      config.reporter = { update() {} };
      config.transformer.babelTransformerPath = metroRequire.resolve(
        config.transformer.babelTransformerPath,
      );
      config.transformer.asyncRequireModulePath = metroRequire.resolve(
        'metro-runtime/src/modules/asyncRequire',
      );
      config.server.unstable_serverRoot = workspace;
      config.resolver.sourceExts = [...config.resolver.sourceExts, 'bundle'];
      const moduleId = config.serializer.createModuleIdFactory();
      config.serializer.createModuleIdFactory = () => moduleId;
      process.argv[2] = 'bundle-mf-remote';
      testGlobal.__MF_REMOTE_TEST_CONFIG__ = withModuleFederation(config, {
        name: 'remote',
        filename: 'remote.bundle',
        exposes: { './native': './src/native.js' },
        shared: {
          react: { singleton: true, eager: false, requiredVersion: '19.0.0' },
          'react-native': {
            singleton: true,
            eager: false,
            requiredVersion: '0.80.0',
          },
        },
        dts: false,
      });

      const noop = () => undefined;
      await bundleFederatedRemote(
        [],
        {
          root: project,
          platforms: {},
          reactNativePath: path.join(project, 'node_modules/react-native'),
          logger: {
            success: noop,
            info: noop,
            warn: noop,
            error: noop,
            debug: noop,
            log: noop,
          },
        } as never,
        { dev: false, platform: 'ios' } as never,
      );

      const output = path.join(project, 'dist/ios');
      const container = fs.readFileSync(
        path.join(output, 'remote.bundle'),
        'utf-8',
      );
      const runtime = fs.readFileSync(
        metroRequire.resolve('metro-runtime/src/polyfills/require.js'),
        'utf8',
      );
      const exposed = fs.readFileSync(
        path.join(output, 'exposed/native.bundle'),
        'utf8',
      );
      const id = moduleId(path.join(project, 'src/native.js'));
      expect(
        runInNewContext(
          `globalThis.global = globalThis;\n${runtime}\n${exposed}\n__r(${id})`,
          {
            __DEV__: false,
            __METRO_GLOBAL_PREFIX__: 'remote',
            __FEDERATION__: {
              __NATIVE__: { remote: { deps: { shared: {}, remotes: {} } } },
            },
          },
        ),
      ).toBe(42);
      for (const bundle of [
        'exposed/native.bundle',
        'shared/react.bundle',
        'shared/react-native.bundle',
      ]) {
        expect(fs.existsSync(path.join(output, bundle))).toBe(true);
        expect(container).toContain(
          `"/${bundle}?modulesOnly=true&runModule=false"`,
        );
      }
    } finally {
      process.argv = argv;
      if (nodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = nodeEnv;
      for (const [name, descriptor] of savedGlobals) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else delete (globalThis as Record<string, unknown>)[name];
      }
      fs.rmSync(workspace, { recursive: true, force: true });
    }
  }, 60000);
});
