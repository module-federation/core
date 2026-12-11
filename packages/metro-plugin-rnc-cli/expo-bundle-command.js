const fs = require('node:fs');
const path = require('node:path');

// Expo's native projects bundle a Release build with Expo CLI
// (`expo export:embed`), which doesn't run Module Federation. The functions
// here point the Xcode and Gradle builds at `bundle-mf-host` in React Native
// Community CLI instead.

const BUNDLE_COMMAND = 'bundle-mf-host';
const CLI_PACKAGE = '@react-native-community/cli';
const CLI_BIN = 'build/bin.js';

const XCODE_ENV_HEADER =
  '# Bundle with Module Federation (@module-federation/metro-plugin-rnc-cli)';
const XCODE_ENV_EXPORTS = ['export BUNDLE_COMMAND=', 'export CLI_PATH='];
const GRADLE_BLOCK_BEGIN = '// @generated begin module-federation-metro-bundle';
const GRADLE_BLOCK_END = '// @generated end module-federation-metro-bundle';

/**
 * Finds React Native Community CLI the way Node.js would from the project and
 * returns the path of its executable relative to the project, so that the
 * native projects don't depend on where the project is checked out.
 */
function findCliPath(projectRoot) {
  let dir = projectRoot;
  for (;;) {
    const cliDir = path.join(dir, 'node_modules', CLI_PACKAGE);
    if (fs.existsSync(path.join(cliDir, 'package.json'))) {
      return path
        .relative(projectRoot, path.join(cliDir, CLI_BIN))
        .split(path.sep)
        .join('/');
    }
    const parent = path.dirname(dir);
    if (parent === dir) {
      throw new Error(
        `Module Federation bundles Release builds with ${CLI_PACKAGE}, which is not installed. ` +
          `Add ${CLI_PACKAGE} to the devDependencies of the project.`,
      );
    }
    dir = parent;
  }
}

/**
 * Sets the bundle command and CLI in the contents of `ios/.xcode.env`, which
 * the bundle phase of Expo's Xcode project reads before it falls back to
 * Expo CLI. React Native's bundle script runs in the project root.
 */
function setXcodeBundleCommand(contents, cliPath) {
  const newline = contents.includes('\r\n') ? '\r\n' : '\n';
  const lines = contents.split(/\r?\n/);
  // the lines of an earlier prebuild: the header, the plugin's own exports
  // right after it, and the empty line before it. Any other line stays.
  const header = lines.indexOf(XCODE_ENV_HEADER);
  if (header !== -1) {
    let end = header + 1;
    while (
      end < lines.length &&
      XCODE_ENV_EXPORTS.some((prefix) => lines[end].startsWith(prefix))
    ) {
      end += 1;
    }
    const start = lines[header - 1] === '' ? header - 1 : header;
    lines.splice(start, end - start);
  }

  const before = lines.join(newline).trimEnd();
  return [
    ...(before ? [before, ''] : []),
    XCODE_ENV_HEADER,
    `export BUNDLE_COMMAND=${BUNDLE_COMMAND}`,
    `export CLI_PATH="${cliPath}"`,
    '',
  ].join(newline);
}

/**
 * Sets the bundle command and CLI in the contents of
 * `android/app/build.gradle`. A final React extension block overrides Expo's
 * defaults without rewriting the project's own Gradle expressions.
 */
function setGradleBundleCommand(contents, cliPath) {
  const newline = contents.includes('\r\n') ? '\r\n' : '\n';
  const generatedBlock = new RegExp(
    `^${GRADLE_BLOCK_BEGIN}\\r?\\n[\\s\\S]*?^${GRADLE_BLOCK_END}(?:\\r?\\n|$)`,
    'gm',
  );
  // Own only this marked block. Keep user content intact, including anything
  // added after an earlier prebuild, and apply the overrides last.
  const before = contents.replace(generatedBlock, '');
  const separator = before && !before.endsWith('\n') ? newline : '';
  const block = [
    GRADLE_BLOCK_BEGIN,
    'react {',
    `    cliFile = new File(rootDir, ${JSON.stringify(`../${cliPath}`)})`,
    `    bundleCommand = ${JSON.stringify(BUNDLE_COMMAND)}`,
    '}',
    GRADLE_BLOCK_END,
    '',
  ].join(newline);
  return `${before}${separator}${block}`;
}

module.exports = {
  findCliPath,
  setGradleBundleCommand,
  setXcodeBundleCommand,
};
