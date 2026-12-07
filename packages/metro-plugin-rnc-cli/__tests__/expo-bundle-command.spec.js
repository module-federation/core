const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  findCliPath,
  setGradleBundleCommand,
  setXcodeBundleCommand,
} = require('../expo-bundle-command');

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

const BUNDLED_BUILD_GRADLE = `react {
    entryFile = file(["node", "-e", "require('expo/scripts/resolveAppEntry')", projectRoot, "android", "absolute"].execute(null, rootDir).text.trim())
    reactNativeDir = new File(["node", "--print", "require.resolve('react-native/package.json')"].execute(null, rootDir).text.trim()).getParentFile().getAbsoluteFile()
    cliFile = new File(rootDir, "../node_modules/@react-native-community/cli/build/bin.js")
    bundleCommand = "bundle-mf-host"

    //   The cli.js file which is the React Native CLI entrypoint. Default is ../../node_modules/react-native/cli.js
    // cliFile = file("../../node_modules/react-native/cli.js")
    //   The name of the generated asset file containing your JS bundle
    // bundleCommand = "ram-bundle"
}
`;

const EXPO_XCODE_ENV = `# Customize the NODE_BINARY variable here.
export NODE_BINARY=$(command -v node)
`;

const CLI_PATH = 'node_modules/@react-native-community/cli/build/bin.js';

describe('setGradleBundleCommand', () => {
  it("replaces Expo CLI and its command in Expo's build.gradle", () => {
    expect(setGradleBundleCommand(EXPO_BUILD_GRADLE, CLI_PATH)).toBe(
      BUNDLED_BUILD_GRADLE,
    );
  });

  it('follows the CLI when prebuild runs again on the same project', () => {
    expect(
      setGradleBundleCommand(
        BUNDLED_BUILD_GRADLE,
        '../../node_modules/@react-native-community/cli/build/bin.js',
      ),
    ).toContain(
      'cliFile = new File(rootDir, "../../../node_modules/@react-native-community/cli/build/bin.js")\n    bundleCommand = "bundle-mf-host"\n',
    );
  });

  it('fails when build.gradle only has the commented defaults', () => {
    const withoutCliFile = EXPO_BUILD_GRADLE.replace(/^ {4}cliFile.*\n/m, '');

    expect(() => setGradleBundleCommand(withoutCliFile, CLI_PATH)).toThrow(
      'android/app/build.gradle does not assign `cliFile`',
    );
  });
});

describe('setXcodeBundleCommand', () => {
  const bundledXcodeEnv = `${EXPO_XCODE_ENV}
# Bundle with Module Federation (@module-federation/metro-plugin-rnc-cli)
export BUNDLE_COMMAND=bundle-mf-host
export CLI_PATH="${CLI_PATH}"
`;

  it("adds the command and the CLI to Expo's .xcode.env", () => {
    expect(setXcodeBundleCommand(EXPO_XCODE_ENV, CLI_PATH)).toBe(
      bundledXcodeEnv,
    );
  });

  it('replaces its own lines when prebuild runs again on the same project', () => {
    const withLaterLines = `${bundledXcodeEnv}export SENTRY_DISABLE_AUTO_UPLOAD=true\n`;

    expect(setXcodeBundleCommand(withLaterLines, '../../cli/bin.js')).toBe(
      `${EXPO_XCODE_ENV}export SENTRY_DISABLE_AUTO_UPLOAD=true

# Bundle with Module Federation (@module-federation/metro-plugin-rnc-cli)
export BUNDLE_COMMAND=bundle-mf-host
export CLI_PATH="../../cli/bin.js"
`,
    );
  });

  it('keeps the lines after a block that a user edited by hand', () => {
    const withoutCliPath = `${EXPO_XCODE_ENV}
# Bundle with Module Federation (@module-federation/metro-plugin-rnc-cli)
export BUNDLE_COMMAND=bundle-mf-host
export SENTRY_DISABLE_AUTO_UPLOAD=true
`;

    expect(setXcodeBundleCommand(withoutCliPath, CLI_PATH)).toBe(
      `${EXPO_XCODE_ENV}export SENTRY_DISABLE_AUTO_UPLOAD=true

# Bundle with Module Federation (@module-federation/metro-plugin-rnc-cli)
export BUNDLE_COMMAND=bundle-mf-host
export CLI_PATH="${CLI_PATH}"
`,
    );
  });
});

describe('findCliPath', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-metro-expo-cli-'));
  const projectRoot = path.join(tmpDir, 'apps/mobile');

  function installCli(dir) {
    const cliDir = path.join(dir, 'node_modules/@react-native-community/cli');
    fs.mkdirSync(cliDir, { recursive: true });
    fs.writeFileSync(path.join(cliDir, 'package.json'), '{}');
  }

  beforeEach(() => {
    fs.mkdirSync(projectRoot, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('finds the CLI that the project installs', () => {
    installCli(projectRoot);

    expect(findCliPath(projectRoot)).toBe(CLI_PATH);
  });

  it('finds the CLI that a workspace hoists to its root', () => {
    installCli(tmpDir);

    expect(findCliPath(projectRoot)).toBe(`../../${CLI_PATH}`);
  });

  it('tells how to install the CLI when it is missing', () => {
    expect(() => findCliPath(projectRoot)).toThrow(
      'Add @react-native-community/cli to the devDependencies of the project.',
    );
  });
});
