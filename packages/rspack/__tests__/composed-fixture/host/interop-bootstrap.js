import runtimeDefault, * as runtime from '@module-federation/runtime';
import { getInstance } from '@module-federation/runtime/instance';
import { run as values } from './bootstrap.js';

export function run() {
  return {
    ...values(),
    exports: Object.keys(runtimeDefault).sort(),
    namedExports: Object.keys(runtime)
      .filter((name) => name !== 'default')
      .sort(),
    apiIdentity: Object.keys(runtimeDefault).every(
      (name) => runtimeDefault[name] === runtime[name],
    ),
    namespaceIdentity: runtimeDefault === runtime.default,
    generatedFullApiIdentity: Object.keys(runtimeDefault).every(
      (name) =>
        __webpack_require__.federation.runtime[name] === runtimeDefault[name],
    ),
    instanceIdentity:
      runtimeDefault.getInstance() ===
        __webpack_require__.federation.instance &&
      runtime.getInstance() === getInstance() &&
      getInstance() === __webpack_require__.federation.instance &&
      require('@module-federation/runtime/instance').getInstance() ===
        getInstance(),
  };
}
