import * as pluginEntry from '../src/plugin';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ModuleFederationPlugin,
  resolveRspackRuntimeImplementation,
} from '../src/ModuleFederationPlugin';
import { RemoteEntryPlugin } from '../src/RemoteEntryPlugin';

describe('remote entry public path', () => {
  it.each(['webpack', 'rspack'] as const)(
    'sets the modern-module public path in %s runtime mode',
    async (runtimeMode) => {
      const require = process
        .getBuiltinModule('module')
        .createRequire(__filename);
      const { rspack }: typeof import('@rspack/core') = require('@rspack/core');
      const outputPath = await mkdtemp(join(tmpdir(), 'mf-public-path-'));
      const compiler = rspack({
        mode: 'development',
        target: 'node',
        devtool: false,
        entry: `data:text/javascript,${encodeURIComponent(
          'export const readPublicPath = () => __webpack_public_path__;',
        )}`,
        output: {
          path: outputPath,
          filename: '[name].mjs',
          publicPath: '/initial/',
          module: true,
          library: { type: 'modern-module' },
        },
        optimization: { runtimeChunk: 'single' },
        experiments: { runtimeMode },
        plugins: [
          {
            apply(compiler) {
              RemoteEntryPlugin.addPublicPathEntry(
                compiler,
                'return "https://cdn.example.test/";',
                'main',
              );
            },
          },
        ],
      });

      try {
        expect(compiler.options.experiments.runtimeMode).toBe(runtimeMode);
        await new Promise<void>((resolve, reject) => {
          compiler.run((error, stats) => {
            if (error) return reject(error);
            if (stats?.hasErrors()) {
              return reject(
                new Error(stats.toString({ all: false, errors: true })),
              );
            }
            resolve();
          });
        });
        const { readPublicPath } = require(join(outputPath, 'main.mjs'));
        expect(readPublicPath()).toBe('https://cdn.example.test/');
      } finally {
        await new Promise<void>((resolve, reject) => {
          compiler.close((error) => (error ? reject(error) : resolve()));
        });
        await rm(outputPath, { recursive: true, force: true });
      }
    },
  );
});

type Options = ConstructorParameters<typeof ModuleFederationPlugin>[0];

function getOptimizationDefines(
  optimization?: NonNullable<
    NonNullable<
      ConstructorParameters<typeof ModuleFederationPlugin>[0]['experiments']
    >['optimization']
  >,
  exposes?: ConstructorParameters<typeof ModuleFederationPlugin>[0]['exposes'],
) {
  let definitions: Record<string, string | boolean> = {};
  class DefinePlugin {
    constructor(options: Record<string, string | boolean>) {
      definitions = options;
    }

    apply() {}
  }

  const plugin = new ModuleFederationPlugin({
    name: 'test',
    exposes,
    experiments: { optimization },
  });

  (plugin as any)._patchBundlerConfig({
    webpack: { DefinePlugin },
  });

  return definitions;
}

describe('runtime resolution compatibility', () => {
  it('prefers the bundler implementation when available', () => {
    const resolve = jest.fn((request: string) => {
      if (request === '@module-federation/runtime-tools/bundler') {
        return '/workspace/runtime-tools/dist/bundler.js';
      }

      throw new Error(`Unexpected request: ${request}`);
    }) as typeof require.resolve;

    expect(resolveRspackRuntimeImplementation(undefined, resolve)).toBe(
      '/workspace/runtime-tools/dist/bundler.js',
    );
  });

  it('falls back to legacy esm runtime entries for older implementations', () => {
    const resolve = jest.fn(
      (request: string, options?: { paths?: string[] }) => {
        const basedFromLegacy = options?.paths?.[0] === '/legacy/runtime-tools';

        if (
          basedFromLegacy &&
          request === '@module-federation/runtime-tools/bundler'
        ) {
          throw new Error(`Cannot find module '${request}'`);
        }
        if (request === '@module-federation/runtime-tools/dist/index.js') {
          return '/legacy/runtime-tools/dist/index.js';
        }

        throw new Error(`Unexpected request: ${request}`);
      },
    ) as typeof require.resolve;

    expect(
      resolveRspackRuntimeImplementation('/legacy/runtime-tools', resolve),
    ).toBe('/legacy/runtime-tools/dist/index.js');
  });

  it('falls back to legacy cjs runtime entries when esm legacy builds are unavailable', () => {
    const resolve = jest.fn(
      (request: string, options?: { paths?: string[] }) => {
        const basedFromLegacy = options?.paths?.[0] === '/legacy/runtime-tools';

        if (
          basedFromLegacy &&
          (request === '@module-federation/runtime-tools/bundler' ||
            request === '@module-federation/runtime-tools/dist/index.js')
        ) {
          throw new Error(`Cannot find module '${request}'`);
        }
        if (request === '@module-federation/runtime-tools/dist/index.cjs') {
          return '/legacy/runtime-tools/dist/index.cjs';
        }

        throw new Error(`Unexpected request: ${request}`);
      },
    ) as typeof require.resolve;

    expect(
      resolveRspackRuntimeImplementation('/legacy/runtime-tools', resolve),
    ).toBe('/legacy/runtime-tools/dist/index.cjs');
  });
});

describe('@module-federation/rspack/plugin', () => {
  it('retains the legacy runtime alias resolver for package consumers', () => {
    const resolve = jest.fn((request: string) => {
      if (request === '@module-federation/runtime/dist/index.js')
        return '/legacy/runtime/dist/index.js';
      throw new Error('Missing runtime subpath');
    }) as typeof require.resolve;
    expect(
      pluginEntry.resolveRspackRuntimeAlias('/legacy/runtime-tools', resolve),
    ).toBe('/legacy/runtime/dist/index.js');
  });
});

describe('runtime optimization defines', () => {
  it('defines only ENV_TARGET, from experiments.optimization.target', () => {
    expect(
      getOptimizationDefines(
        { target: 'web', disableRemote: true, disableShared: true },
        { './Button': './src/Button' },
      ),
    ).toEqual({ ENV_TARGET: '"web"' });
  });

  it('defines nothing without a target', () => {
    expect(
      getOptimizationDefines({ disableSnapshot: true }, { './Button': './B' }),
    ).toEqual({});
  });
});

describe('ModuleFederationPlugin experiment migration', () => {
  it.each(['legacy', null, 0])(
    'rejects an own composedRuntime option with value %p',
    (composedRuntime) => {
      const options = {
        name: 'host',
        experiments: { composedRuntime },
      } as unknown as Options;

      expect(() => new ModuleFederationPlugin(options)).toThrow(
        'experiments.composedRuntime must be a boolean.',
      );
    },
  );

  it.each([
    { name: 'host' },
    { name: 'host', experiments: {} },
    { name: 'host', experiments: { composedRuntime: false } },
    { name: 'host', experiments: { composedRuntime: true } },
    { name: 'host', experiments: { composedRuntime: undefined } },
    { name: 'host', experiments: { optimization: { target: 'web' } } },
    { name: 'host', experiments: { externalRuntime: true } },
    { name: 'host', experiments: { provideExternalRuntime: true } },
    { name: 'host', experiments: { futureExperiment: true } },
  ])(
    'accepts supported options and other experiment extensions: %j',
    (options) => {
      expect(
        () => new ModuleFederationPlugin(options as unknown as Options),
      ).not.toThrow();
    },
  );
});
