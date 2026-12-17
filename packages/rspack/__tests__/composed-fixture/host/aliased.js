import bundler from '@module-federation/webpack-bundler-runtime';
import interop from './interop.js';

const commonjs = require('@module-federation/webpack-bundler-runtime');

export default interop.then((value) => ({
  ...value,
  esmRuntimeIdentity:
    bundler.bundlerRuntime === __webpack_require__.federation.bundlerRuntime,
  commonjsOptionsIdentity:
    commonjs.bundlerRuntimeOptions ===
    __webpack_require__.federation.bundlerRuntimeOptions,
}));
