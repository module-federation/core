const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PACKAGE_NAME = '@module-federation/metro-plugin-rnc-cli';
const PACKAGE_DIR = fs.realpathSync(path.join(__dirname, '..'));
const CLI_PACKAGE = 'node_modules/@react-native-community/cli';

// android/app/build.gradle of expo-template-bare-minimum, the same from Expo SDK 53 to 58
const EXPO_BUILD_GRADLE = `react {
    entryFile = file(["node", "-e", "require('expo/scripts/resolveAppEntry')", projectRoot, "android", "absolute"].execute(null, rootDir).text.trim())
    reactNativeDir = new File(["node", "--print", "require.resolve('react-native/package.json')"].execute(null, rootDir).text.trim()).getParentFile().getAbsoluteFile()
    cliFile = new File(["node", "--print", "require.resolve('@expo/cli', { paths: [require.resolve('expo/package.json')] })"].execute(null, rootDir).text.trim())
    bundleCommand = "export:embed"

    //   The cli.js file which is the React Native CLI entrypoint. Default is ../../node_modules/react-native/cli.js
    // cliFile = file("../../node_modules/react-native/cli.js")
    //   The name of the generated asset file containing your JS bundle
    // bundleCommand = "ram-bundle"
}
`;

// ios/.xcode.env of the same template
const EXPO_XCODE_ENV = `# Customize the NODE_BINARY variable here.
export NODE_BINARY=$(command -v node)
`;

const buildGradleWith = (cliFile) =>
  EXPO_BUILD_GRADLE.replace(
    /^( {4}cliFile = ).*\n.*$/m,
    `$1new File(rootDir, "${cliFile}")\n    bundleCommand = "bundle-mf-host"`,
  );

const xcodeEnvBlock = (cliPath) =>
  `# Bundle with Module Federation (${PACKAGE_NAME})
export BUNDLE_COMMAND=bundle-mf-host
export CLI_PATH="${cliPath}"
`;

// `expo/config-plugins` for the project. It collects the mods that the plugin
// registers, and `prebuild` runs them the way `expo prebuild` does: a
// dangerous mod gets the paths of the project, and a build.gradle mod gets
// the contents of the file, which Expo writes back.
const EXPO_CONFIG_PLUGINS = `const fs = require('node:fs');
const path = require('node:path');
const withMod = (config, mod) => ({
  ...config,
  mods: [...(config.mods ?? []), mod],
});
module.exports = {
  withDangerousMod: (config, [platform, mod]) =>
    withMod(config, (projectRoot) =>
      mod({
        modRequest: {
          projectRoot,
          platformProjectRoot: path.join(projectRoot, platform),
        },
      }),
    ),
  withAppBuildGradle: (config, mod) =>
    withMod(config, (projectRoot) => {
      const file = path.join(projectRoot, 'android/app/build.gradle');
      const result = mod({
        modRequest: { projectRoot },
        modResults: { contents: fs.readFileSync(file, 'utf8') },
      });
      fs.writeFileSync(file, result.modResults.contents);
    }),
};
`;

describe('app.plugin.js', () => {
  let tmpDir;
  let projectRoot;

  const file = (name) => path.join(projectRoot, name);
  const read = (name) => fs.readFileSync(file(name), 'utf8');
  const write = (name, contents) => {
    fs.mkdirSync(path.dirname(file(name)), { recursive: true });
    fs.writeFileSync(file(name), contents);
  };
  const installCli = (dir) => {
    fs.mkdirSync(path.join(dir, CLI_PACKAGE), { recursive: true });
    fs.writeFileSync(path.join(dir, CLI_PACKAGE, 'package.json'), '{}');
  };

  function prebuild() {
    const withModuleFederationBundle = require('../app.plugin.js');
    const config = withModuleFederationBundle({ _internal: { projectRoot } });
    for (const mod of config.mods) {
      mod(projectRoot);
    }
  }

  // a project in a workspace, with the native projects of Expo's template
  beforeEach(() => {
    tmpDir = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'mf-metro-expo-plugin-')),
    );
    projectRoot = path.join(tmpDir, 'apps/mobile');
    write('node_modules/expo/package.json', '{"name":"expo"}');
    write('node_modules/expo/config-plugins.js', EXPO_CONFIG_PLUGINS);
    write('ios/.xcode.env', EXPO_XCODE_ENV);
    write('android/app/build.gradle', EXPO_BUILD_GRADLE);
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  // Expo SDK 53 to 55 find the plugin with
  // `resolveFrom.silent(projectRoot, '<package>/app.plugin.js')`, which
  // follows `exports`, and fall back to the main entry when it fails.
  it('is the config plugin that Node.js resolves in the published package', () => {
    // what npm publishes: package.json and its `files`
    const installDir = file(`node_modules/${PACKAGE_NAME}`);
    const { files } = require('../package.json');
    for (const name of ['package.json', ...files]) {
      fs.cpSync(path.join(PACKAGE_DIR, name), path.join(installDir, name), {
        recursive: true,
      });
    }

    // from the project, so that Node.js does not resolve the name to the
    // package that this spec runs in
    const plugin = execFileSync(
      process.execPath,
      [
        '-p',
        `typeof require(${JSON.stringify(`${PACKAGE_NAME}/app.plugin.js`)})`,
      ],
      { cwd: projectRoot, encoding: 'utf8', stdio: 'pipe' },
    ).trim();

    expect(plugin).toBe('function');
  });

  it('bundles both native projects with bundle-mf-host in the CLI that the project installs', () => {
    installCli(projectRoot);

    prebuild();

    expect(read('ios/.xcode.env')).toBe(
      `${EXPO_XCODE_ENV}\n${xcodeEnvBlock(`${CLI_PACKAGE}/build/bin.js`)}`,
    );
    expect(read('android/app/build.gradle')).toBe(
      buildGradleWith(`../${CLI_PACKAGE}/build/bin.js`),
    );
  });

  it('finds the CLI that a workspace hoists to its root', () => {
    installCli(tmpDir);

    prebuild();

    expect(read('ios/.xcode.env')).toBe(
      `${EXPO_XCODE_ENV}\n${xcodeEnvBlock(`../../${CLI_PACKAGE}/build/bin.js`)}`,
    );
    expect(read('android/app/build.gradle')).toBe(
      buildGradleWith(`../../../${CLI_PACKAGE}/build/bin.js`),
    );
  });

  it('leaves the native projects unchanged when prebuild runs again', () => {
    installCli(projectRoot);
    prebuild();
    const xcodeEnv = read('ios/.xcode.env');
    const buildGradle = read('android/app/build.gradle');

    prebuild();

    expect(read('ios/.xcode.env')).toBe(xcodeEnv);
    expect(read('android/app/build.gradle')).toBe(buildGradle);
  });

  it('follows the CLI when it moves before prebuild runs again', () => {
    installCli(projectRoot);
    prebuild();
    fs.rmSync(file(CLI_PACKAGE), { recursive: true });
    installCli(tmpDir);

    prebuild();

    expect(read('ios/.xcode.env')).toBe(
      `${EXPO_XCODE_ENV}\n${xcodeEnvBlock(`../../${CLI_PACKAGE}/build/bin.js`)}`,
    );
    expect(read('android/app/build.gradle')).toBe(
      buildGradleWith(`../../../${CLI_PACKAGE}/build/bin.js`),
    );
  });

  it.each([
    [
      'after its own lines',
      (block) => `${block}export SENTRY_DISABLE_AUTO_UPLOAD=true\n`,
    ],
    [
      'in place of one of its own lines',
      (block) =>
        block.replace(
          /^export CLI_PATH=.*$/m,
          'export SENTRY_DISABLE_AUTO_UPLOAD=true',
        ),
    ],
  ])('keeps a line that a user adds to .xcode.env %s', (_where, edit) => {
    installCli(projectRoot);
    const block = xcodeEnvBlock(`${CLI_PACKAGE}/build/bin.js`);
    write('ios/.xcode.env', `${EXPO_XCODE_ENV}\n${edit(block)}`);

    prebuild();

    expect(read('ios/.xcode.env')).toBe(
      `${EXPO_XCODE_ENV}export SENTRY_DISABLE_AUTO_UPLOAD=true\n\n${block}`,
    );
  });

  // the build phase sources the file only when it exists
  it('creates ios/.xcode.env when the project has none', () => {
    installCli(projectRoot);
    fs.rmSync(file('ios/.xcode.env'));

    prebuild();

    expect(read('ios/.xcode.env')).toBe(
      xcodeEnvBlock(`${CLI_PACKAGE}/build/bin.js`),
    );
  });

  it('fails when build.gradle only has the commented defaults', () => {
    installCli(projectRoot);
    write(
      'android/app/build.gradle',
      EXPO_BUILD_GRADLE.replace(/^ {4}cliFile.*\n/m, ''),
    );

    expect(prebuild).toThrow('`cliFile`');
  });

  it('names the package to install when the CLI is missing', () => {
    expect(prebuild).toThrow('@react-native-community/cli');
    expect(read('ios/.xcode.env')).toBe(EXPO_XCODE_ENV);
    expect(read('android/app/build.gradle')).toBe(EXPO_BUILD_GRADLE);
  });
});
