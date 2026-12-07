const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PACKAGE_NAME = '@module-federation/metro-plugin-rnc-cli';
const PACKAGE_DIR = fs.realpathSync(path.join(__dirname, '..'));

describe('app.plugin.js', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-metro-expo-plugin-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  // Expo SDK 53 to 55 find the plugin with
  // `resolveFrom.silent(projectRoot, '<package>/app.plugin.js')`, which
  // follows `exports`, and fall back to the main entry when it fails.
  it("is the plugin that Node.js resolves through the package's exports", () => {
    const link = path.join(tmpDir, 'node_modules', PACKAGE_NAME);
    fs.mkdirSync(path.dirname(link), { recursive: true });
    fs.symlinkSync(PACKAGE_DIR, link, 'dir');
    const resolve = (request) =>
      execFileSync(
        process.execPath,
        [
          '-p',
          `require.resolve(${JSON.stringify(request)}, { paths: [${JSON.stringify(tmpDir)}] })`,
        ],
        { encoding: 'utf8', stdio: 'pipe' },
      ).trim();

    expect(resolve(`${PACKAGE_NAME}/app.plugin.js`)).toBe(
      path.join(PACKAGE_DIR, 'app.plugin.js'),
    );
    expect(typeof require('../app.plugin.js')).toBe('function');
  });

  it('creates ios/.xcode.env when the project has none', () => {
    const projectRoot = path.join(tmpDir, 'app');
    const expoDir = path.join(projectRoot, 'node_modules/expo');
    const cliDir = path.join(
      projectRoot,
      'node_modules/@react-native-community/cli',
    );
    fs.mkdirSync(expoDir, { recursive: true });
    fs.mkdirSync(cliDir, { recursive: true });
    fs.mkdirSync(path.join(projectRoot, 'ios'));
    fs.writeFileSync(path.join(cliDir, 'package.json'), '{}');
    fs.writeFileSync(path.join(expoDir, 'package.json'), '{"name":"expo"}');
    // records the mods instead of running them, like Expo does until prebuild
    fs.writeFileSync(
      path.join(expoDir, 'config-plugins.js'),
      `module.exports = {
        withDangerousMod: (config, [platform, mod]) => ({ ...config, [platform]: mod }),
        withAppBuildGradle: (config) => config,
      };`,
    );
    const withModuleFederationBundle = require('../app.plugin.js');

    const config = withModuleFederationBundle({
      _internal: { projectRoot },
    });
    config.ios({
      modRequest: {
        platformProjectRoot: path.join(projectRoot, 'ios'),
        projectRoot,
      },
    });

    expect(fs.readFileSync(path.join(projectRoot, 'ios/.xcode.env'), 'utf8'))
      .toBe(`# Bundle with Module Federation (${PACKAGE_NAME})
export BUNDLE_COMMAND=bundle-mf-host
export CLI_PATH="node_modules/@react-native-community/cli/build/bin.js"
`);
  });
});
