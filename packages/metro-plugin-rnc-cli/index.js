const { default: commands } = require('@module-federation/metro/commands');

const {
  bundleFederatedHost,
  bundleFederatedHostOptions,
  bundleFederatedRemote,
  bundleFederatedRemoteOptions,
  loadMetroConfig,
} = commands;

const bundleMFHostCommand = {
  name: 'bundle-mf-host',
  description: 'Bundles a Module Federation host',
  func: bundleFederatedHost,
  options: [
    ...bundleFederatedHostOptions,
    {
      // React Native's Xcode build script passes this option to whichever
      // bundle command it runs, unless CONFIG_JSON is set, to load the
      // project config. Community CLI has loaded it already.
      name: '--config-cmd [string]',
      description:
        '[Internal] Passed by the Xcode build script. Has no effect.',
    },
  ],
};

const bundleMFRemoteCommand = {
  name: 'bundle-mf-remote',
  description:
    'Bundles a Module Federation remote, including its container entry and all exposed modules for consumption by host applications',
  func: bundleFederatedRemote,
  options: bundleFederatedRemoteOptions,
};

module.exports = {
  bundleMFHostCommand,
  bundleMFRemoteCommand,
  loadMetroConfig,
};
