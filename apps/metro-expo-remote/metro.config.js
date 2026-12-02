const { getDefaultConfig } = require('expo/metro-config');
const { withModuleFederation } = require('@module-federation/metro');
const { shared, flags } = require('../metro-expo-host/federation');
const { withFailureControl } = require('./test-server');
const { withRequestCounts } = require('../metro-expo-host/test-server');

const config = getDefaultConfig(__dirname);
// Keep Expo's URL rewriting and Metro's server root aligned with the host.
// EXPO_NO_METRO_WORKSPACE_ROOT is set by the harness and the start script.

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
