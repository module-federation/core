/* eslint-disable no-undef */
const babelTransformer = require(__BABEL_TRANSFORMER_PATH__);
const federationOptions = __FEDERATION_OPTIONS__;
const patches = __BABEL_PATCHES__;
const pluginsCacheKey = __BABEL_PLUGINS_CACHE_KEY__;
const patchScriptRuntimeAst = require(__SCRIPT_RUNTIME_PATCH_PATH__);
/* eslint-enable no-undef */

async function transform(config) {
  const result = await babelTransformer.transform({
    ...config,
    plugins: [
      [
        '@module-federation/metro/babel-plugin',
        { ...federationOptions, globalPrefix: config.options.globalPrefix },
      ],
      ...patches,
      ...config.plugins,
    ],
  });
  if (config.options.type === 'script' && result?.ast) {
    patchScriptRuntimeAst(result.ast);
  }
  return result;
}

module.exports = {
  ...babelTransformer,
  transform,
  // Metro 0.84 passes `{ projectRoot, enableBabelRCLookup }`, which
  // transformers such as Metro's and Expo's use to hash the app's Babel config.
  getCacheKey(...args) {
    return JSON.stringify([
      babelTransformer.getCacheKey?.(...args) ?? '',
      patchScriptRuntimeAst.getCacheKey(),
      pluginsCacheKey,
    ]);
  },
};
