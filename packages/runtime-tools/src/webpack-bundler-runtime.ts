import webpackBundlerRuntime from '@module-federation/webpack-bundler-runtime';

const normalizedWebpackBundlerRuntime =
  // Support both CJS module.exports payload and transpiled default payload.
  (webpackBundlerRuntime as { default?: typeof webpackBundlerRuntime })
    .default ?? webpackBundlerRuntime;

export default normalizedWebpackBundlerRuntime;
