const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const { mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { dirname, resolve } = require('node:path');

// Run separately after both families are installed. This uses the published
// old constructor, not a current instance with selected properties deleted.
const [currentDirectory, legacyDirectory] = process.argv.slice(2);
assert(
  currentDirectory && legacyDirectory,
  'Expected current and legacy consumer directories',
);
const current = createRequire(resolve(currentDirectory, 'package.json'));
const legacy = createRequire(resolve(legacyDirectory, 'package.json'));
const runtime = current('@module-federation/runtime');
const currentCore = current('@module-federation/runtime-core');
const oldCore = legacy('@module-federation/runtime-core');
// This pinned older package does not export its package.json subpath.
const oldManifest = JSON.parse(
  readFileSync(
    resolve(
      dirname(legacy.resolve('@module-federation/runtime-core')),
      '../package.json',
    ),
    'utf8',
  ),
);
assert.equal(oldManifest.name, '@module-federation/runtime-core');
const oldVersion = oldManifest.version;

async function checkCompiledSharing() {
  const webpack = current('webpack');
  const { ModuleFederationPlugin } = current(
    '@module-federation/enhanced/webpack',
  );
  const context = resolve(currentDirectory, 'fixtures/legacy-provider');
  mkdirSync(context, { recursive: true });
  writeFileSync(resolve(context, 'answer.mjs'), 'export const value = 721;');
  writeFileSync(
    resolve(context, 'entry.cjs'),
    "module.exports = import('answer').then(m => m.value);",
  );
  const compiler = webpack({
    context,
    mode: 'production',
    target: 'async-node',
    entry: './entry.cjs',
    output: {
      path: resolve(context, 'dist'),
      filename: 'main.cjs',
      library: { type: 'commonjs-module' },
      publicPath: '/',
    },
    externalsType: 'var',
    resolve: { alias: { answer: resolve(context, 'answer.mjs') } },
    plugins: [
      new ModuleFederationPlugin({
        name: 'compiled_provider_consumer',
        dts: false,
        manifest: false,
        experiments: { externalRuntime: true },
        shared: {
          answer: {
            version: '1.0.0',
            requiredVersion: '*',
            treeShaking: { mode: 'runtime-infer' },
          },
        },
      }),
    ],
  });
  const { promisify } = require('node:util');
  try {
    const stats = await promisify(compiler.run).call(compiler);
    assert(!stats.hasErrors(), stats.toString({ all: false, errors: true }));
  } finally {
    await promisify(compiler.close).call(compiler);
  }
  currentCore.resetFederationGlobalInfo();
  globalThis._FEDERATION_RUNTIME_CORE = oldCore;
  assert.equal(oldCore.getGlobalSnapshotInfoByModuleInfo, undefined);
  const value = await current(resolve(context, 'dist/main.cjs'));
  assert.equal(value, 721);
  return value;
}

(async () => {
  const compiledSharedValue = await checkCompiledSharing();
  for (const labeled of [false, true]) {
    currentCore.resetFederationGlobalInfo();
    globalThis._FEDERATION_RUNTIME_CORE = oldCore;
    if (labeled)
      globalThis._FEDERATION_RUNTIME_CORE_FROM = {
        name: 'published-provider',
        version: oldVersion,
      };
    else delete globalThis._FEDERATION_RUNTIME_CORE_FROM;
    currentCore.setGlobalFederationConstructor(oldCore.ModuleFederation, true);
    const name = `legacy-provider-${labeled}`;
    const instance = runtime.init({
      name,
      shared: { answer: { version: '1.0.0', lib: () => ({ value: 42 }) } },
    });
    assert.equal(instance.constructor, oldCore.ModuleFederation);
    assert.equal(
      instance.capabilities,
      undefined,
      'Control must predate capability metadata',
    );
    assert.equal((await instance.loadShare('answer'))().value, 42);
    assert.equal(runtime.init({ name }), instance);
    assert.equal(runtime.getInstance(), instance);
    assert.deepEqual(currentCore.CurrentGlobal.__FEDERATION__.__INSTANCES__, [
      instance,
    ]);
  }
  console.log(
    JSON.stringify({
      test: 'published-legacy-external-provider',
      providerVersion: oldVersion,
      metadataModes: 2,
      sharedValue: 42,
      compiledSharedValue,
      passed: true,
    }),
  );
})()
  .finally(() => {
    delete globalThis._FEDERATION_RUNTIME_CORE;
    delete globalThis._FEDERATION_RUNTIME_CORE_FROM;
    currentCore.resetFederationGlobalInfo();
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
