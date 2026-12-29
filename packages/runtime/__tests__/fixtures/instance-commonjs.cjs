const assert = require('node:assert/strict');
const composed = require('@module-federation/runtime/compose');
const instanceApi = require('@module-federation/runtime/instance');
const publicRuntime = require('@module-federation/runtime');
const { remote } = require('@module-federation/runtime-core/remote');
const { shared } = require('@module-federation/runtime-core/shared');
const { web } = require('@module-federation/runtime-core/platform/web');

async function main() {
  for (const request of [
    '@module-federation/runtime',
    '@module-federation/runtime/compose',
    '@module-federation/runtime/instance',
  ]) {
    assert.ok(require.resolve(request).endsWith('.cjs'), request);
  }
  // The kernel's require condition intentionally selects the public core root.
  assert.equal(
    require.resolve('@module-federation/runtime-core/kernel'),
    require.resolve('@module-federation/runtime-core'),
  );

  const options = { name: 'commonjs-instance-api' };
  const capabilities = { remote, platform: web };
  const host = composed.init(options, capabilities);
  // Reinitialization executes the guard imported through that CommonJS alias.
  assert.equal(composed.init(options, capabilities), host);
  assert.equal(publicRuntime.init(options), host);
  assert.equal(instanceApi.getInstance(), host);
  assert.equal(publicRuntime.getInstance(), host);

  instanceApi.registerRemotes([
    { name: 'catalog', entry: 'https://example.test/remoteEntry.js' },
  ]);
  host.initRawContainer('catalog', 'https://example.test/remoteEntry.js', {
    init() {},
    get: async () => () => 'commonjs-api-result',
  });
  const results = await Promise.all([
    instanceApi.loadRemote('catalog/Button'),
    publicRuntime.loadRemote('catalog/Button'),
  ]);
  assert.deepEqual(results, ['commonjs-api-result', 'commonjs-api-result']);

  assert.throws(
    () => composed.init(options, { ...capabilities, shared }),
    /the requested shared capability is unavailable/,
  );
  const other = composed.createInstance({ name: 'commonjs-other' }, {});
  assert.equal(
    instanceApi.getInstance((value) => value.name === other.name),
    other,
  );
  assert.equal(instanceApi.getInstance(), host);

  console.log(JSON.stringify({ results, sameInstance: true }));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
