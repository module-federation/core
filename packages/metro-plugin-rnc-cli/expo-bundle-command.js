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
  const lines = contents.split('\n');
  // the three lines of an earlier prebuild, and the empty line before them
  const start = lines.indexOf(XCODE_ENV_HEADER);
  if (start !== -1) {
    const hasEmptyLineBefore = lines[start - 1] === '';
    lines.splice(
      hasEmptyLineBefore ? start - 1 : start,
      hasEmptyLineBefore ? 4 : 3,
    );
  }

  return [
    lines.join('\n').trimEnd(),
    '',
    XCODE_ENV_HEADER,
    `export BUNDLE_COMMAND=${BUNDLE_COMMAND}`,
    `export CLI_PATH="${cliPath}"`,
    '',
  ].join('\n');
}

/**
 * Sets the bundle command and CLI in the contents of
 * `android/app/build.gradle`, replacing the ones Expo's template assigns.
 */
function setGradleBundleCommand(contents, cliPath) {
  const assignments = {
    cliFile: `new File(rootDir, ${JSON.stringify(`../${cliPath}`)})`,
    bundleCommand: JSON.stringify(BUNDLE_COMMAND),
  };

  return Object.entries(assignments).reduce((result, [property, value]) => {
    // the assignment in use, not the commented defaults of the template
    const assignment = new RegExp(`^([ \\t]*)${property} = .*$`, 'm');
    if (!assignment.test(result)) {
      throw new Error(
        `Module Federation could not set the bundle command: android/app/build.gradle does not assign \`${property}\`.`,
      );
    }
    return result.replace(
      assignment,
      (_match, indent) => `${indent}${property} = ${value}`,
    );
  }, contents);
}

module.exports = {
  findCliPath,
  setGradleBundleCommand,
  setXcodeBundleCommand,
};
