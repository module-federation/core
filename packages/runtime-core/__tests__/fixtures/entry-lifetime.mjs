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

function consumer(name) {
  const source = `module.exports = {init() {}, get:async () => () => ${JSON.stringify(name)}}`;
  const url = 'data:text/javascript,' + encodeURIComponent(source);
  return new FederationKernel(
    {
      name,
      remotes,
      plugins: [{ name: 'select-build', createScript: () => ({ url }) }],
    },
    { remote, platform: node },
  );
}
const a = consumer('A');
const b = consumer('B');
assert.equal(await a.loadRemote('catalog/first'), 'A');
assert.equal(await b.loadRemote('catalog/second'), 'B');
assert.equal(await a.loadRemote('catalog/third'), 'A');
