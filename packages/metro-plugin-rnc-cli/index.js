const { execSync } = require('node:child_process');
const { default: commands } = require('@module-federation/metro/commands');

const {
  bundleFederatedHost,
  bundleFederatedHostOptions,
  bundleFederatedRemote,
  bundleFederatedRemoteOptions,
  loadMetroConfig,
} = commands;

function bundleHostWithNativeConfig(argv, config, args) {
  if (args.loadConfig == null && args.configCmd == null) {
    return bundleFederatedHost(argv, config, args);
  }

  // Match react-native/scripts/bundle.js: Xcode can supply a serialized
  // config or a command that produces one, independently of CLI discovery.
  let configJson;
  if (args.loadConfig != null) {
    configJson = args.loadConfig.trim();
    if (
      configJson.length > 1 &&
      configJson.startsWith("'") &&
      configJson.endsWith("'")
    ) {
      configJson = configJson.slice(1, -1);
    }
  } else {
    configJson = execSync(args.configCmd.trim(), { encoding: 'utf8' });
  }
  const nativeConfig = JSON.parse(configJson);
  if (nativeConfig == null) {
    throw new Error('No config provided');
  }
  return bundleFederatedHost(argv, nativeConfig, args);
}

const bundleMFHostCommand = {
  name: 'bundle-mf-host',
  description: 'Bundles a Module Federation host',
  func: bundleHostWithNativeConfig,
  options: [
    ...bundleFederatedHostOptions,
    {
      name: '--config-cmd <string>',
      description:
        '[Internal] Command that produces the native project config as JSON.',
    },
    {
      name: '--load-config <string>',
      description: '[Internal] Native project config supplied as JSON.',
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
