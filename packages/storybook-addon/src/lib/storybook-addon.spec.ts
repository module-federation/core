import { Preset, webpack } from './storybook-addon.js';
import type { Compiler, Configuration, WebpackPluginInstance } from 'webpack';
import VirtualModulesPlugin from 'webpack-virtual-modules';

const webpackConfig: Configuration = {
  mode: 'production',
  entry: './foo.js',
  output: {
    path: './dist',
    filename: 'foo.bundle.js',
  },
};

const configDir = '';

const moduleFederationConfig = {
  name: 'host',
  remotes: {
    remote: 'remote@http://localhost:3002/remoteEntry.js',
  },
  shared: {},
};

describe('webpack()', () => {
  it('should return error for webpack 4 version', async () => {
    const apply = jest.fn().mockResolvedValue(Promise.resolve('4'));

    const presets = {
      apply,
    };

    await expect(
      webpack(webpackConfig, {
        moduleFederationConfig,
        presets,
        configDir,
      }),
    ).rejects.toThrow(
      'Webpack 5 required: Configure Storybook to use the webpack5 builder',
    );
  });

  it('should bootstrap webpack 5 using the active compiler federation plugin', async () => {
    const apply = jest.fn().mockImplementation(async (preset: Preset) => {
      if (preset === 'webpackVersion') {
        return '5';
      }

      if (preset === 'entries') {
        return [webpackConfig.entry];
      }

      return undefined;
    });

    const presets = {
      apply,
    };

    const matchObject = {
      ...webpackConfig,
      entry: ['./__entry.js'],
      plugins: [
        { apply: expect.any(Function) },
        new VirtualModulesPlugin({
          './__entry.js': `import('./__bootstrap.js');`,
          './__bootstrap.js': `import '${webpackConfig.entry}';`,
        }),
      ],
    };

    const config = await webpack(webpackConfig, {
      moduleFederationConfig,
      presets,
      configDir,
    });

    expect(config).toMatchObject(matchObject);

    const applyFederation = jest.fn();
    const ModuleFederationPlugin = jest.fn().mockImplementation(() => ({
      apply: applyFederation,
    }));
    const compiler = {
      webpack: { container: { ModuleFederationPlugin } },
    } as unknown as Compiler;

    (config.plugins![0] as WebpackPluginInstance).apply(compiler);

    expect(ModuleFederationPlugin).toHaveBeenCalledWith(moduleFederationConfig);
    expect(applyFederation).toHaveBeenCalledWith(compiler);

    // FederatedTypesPlugin and ChunkCorrelationPlugin find federation in
    // compiler.options.plugins by constructor name and read its options.
    const federation = config.plugins!.find(
      (plugin) => plugin?.constructor.name === 'ModuleFederationPlugin',
    ) as { _options?: unknown } | undefined;
    expect(federation?._options).toEqual(moduleFederationConfig);
  });
});
