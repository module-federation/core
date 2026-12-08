/* eslint-disable no-undef */
const babelTransformer = require(__BABEL_TRANSFORMER_PATH__);
const federationOptions = __FEDERATION_OPTIONS__;
const patches = __BABEL_PATCHES__;
const patchScriptRuntimeAst = require(__SCRIPT_RUNTIME_PATCH_PATH__);
/* eslint-enable no-undef */

function transform(config) {
  const options = config.options || {};
  return Promise.resolve(
    babelTransformer.transform({
      ...config,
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

module.exports = {
  ...babelTransformer,
  transform,
  getCacheKey() {
    return JSON.stringify([
      babelTransformer.getCacheKey?.() ?? '',
      patchScriptRuntimeAst.getCacheKey(),
    ]);
  },
};
