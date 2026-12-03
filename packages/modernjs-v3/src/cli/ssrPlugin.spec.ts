import path from 'path';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { describe, expect, it, rs } from '@rstest/core';

const nodeRequire = createRequire(__filename);

const rspack = nodeRequire('@rspack/core') as typeof import('@rspack/core');
const { ModuleFederationPlugin } = nodeRequire(
  '@module-federation/enhanced/rspack',
) as typeof import('@module-federation/enhanced/rspack');

type FederationOptions = ConstructorParameters<
  typeof ModuleFederationPlugin
>[0];

const createPluginHarness = async (ssrConfig: FederationOptions) => {
  const { moduleFederationSSRPlugin } = await import('./ssrPlugin');
  const pluginOptions = {
    assetFileNames: {},
    assetResources: {},
    csrConfig: {},
    distOutputDir: '/project/dist',
    fetchServerQuery: undefined,
    secondarySharedTreeShaking: false,
    ssrConfig,
    userConfig: {
      ssr: {
        distOutputDir: '/project/dist/bundles',
      },
    },
  } as any;

  let rsbuildPlugin: any;
  const api = {
    _internalRuntimePlugins: rs.fn(),
    _internalServerPlugins: rs.fn(),
    config: rs.fn((callback) => {
      const config = callback();
      rsbuildPlugin = config.builderPlugins[0];
    }),
    getAppContext: rs.fn(() => ({ bundlerType: 'rspack' })),
    getConfig: rs.fn(() => ({ server: { ssr: true } })),
    modifyBundlerChain: rs.fn(),
    onAfterBuild: rs.fn(),
    onDevCompileDone: rs.fn(),
  };

  await moduleFederationSSRPlugin(pluginOptions).setup!(api as any);

  const rsbuildApi = {
    modifyEnvironmentConfig: rs.fn(),
    modifyRspackConfig: rs.fn(),
    processAssets: rs.fn(),
  };

  rsbuildPlugin.setup(rsbuildApi);

  const modifyEnvironmentConfig =
    rsbuildApi.modifyEnvironmentConfig.mock.calls[0][0];
  modifyEnvironmentConfig(
    {
      output: {
        distPath: { root: '/project/dist' },
        target: 'web',
      },
    },
    { name: 'web' },
  );
  modifyEnvironmentConfig(
    {
      output: {
        distPath: { root: '/project/dist/bundles' },
        target: 'node',
      },
    },
    { name: 'node' },
  );

  return { rsbuildApi };
};

const runCompiler = (config: import('@rspack/core').Configuration) =>
  new Promise<void>((resolve, reject) => {
    const compiler = rspack.rspack(config);
    compiler.run((err, stats) => {
      if (err) {
        reject(err);
        return;
      }
      if (stats?.hasErrors()) {
        reject(new Error(stats.toString({ all: false, errors: true })));
        return;
      }
      compiler.close((closeErr) => {
        if (closeErr) {
          reject(closeErr);
          return;
        }
        resolve();
      });
    });
  });

describe('moduleFederationSSRPlugin', () => {
  it('keeps SSR JavaScript under bundles while asset/resource URLs use the browser static path', async () => {
    const outputDir = await mkdtemp(
      path.join(tmpdir(), 'modern-js-v3-ssr-public-path-'),
    );
    const sourceDir = path.join(outputDir, 'src');
    const browserPublicPath = 'https://cdn.example.com/app/';
    const ssrPublicPath = `${browserPublicPath}bundles/`;

    try {
      await mkdir(sourceDir, { recursive: true });
      await writeFile(
        path.join(sourceDir, 'asset.svg'),
        '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" /></svg>',
      );
      await writeFile(
        path.join(sourceDir, 'asset.ts'),
        "import assetUrl from './asset.svg';\nexport default assetUrl;\n",
      );

      const ssrConfig: FederationOptions = {
        name: 'remote',
        filename: 'remote.js',
        exposes: { './Asset': './src/asset.ts' },
        library: { type: 'commonjs-module' },
        manifest: false,
      };
      const { rsbuildApi } = await createPluginHarness(ssrConfig);
      const config: import('@rspack/core').Configuration = {
        mode: 'production',
        context: outputDir,
        target: 'async-node',
        entry: {},
        output: {
          path: path.join(outputDir, 'dist', 'bundles'),
          filename: '[name].js',
          chunkFilename: '[name].js',
          chunkFormat: 'commonjs',
          chunkLoading: 'async-node',
          library: { type: 'commonjs-module' },
          publicPath: browserPublicPath,
          uniqueName: 'remote',
        },
        module: {
          rules: [
            {
              test: /\.svg$/,
              type: 'asset/resource',
              generator: {
                filename: 'static/svg/[name].[contenthash][ext]',
              },
            },
          ],
        },
        plugins: [new ModuleFederationPlugin(ssrConfig)],
      };

      const modifyRspackConfig = rsbuildApi.modifyRspackConfig.mock.calls[0][0];
      modifyRspackConfig(config, { environment: { name: 'node' } });

      expect(config.output?.publicPath).toBe(ssrPublicPath);
      expect(config.module?.generator?.asset?.publicPath).toBe(
        browserPublicPath,
      );
      expect(config.module?.generator?.['asset/resource']?.publicPath).toBe(
        browserPublicPath,
      );

      await runCompiler(config);

      const remote = nodeRequire(
        path.join(outputDir, 'dist', 'bundles', 'remote.js'),
      ) as {
        get: (expose: string) => Promise<() => { default: string }>;
      };
      const factory = await remote.get('./Asset');
      const exposedModule = factory();

      expect(exposedModule.default).toMatch(
        /^https:\/\/cdn\.example\.com\/app\/static\/svg\/asset\.[^.]+\.svg$/,
      );
      expect(exposedModule.default).not.toContain('/bundles/static/');
    } finally {
      await rm(outputDir, { force: true, recursive: true });
    }
  });

  it.each([
    {
      name: 'emits the remote SSR public path and loads an entry with an automatic public path',
      ssrConfig: {
        name: 'remote',
        filename: 'static/remote.js',
        exposes: { './Widget': './widget.js' },
        library: { type: 'commonjs-module' },
        manifest: false,
      } satisfies FederationOptions,
    },
    {
      name: 'loads a consumer entry with the same name as its federation config',
      ssrConfig: {
        name: 'server',
        remotes: { remote: 'remote@https://cdn.example.com/remoteEntry.js' },
        manifest: false,
      } satisfies FederationOptions,
    },
  ])('$name', async ({ ssrConfig }) => {
    const outputDir = await mkdtemp(
      path.join(tmpdir(), 'modern-js-v3-ssr-chunk-public-path-'),
    );
    const browserPublicPath = 'https://cdn.example.com/app/';

    try {
      await writeFile(
        path.join(outputDir, 'widget.js'),
        'export default "widget";',
      );

      await writeFile(
        path.join(outputDir, 'server.js'),
        "module.exports = () => import('./widget.js').then(({ default: widget }) => widget);",
      );

      const { rsbuildApi } = await createPluginHarness(ssrConfig);
      const config: import('@rspack/core').Configuration = {
        mode: 'production',
        context: outputDir,
        target: 'async-node',
        entry: {
          server: { import: './server.js', publicPath: 'auto' },
        },
        output: {
          path: path.join(outputDir, 'dist', 'bundles'),
          filename: '[name].js',
          chunkFilename: '[name].js',
          chunkFormat: 'commonjs',
          chunkLoading: 'async-node',
          library: { type: 'commonjs-module' },
          publicPath: browserPublicPath,
          uniqueName: ssrConfig.name,
        },
        optimization: { minimize: false },
        plugins: [new ModuleFederationPlugin(ssrConfig)],
      };

      const modifyRspackConfig = rsbuildApi.modifyRspackConfig.mock.calls[0][0];
      modifyRspackConfig(config, { environment: { name: 'node' } });
      await runCompiler(config);

      if (ssrConfig.filename) {
        const entry = await readFile(
          path.join(outputDir, 'dist', 'bundles', ssrConfig.filename),
          'utf8',
        );
        const chunkPublicPath = entry.match(
          /__webpack_require__\.p\s*=\s*"([^"]+)"/,
        )?.[1];
        expect(chunkPublicPath).toBe(`${browserPublicPath}bundles/`);
      }

      const loadWidget = nodeRequire(
        path.join(outputDir, 'dist', 'bundles', 'server.js'),
      ) as () => Promise<string>;
      await expect(loadWidget()).resolves.toBe('widget');
    } finally {
      await rm(outputDir, { force: true, recursive: true });
    }
  });
});
