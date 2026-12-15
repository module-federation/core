import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import type { Compiler, Configuration } from 'webpack';
import { normalizeWebpackPath } from '@module-federation/sdk/normalize-webpack-path';
import ModuleFederationPlugin from '../../../src/lib/container/ModuleFederationPlugin';
import SharePlugin from '../../../src/lib/sharing/SharePlugin';

const webpack = require(
  normalizeWebpackPath('webpack'),
) as typeof import('webpack');

let context: string;

beforeEach(() => {
  context = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-runtime-owner-'));
  fs.writeFileSync(path.join(context, 'index.js'), 'module.exports = 42;');
  fs.writeFileSync(
    path.join(context, 'runtime-plugin.js'),
    'module.exports = () => { globalThis.runtimePluginLoaded = true; return { name: "owner-plugin" }; };',
  );
});

afterEach(() => fs.rmSync(context, { recursive: true, force: true }));

function compile(plugins: Configuration['plugins']) {
  return new Promise<{ modules: string[]; source: string }>(
    (resolve, reject) => {
      webpack(
        {
          context,
          mode: 'production',
          target: 'async-node',
          devtool: false,
          entry: './index.js',
          optimization: { minimize: false, concatenateModules: false },
          output: {
            path: path.join(context, 'dist'),
            uniqueName: 'standalone',
          },
          plugins,
        },
        (error, stats) => {
          if (error) return reject(error);
          if (!stats || stats.hasErrors()) {
            return reject(
              new Error(stats?.toString({ all: false, errors: true })),
            );
          }
          resolve({
            modules:
              stats
                .toJson({ all: false, modules: true })
                .modules?.flatMap((module) =>
                  module.nameForCondition ? [module.nameForCondition] : [],
                ) ?? [],
            source: fs.readFileSync(
              path.join(context, 'dist', 'main.js'),
              'utf8',
            ),
          });
        },
      );
    },
  );
}

const standalone = () => new SharePlugin({ shared: {} });

const compose = /webpack-bundler-runtime[\\/]dist[\\/]compose\.js$/;
const orders = [
  ['standalone first', true],
  ['owner first', false],
] as const;

function ownerOutsidePluginList(externalRuntime: boolean) {
  return {
    apply(compiler: Compiler) {
      new ModuleFederationPlugin({
        name: 'node_owner',
        dts: false,
        manifest: false,
        experiments: {
          composedRuntime: true,
          externalRuntime,
          optimization: { target: 'node' },
        },
        runtimePlugins: ['./runtime-plugin.js'],
      }).apply(compiler);
    },
  };
}

function runBundle(readResult: string) {
  const entry = path.join(context, 'dist', 'main.js');
  return JSON.parse(
    execFileSync(
      process.execPath,
      [
        '-e',
        `require(${JSON.stringify(entry)}); console.log(JSON.stringify(${readResult}));`,
      ],
      { encoding: 'utf8' },
    ),
  );
}

describe('federation runtime ownership', () => {
  it.each(orders)(
    'uses the wrapped owner with %s',
    async (_, standaloneFirst) => {
      const plugins = [standalone(), ownerOutsidePluginList(false)];
      const { modules } = await compile(
        standaloneFirst ? plugins : plugins.reverse(),
      );
      const platforms = modules
        .map(
          (module) =>
            module.match(
              /runtime-core[\\/]dist[\\/]platform[\\/](node|universal|web)\.js$/,
            )?.[1],
        )
        .filter(Boolean);
      expect(platforms).toEqual(['node']);
      expect(
        runBundle(`{
        ids: Object.keys(globalThis.__FEDERATION__.__SHARE__),
        pluginLoaded: globalThis.runtimePluginLoaded,
      }`),
      ).toEqual({
        ids: [expect.stringMatching(/^node_owner:/)],
        pluginLoaded: true,
      });
    },
  );

  it.each(orders)(
    'uses the wrapped owner external runtime with %s',
    async (_, standaloneFirst) => {
      const plugins = [standalone(), ownerOutsidePluginList(true)];
      const { modules, source } = await compile(
        standaloneFirst ? plugins : plugins.reverse(),
      );
      expect(modules.some((module) => compose.test(module))).toBe(false);
      expect(source.includes('_FEDERATION_RUNTIME_CORE')).toBe(true);
      expect(
        modules.some((module) => module.endsWith('runtime-plugin.js')),
      ).toBe(true);
    },
  );

  it('supports standalone sharing applied in afterPlugins', async () => {
    fs.writeFileSync(
      path.join(context, 'index.js'),
      'globalThis.sharedValue = require("lib");',
    );
    fs.writeFileSync(path.join(context, 'shared.js'), 'module.exports = 42;');
    const { modules } = await compile([
      {
        apply(compiler) {
          compiler.hooks.afterPlugins.tap('Apply standalone sharing', () => {
            new SharePlugin({
              shared: { lib: { import: './shared.js', eager: true } },
            }).apply(compiler);
          });
        },
      },
    ]);
    expect(modules.some((module) => compose.test(module))).toBe(false);
    expect(runBundle('globalThis.sharedValue')).toBe(42);
  });

  it('reports the bootstrap path for the standalone runtime wrapper', async () => {
    const { FederationRuntimePlugin } = createRequire(__filename)(
      '../../../dist/src/index.js',
    );
    const runtime = new FederationRuntimePlugin();

    await compile([runtime]);

    expect(runtime.entryFilePath).toMatch(/entry\.[a-f0-9]+\.js$/);
    expect(fs.existsSync(runtime.entryFilePath)).toBe(true);
  });
});
