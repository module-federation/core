const fs = require('node:fs');
const path = require('node:path');
const {
  findCliPath,
  setGradleBundleCommand,
  setXcodeBundleCommand,
} = require('./expo-bundle-command');

/**
 * Expo config plugin. Release builds of the generated native projects bundle
 * the app with `bundle-mf-host` instead of Expo CLI, which doesn't run Module
 * Federation. Debug builds load the bundle from the dev server either way.
 */
module.exports = function withModuleFederationBundle(config) {
  // the project's own expo: this package doesn't depend on it
  const projectRoot = config._internal?.projectRoot ?? process.cwd();
  const { withAppBuildGradle, withDangerousMod } = require(
    require.resolve('expo/config-plugins', { paths: [projectRoot] }),
  );

  config = withDangerousMod(config, [
    'ios',
    (modConfig) => {
      const { platformProjectRoot, projectRoot } = modConfig.modRequest;
      const envPath = path.join(platformProjectRoot, '.xcode.env');
      fs.writeFileSync(
        envPath,
        setXcodeBundleCommand(
          fs.readFileSync(envPath, 'utf8'),
          findCliPath(projectRoot),
        ),
      );
      return modConfig;
    },
  ]);

  return withAppBuildGradle(config, (modConfig) => {
    modConfig.modResults.contents = setGradleBundleCommand(
      modConfig.modResults.contents,
      findCliPath(modConfig.modRequest.projectRoot),
    );
    return modConfig;
  });
};
