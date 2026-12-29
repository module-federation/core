const assert = require('node:assert/strict');

async function main() {
  assert.equal(Object.hasOwn(globalThis, '__FEDERATION__'), false);
  assert.equal(
    Object.hasOwn(globalThis, '__GLOBAL_LOADING_REMOTE_ENTRY__'),
    false,
  );
  assert.deepEqual(require('@module-federation/runtime-core/types'), {});
  assert.equal(Object.hasOwn(globalThis, '__FEDERATION__'), false);
  assert.equal(
    Object.hasOwn(globalThis, '__GLOBAL_LOADING_REMOTE_ENTRY__'),
    false,
  );

  let initializations = 0;
  let requests = 0;
  let factoryCalls = 0;
  const providerConstructor = function ExistingProvider() {};
  const sharedScopes = {};
  const plugins = [
    {
      name: 'cjs-initialization-order',
      beforeInit(args) {
        initializations++;
        return args;
      },
    },
  ];
  const federation = {
    __GLOBAL_PLUGIN__: plugins,
    __INSTANCES__: [],
    __SHARE__: sharedScopes,
    __DEBUG_CONSTRUCTOR__: providerConstructor,
  };
  globalThis.__FEDERATION__ = federation;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = () => {
    requests++;
    throw new Error(
      'Importing runtime entries must not fetch remote resources',
    );
  };

  try {
    // Load a capability before the public root to exercise shared-chunk order.
    const { shared } = require('@module-federation/runtime-core/shared');
    const { remote } = require('@module-federation/runtime-core/remote');
    const { snapshot } = require('@module-federation/runtime-core/snapshot');
    const { web } = require('@module-federation/runtime-core/platform/web');
    const { node } = require('@module-federation/runtime-core/platform/node');
    const {
      universal,
    } = require('@module-federation/runtime-core/platform/universal');
    const core = require('@module-federation/runtime-core');
    const kernel = require('@module-federation/runtime-core/kernel');
    const runtime = require('@module-federation/runtime');
    const runtimeCore = require('@module-federation/runtime/core');
    const compose = require('@module-federation/runtime/compose');
    const api = require('@module-federation/runtime/instance');

    assert.equal(core.CurrentGlobal.__FEDERATION__, federation);
    assert.equal(federation.__SHARE__, sharedScopes);
    assert.equal(federation.__GLOBAL_PLUGIN__, plugins);
    assert.equal(core.getGlobalFederationConstructor(), providerConstructor);
    assert.equal(initializations, 0);
    assert.equal(requests, 0);
    assert.deepEqual(federation.__INSTANCES__, []);
    assert.deepEqual(sharedScopes, {});

    // CJS kernel deliberately uses the full root namespace as its fallback.
    assert.equal(kernel, core);
    assert.equal(runtime.ModuleFederation, core.ModuleFederation);
    assert.equal(runtimeCore.ModuleFederation, core.ModuleFederation);
    assert.equal(runtimeCore.default.FederationKernel, core.FederationKernel);
    assert.equal(runtime.getRemoteEntry, core.getRemoteEntry);

    for (const subpath of [
      '',
      '/shared',
      '/remote',
      '/snapshot',
      '/platform/web',
      '/platform/node',
      '/platform/universal',
      '/types',
    ]) {
      const specifier = `@module-federation/runtime-core${subpath}`;
      assert.deepEqual(
        Object.keys(require(specifier)).sort(),
        Object.keys(await import(specifier)).sort(),
        `CJS must retain exactly the public exports of ${specifier}`,
      );
    }
    assert.equal(core.CurrentGlobal.__FEDERATION__, federation);
    assert.equal(core.getGlobalFederationConstructor(), providerConstructor);
    assert.equal(initializations, 0);
    assert.equal(requests, 0);

    core.setGlobalFederationConstructor(undefined, true);
    const options = (name) => ({
      name,
      shared: {
        literal: {
          version: '1.0.0',
          lib: () => {
            factoryCalls++;
            return 42;
          },
          shareConfig: { singleton: true },
        },
      },
    });
    const capabilities = { shared, remote, snapshot, platform: universal };
    const full = runtime.init(options('cjs-full'));
    assert.equal(full.capabilities.shared, shared);
    assert.equal(full.capabilities.remote, remote);
    assert.equal(full.capabilities.snapshot, snapshot);
    assert.equal(full.platform, universal);
    assert.equal(api.getInstance(), full);
    assert.equal(compose.init(options('cjs-full'), capabilities), full);

    const composed = compose.init(options('cjs-composed'), capabilities);
    assert.ok(composed instanceof core.FederationKernel);
    assert.equal(
      composed.sharedHandler.constructor,
      full.sharedHandler.constructor,
    );
    assert.equal(
      composed.remoteHandler.constructor,
      full.remoteHandler.constructor,
    );
    assert.equal(composed.loaderHook.constructor, full.loaderHook.constructor);
    assert.equal(runtime.getInstance(), composed);
    assert.equal(api.getInstance(), composed);
    assert.equal(
      federation.__INSTANCES__.filter(
        (instance) => instance.options.name === 'cjs-composed',
      ).length,
      1,
    );
    assert.equal(
      compose.createInstance(options('cjs-web'), {
        ...capabilities,
        platform: web,
      }).platform,
      web,
    );
    assert.equal(
      compose.createInstance(options('cjs-node'), {
        ...capabilities,
        platform: node,
      }).platform,
      node,
    );
    assert.equal(factoryCalls, 0);
    assert.equal(requests, 0);
    const factory = await runtime.loadShare('literal');
    assert.equal(factory(), 42);
    assert.equal(factoryCalls, 1);

    let entryEvaluations = 0;
    const entryExports = {
      init() {},
      get(expose) {
        assert.equal(expose, './literal');
        return () => ({ value: 73 });
      },
    };
    const remoteInfo = {
      name: 'cjs-cache-remote',
      entry: 'https://cjs-cache.invalid/remoteEntry.js',
      type: 'global',
    };
    const cacheHost = compose.createInstance(
      { name: 'cjs-cache', remotes: [remoteInfo] },
      {
        shared,
        remote,
        platform: {
          ...node,
          async loadEntry() {
            entryEvaluations++;
            return entryExports;
          },
        },
      },
    );
    const [entry, loaded] = await Promise.all([
      core.getRemoteEntry({
        origin: cacheHost,
        remoteInfo: core.getRemoteInfo(remoteInfo),
      }),
      cacheHost.loadRemote('cjs-cache-remote/literal'),
    ]);
    assert.equal(entry, entryExports);
    assert.deepEqual(loaded, { value: 73 });
    assert.equal(entryEvaluations, 1);
    assert.equal(requests, 0);
    console.log(
      '[node20-compat] CJS exports, initialization, instance identities, and entry cache verified',
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
