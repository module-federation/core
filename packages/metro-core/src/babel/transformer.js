/* eslint-disable no-undef */
const babelTransformer = require(__BABEL_TRANSFORMER_PATH__);
const federationOptions = __FEDERATION_OPTIONS__;
const patches = __BABEL_PATCHES__;
/* eslint-enable no-undef */

function transform(config) {
  return babelTransformer.transform({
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
}

module.exports = { ...babelTransformer, transform };
