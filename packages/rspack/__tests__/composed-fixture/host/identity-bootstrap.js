import { getInstance } from '@module-federation/runtime/instance';
import { run as values } from './bootstrap.js';

export function run() {
  return {
    ...values(),
    instanceIdentity: getInstance() === __webpack_require__.federation.instance,
  };
}
