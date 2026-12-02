const { getDefaultConfig } = require('expo/metro-config');
const { withModuleFederation } = require('@module-federation/metro');
const { shared, flags } = require('../metro-expo-host/federation');
const { withFailureControl } = require('./test-server');
const { withRequestCounts } = require('../metro-expo-host/test-server');

const config = getDefaultConfig(__dirname);
config.server.unstable_serverRoot = __dirname;

module.exports = withRequestCounts(
  withFailureControl(
    withModuleFederation(
      config,
      {
        name: 'expo_e2e_remote',
        filename: 'expo_e2e_remote.bundle',
        exposes: { './Card': './src/Card.js', './Retry': './src/Retry.js' },
        shared: shared(false),
        shareStrategy: 'version-first',
        dts: false,
      },
      { flags },
    ),
  ),
);
