// reuse `@babel/types` from `metro`
const metroPath = require.resolve('metro');
const babelTypesPath = require.resolve('@babel/types', { paths: [metroPath] });
const t = require(babelTypesPath);

// React Native runs one of these before the main module. Up to 0.86 the CLI
// runs `Libraries/Core/InitializeCore.js`. From 0.87 it runs `src/setup-env.js`
// (`react-native/setup-env`), and InitializeCore only delegates to it later.
// Patch both, so the host runtime is set up before React Native's environment
// requires shared modules such as `react`. Metro runs a module once, so a
// graph that contains both files still initializes the host once.
const STARTUP_MODULE_REGEX =
  /(?:^|\/)react-native\/(?:Libraries\/Core\/InitializeCore|src\/setup-env)\.js$/;

function isStartupModule(filename) {
  return (
    typeof filename === 'string' &&
    STARTUP_MODULE_REGEX.test(filename.replaceAll('\\', '/'))
  );
}

/**
 * Insert require('mf:init-host') before the first statement. Directives such
 * as 'use strict' are kept in `directives`, so they stay first.
 */
function injectInitHostRequire(path) {
  path.unshiftContainer(
    'body',
    t.expressionStatement(
      t.callExpression(t.identifier('require'), [
        t.stringLiteral('mf:init-host'),
      ]),
    ),
  );
}

function metroPatchInitializeCorePlugin() {
  return {
    name: 'module-federation-metro-patch-initialize-core',
    visitor: {
      Program: {
        exit(path, state) {
          if (!isStartupModule(state.file.opts.filename)) return;
          injectInitHostRequire(path);
        },
      },
    },
  };
}

module.exports = metroPatchInitializeCorePlugin;
