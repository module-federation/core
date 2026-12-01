const assert = require('node:assert/strict');

// Set this before loading the built packages, as a compiler definition would.
globalThis.ENV_TARGET = 'node';
const {
  FederationKernel,
  ModuleFederation,
} = require('@module-federation/runtime-core');
const { remote } = require('@module-federation/runtime-core/remote');
const { snapshot } = require('@module-federation/runtime-core/snapshot');

async function main() {
  let metadataBeforeInit;
  const full = new ModuleFederation({
    name: 'node-full-snapshot',
    plugins: [
      {
        name: 'observe-snapshot-metadata',
        beforeInit(args) {
          metadataBeforeInit = args.origin.capabilities;
          return args;
        },
      },
    ],
  });
  assert.equal(full.platform.isBrowser(), false);
  assert.equal(full.capabilities, metadataBeforeInit);
  assert.equal(Object.isFrozen(metadataBeforeInit), true);
  assert.equal(full.capabilities.snapshot.id, snapshot.id);
  assert.deepEqual(
    full.options.plugins.slice(0, 2).map((plugin) => plugin.name),
    ['snapshot-plugin', 'generate-preload-assets-plugin'],
  );

  const makeKernel = (inBrowser) =>
    new FederationKernel(
      { name: `explicit-platform-${inBrowser}` },
      {
        remote,
        snapshot,
        platform: {
          isBrowser: () => inBrowser,
          loadEntry: async () => undefined,
          loadScript: async () => undefined,
        },
      },
    );
  const browserKernel = makeKernel(true);
  const nodeKernel = makeKernel(false);
  assert.equal(browserKernel.capabilities.snapshot, snapshot);
  const remoteInfo = {
    name: 'preload-remote',
    entry: 'https://remote.test/remoteEntry.js',
    type: 'global',
    entryGlobalName: 'preload_remote',
    shareScope: 'default',
  };
  const generate = (origin) =>
    origin.remoteHandler.hooks.lifecycle.generatePreloadAssets.emit({
      origin,
      remote: remoteInfo,
      remoteInfo,
      preloadOptions: { remote: remoteInfo, preloadConfig: {} },
      globalSnapshot: {},
      remoteSnapshot: {},
    });
  const fullAssets = await generate(full);
  assert.deepEqual(fullAssets, {
    cssAssets: [],
    jsAssetsWithoutEntry: [],
    entryAssets: [],
  });
  assert.notEqual(await generate(full), fullAssets);
  const browserAssets = await generate(browserKernel);
  assert.equal(browserAssets.entryAssets[0].url, remoteInfo.entry);
  const nodeAssets = await generate(nodeKernel);
  assert.deepEqual(nodeAssets, fullAssets);
  console.log(
    JSON.stringify({
      fullEntryAssets: fullAssets.entryAssets.length,
      browserKernelEntryAssets: browserAssets.entryAssets.length,
      nodeKernelEntryAssets: nodeAssets.entryAssets.length,
    }),
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
