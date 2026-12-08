/* eslint-disable no-undef */
const babelTransformer = require(__BABEL_TRANSFORMER_PATH__);
const federationOptions = __FEDERATION_OPTIONS__;
const patches = __BABEL_PATCHES__;
const patchScriptRuntimeAst = require(__SCRIPT_RUNTIME_PATCH_PATH__);
/* eslint-enable no-undef */

function transform(config) {
  const options = config.options || {};
  const enableBabelRuntime =
    options.type === 'script' ? false : config.enableBabelRuntime;
  return Promise.resolve(
    babelTransformer.transform({
      ...config,
      enableBabelRuntime,
      options: {
        ...options,
        enableBabelRuntime,
      },
      caller: {
        ...config.caller,
        // `@expo/metro-config` 0.20.10 added `metroSourceType` to its Babel caller
        // so `babel-preset-expo` disables @babel/runtime helpers for polyfill
        // scripts. Older Expo 53.0.0/53.0.1 configs omit it; supply the signal.
        metroSourceType: options.type,
      },
      plugins: [
        [
          '@module-federation/metro/babel-plugin',
          { ...federationOptions, globalPrefix: config.options.globalPrefix },
        ],
        ...patches,
        ...config.plugins,
      ],
    }),
  ).then((result) => {
    if (options.type === 'script' && result?.ast) {
      patchScriptRuntimeAst(result.ast);
    }
    return result;
  });
}

module.exports = { ...babelTransformer, transform };
