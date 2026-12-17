const {
  normalizeWebpackPath,
} = require('@module-federation/sdk/normalize-webpack-path');
const webpack = require(normalizeWebpackPath('webpack'));
const { UniversalFederationPlugin } = require('@module-federation/node');

webpack(
  {
    context: __dirname,
    mode: 'development',
    target: 'async-node',
    entry: './host.cjs',
    output: { path: process.argv[2] },
    plugins: [
      new UniversalFederationPlugin({
        name: 'host',
        isServer: true,
        useRuntimePlugin: true,
        dts: false,
        manifest: false,
      }),
    ],
  },
  (error, stats) => {
    if (error) throw error;
    if (stats.hasErrors()) {
      throw new Error(stats.toString({ all: false, errors: true }));
    }
  },
);
