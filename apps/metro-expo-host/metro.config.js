const { getDefaultConfig } = require('expo/metro-config');
const { withModuleFederation } = require('@module-federation/metro');
const { shared, flags } = require('./federation');
const { withRequestCounts } = require('./test-server');

const config = getDefaultConfig(__dirname);
// The harness and start script set EXPO_NO_METRO_WORKSPACE_ROOT before Expo
// starts, so its native entry rewrite uses the same app root as this config.

module.exports = withRequestCounts(
  withModuleFederation(
    config,
    {
      name: 'expo_e2e_host',
      remotes: {
        expo_e2e_remote:
          'expo_e2e_remote@http://127.0.0.1:8082/mf-manifest.json',
      },
      shared: shared(true),
      shareStrategy: 'loaded-first',
      dts: false,
    },
    { flags },
  ),
);
