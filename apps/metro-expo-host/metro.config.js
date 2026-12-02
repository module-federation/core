const { getDefaultConfig } = require('expo/metro-config');
const { withModuleFederation } = require('@module-federation/metro');
const { shared, flags } = require('./federation');
const { withRequestCounts } = require('./test-server');

const config = getDefaultConfig(__dirname);
// This fixture tests the explicit-entry native contract. Router and differing
// project/server roots require separate fixtures.
config.server.unstable_serverRoot = __dirname;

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
