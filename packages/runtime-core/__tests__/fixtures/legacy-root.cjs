const assert = require('node:assert/strict');

// The exported Module is selected at module evaluation, like a bundler define.
globalThis.FEDERATION_OPTIMIZE_NO_REMOTE = true;
const { Module, ModuleFederation } = require('@module-federation/runtime-core');

assert.throws(() => new Module({}), /Remote loading is disabled/);
const instance = new ModuleFederation({ name: 'legacy-root-module-switch' });
assert.deepEqual(instance.options.remotes, []);
assert.equal(instance.capabilities.remote, undefined);
console.log(JSON.stringify({ disabledModule: true }));
