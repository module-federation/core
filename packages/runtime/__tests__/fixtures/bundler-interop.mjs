import assert from 'node:assert/strict';
import runtimeDefault, * as interop from '@module-federation/runtime/bundler-interop';
import * as runtime from '@module-federation/runtime';
import * as namedBundler from '@module-federation/runtime/bundler';
import { init } from '@module-federation/runtime/compose';
import { getInstance } from '@module-federation/runtime/instance';
import { remote } from '@module-federation/runtime-core/remote';
import { shared } from '@module-federation/runtime-core/shared';
import { snapshot } from '@module-federation/runtime-core/snapshot';
import { web } from '@module-federation/runtime-core/platform/web';

assert.equal(runtimeDefault, runtime);
assert.equal(interop.default, runtime);
assert.equal(Object.hasOwn(namedBundler, 'default'), false);
assert.deepEqual(
  Object.keys(interop).filter((name) => name !== 'default'),
  Object.keys(runtime),
);
for (const name of Object.keys(runtime)) {
  assert.equal(interop[name], runtime[name], name);
  assert.equal(namedBundler[name], runtime[name], name);
}

const options = { name: 'bundler-interop-identity' };
const host = init(options, { remote, shared, snapshot, platform: web });
assert.equal(runtimeDefault.init(options), host);
assert.equal(interop.getInstance(), host);
assert.equal(runtimeDefault.getInstance(), host);
assert.equal(getInstance(), host);

host.initRawContainer('catalog', 'https://example.test/remoteEntry.js', {
  init() {},
  get: async () => () => 'bundler-interop-result',
});
runtimeDefault.registerRemotes([
  { name: 'catalog', entry: 'https://example.test/remoteEntry.js' },
]);
assert.equal(
  await runtimeDefault.loadRemote('catalog/Button'),
  'bundler-interop-result',
);

console.log(
  JSON.stringify({
    exports: Object.keys(runtime),
    sameNamespace: true,
    sameInstance: true,
  }),
);
