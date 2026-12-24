import assert from 'node:assert/strict';
import { setImmediate as tick } from 'node:timers/promises';
import { ModuleFederation } from '@module-federation/runtime-core';
import { FederationKernel } from '@module-federation/runtime-core/kernel';
import { remote } from '@module-federation/runtime-core/remote';
import { node } from '@module-federation/runtime-core/platform/node';

const refs = [];
const entry = { init() {}, get: async () => () => 42 };
const plugin = { name: 'same-plugin', loadEntry: () => entry };
const remotes = [
  { name: 'catalog', entry: 'https://example.test/remoteEntry.js' },
];

async function request(plugins) {
  const host = new ModuleFederation({ name: 'request', remotes, plugins });
  refs.push(new WeakRef(host));
  assert.equal(await host.loadRemote('catalog/value'), 42);
}

globalThis.catalog = entry;
for (let i = 0; i < 16; i++) {
  await request([plugin]);
  await request([]);
}
delete globalThis.catalog;
for (let i = 0; i < 10; i++) {
  await tick();
  global.gc();
  if (refs.every((ref) => !ref.deref())) break;
}
assert.equal(refs.filter((ref) => ref.deref()).length, 0);

function consumer(name, url) {
  return new FederationKernel(
    {
      name,
      remotes,
      plugins: [{ name: 'select-build', createScript: () => ({ url }) }],
    },
    { remote, platform: node },
  );
}

const a = consumer(
  'A',
  "data:text/javascript,module.exports = { init() {}, get: async () => () => 'A' }",
);
const b = consumer(
  'B',
  "data:text/javascript,module.exports = { init() {}, get: async () => () => 'B' }",
);
assert.equal(await a.loadRemote('catalog/first'), 'A');
assert.equal(await b.loadRemote('catalog/second'), 'B');
assert.equal(await a.loadRemote('catalog/third'), 'A');

// Hold the original response until the public runtime has loaded its
// replacement. A lock on the global name would deadlock this sequence.
const originalFetch = globalThis.fetch;
const oldUrl = 'https://example.test/old.js';
const newUrl = 'https://example.test/new.js';
let release;
let started;
const pending = new Promise((resolve) => {
  release = resolve;
});
const requested = new Promise((resolve) => {
  started = resolve;
});
try {
  globalThis.fetch = async (url) => {
    if (url === oldUrl) {
      started();
      await pending;
      return new Response(
        "module.exports = { init() {}, get: async () => () => 'old' }",
      );
    }
    assert.equal(url, newUrl);
    return new Response(
      "module.exports = { init() {}, get: async () => () => 'new' }",
    );
  };
  const host = new ModuleFederation({
    name: 'failover',
    remotes: [{ name: 'store', entry: oldUrl }],
  });
  const old = host.loadRemote('store/value');
  await requested;
  host.registerRemotes([{ name: 'store', entry: newUrl }], { force: true });
  assert.equal(await host.loadRemote('store/value'), 'new');
  const replacement = globalThis.store;
  release();
  assert.equal(await old, 'old');
  assert.equal(globalThis.store, replacement);
  assert.equal(await host.loadRemote('store/next'), 'new');
} finally {
  release();
  globalThis.fetch = originalFetch;
  delete globalThis.store;
}
