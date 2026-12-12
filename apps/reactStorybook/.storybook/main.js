const { dirname, join } = require('node:path');

const moduleFederationConfig = require('../module-federation.config');
const { dependencies } = require('../package.json');

module.exports = {
  stories: ['../src/app/**/*.mdx', '../src/app/**/*.stories.@(js|jsx|ts|tsx)'],

  addons: [
    {
      name: require.resolve('@module-federation/storybook-addon'),
      options: {
        moduleFederationConfig: {
          ...moduleFederationConfig,
          remotes: {
            reactRemoteUI: 'reactRemoteUI@http://localhost:4201/remoteEntry.js',
          },
          shared: {
            react: {
              singleton: true,
              requiredVersion: dependencies.react,
            },
            'react-dom': {
              singleton: true,
              requiredVersion: dependencies['react-dom'],
            },
          },
        },
      },
    },
    getAbsolutePath('@chromatic-com/storybook'),
    getAbsolutePath('@storybook/addon-docs'),
  ],

  framework: {
    name: getAbsolutePath('@storybook/react-webpack5'),
    options: {},
  },

  docs: {},

  typescript: {
    reactDocgen: 'react-docgen-typescript',
  },

  webpackFinal: async (config) => {
    config.module.rules.push({
      test: /\.[jt]sx?$/,
      include: join(__dirname, '../src'),
      use: {
        loader: require.resolve('babel-loader'),
      },
    });
    return config;
  },
};

// To customize your webpack configuration you can use the webpackFinal field.
// Check https://storybook.js.org/docs/react/builders/webpack#extending-storybooks-webpack-config
// for additional Storybook builder configuration guidance.

function getAbsolutePath(value) {
  return dirname(require.resolve(join(value, 'package.json')));
}
