import {
  createInstance,
  helpers,
  ModuleFederation,
} from '@module-federation/enhanced/runtime';
import * as sdk from '@module-federation/sdk';
import { loadServiceClient } from '../src/service/client';
import type { BridgeServiceClient } from '../src/service/protocol';
jest.mock('@module-federation/sdk', () => ({
  ...jest.requireActual('@module-federation/sdk'),
  loadScript: jest.fn(),
}));

const name = 'service_client_fixture';
const snapshot = (buildVersion: string) => ({
  version: `https://service.test/${buildVersion}/mf-manifest.json`,
  buildVersion,
  remoteEntry: 'entry.js',
  remoteEntryType: 'global' as const,
  globalName: name,
  publicPath: `https://service.test/${buildVersion}/`,
  modules: [],
  remotesInfo: {},
  shared: [],
});
afterEach(() => {
  jest.restoreAllMocks();
  helpers.global.resetFederationGlobalInfo();
  delete (globalThis as any)[name];
});

it('releases mount snapshots, plugins and entry promises after the last user unmounts', async () => {
  const parent = createInstance({ name: 'parent', shared: {} });
  const client: BridgeServiceClient = {
    name,
    expose: './App',
    snapshot: snapshot('v2'),
  };
  let producer!: ModuleFederation;
  const factory = () => ({ render() {}, destroy() {} });
  const loading = jest.mocked(sdk.loadScript).mockImplementation(async () => {
    (globalThis as any)[name] = {
      init() {
        producer ||= createInstance({ name, id: `${name}:v2`, remotes: [] });
      },
      get: async () => () => ({ default: factory }),
    };
  });
  const first = await loadServiceClient(client, parent);
  const second = await loadServiceClient(client, parent);
  expect(first.factory).toBe(factory);
  expect(second.factory).toBe(factory);
  expect(loading).toHaveBeenCalledTimes(1);
  const pluginCount = () =>
    producer.options.plugins.filter((p) =>
      p?.name.startsWith('bridge-service-client-snapshots-'),
    ).length;
  expect(pluginCount()).toBe(2);
  first.release();
  expect(pluginCount()).toBe(1);
  expect(Object.keys(globalThis.__GLOBAL_LOADING_REMOTE_ENTRY__)).toHaveLength(
    1,
  );
  second.release();
  second.release();
  expect(pluginCount()).toBe(0);
  expect(Object.keys(globalThis.__GLOBAL_LOADING_REMOTE_ENTRY__)).toHaveLength(
    0,
  );
  expect(
    Object.keys(globalThis.__FEDERATION__.moduleInfo).filter((key) =>
      key.startsWith('bridge_service_client_'),
    ),
  ).toEqual([]);
  expect(
    globalThis.__FEDERATION__.__INSTANCES__.filter((instance) =>
      instance.name.startsWith('bridge_service_client_'),
    ),
  ).toEqual([]);
});

it('selects a late dependency even when its producer registers an older configured URL', async () => {
  const parent = createInstance({ name: 'parent', shared: {} });
  const client: BridgeServiceClient = {
    name,
    expose: './App',
    snapshot: snapshot('v1'),
  };
  let producer!: ModuleFederation;
  jest.mocked(sdk.loadScript).mockImplementation(async () => {
    (globalThis as any)[name] = {
      init() {
        producer = createInstance({ name, id: `${name}:v1`, remotes: [] });
      },
      get: async () => () => ({
        default: () => ({ render() {}, destroy() {} }),
      }),
    };
  });
  const loaded = await loadServiceClient(client, parent);
  try {
    const selected = snapshot('nested-v3');
    client.dependencies = [{ name: 'dynamic', snapshot: selected }];
    const configuredEntry = snapshot('nested-v1').version;
    producer.registerRemotes([{ name: 'dynamic', entry: configuredEntry }]);
    const result = await producer.snapshotHandler.loadRemoteSnapshotInfo({
      moduleInfo: { name: 'dynamic', entry: configuredEntry },
    });
    expect(result.remoteSnapshot.buildVersion).toBe('nested-v3');
    expect(result.remoteSnapshot.version).toBe(selected.version);
  } finally {
    loaded.release();
  }
});

it('supports root expose "." without trailing slash and produces order-independent compact view keys', async () => {
  const parent = createInstance({ name: 'parent-root', shared: {} });
  const factory = () => ({ render() {}, destroy() {} });
  const get = jest.fn(async (expose: string) => {
    expect(expose).toBe('.');
    return () => ({ default: factory });
  });
  const loadedUrls: string[] = [];
  jest.mocked(sdk.loadScript).mockImplementation(async (url) => {
    loadedUrls.push(url);
    (globalThis as any)[name] = {
      init() {},
      get,
    };
  });
  const depA = { name: 'dep_a', snapshot: snapshot('dep-a-v1') };
  const depB = { name: 'dep_b', snapshot: snapshot('dep-b-v1') };

  const first = await loadServiceClient(
    {
      name,
      expose: '.',
      snapshot: snapshot('root-v1'),
      dependencies: [depB, depA],
    },
    parent,
  );
  const second = await loadServiceClient(
    {
      name,
      expose: '.',
      snapshot: snapshot('root-v1'),
      dependencies: [depA, depB],
    },
    parent,
  );
  try {
    expect(first.factory).toBe(factory);
    expect(second.factory).toBe(factory);
    expect(get).toHaveBeenCalledWith('.');
    expect(loadedUrls).toEqual(['https://service.test/root-v1/entry.js']);
    const globalLoadingKeys = Object.keys(
      globalThis.__GLOBAL_LOADING_REMOTE_ENTRY__,
    );
    expect(globalLoadingKeys).toHaveLength(1);
    const viewParam = globalLoadingKeys[0].match(
      /mf_service_view=([^:&]+)/,
    )?.[1];
    expect(viewParam).toMatch(/^[0-9a-f]{16}$/);
  } finally {
    first.release();
    second.release();
  }
});

it('reuses an already-loaded Host container for the same buildVersion without re-fetching remoteEntry, while cache-busting unhashed URLs on new buildVersion', async () => {
  const hostFactory = () => ({ render() {}, destroy() {} });
  const hostContainer = {
    init() {},
    get: jest.fn(async () => () => ({ default: hostFactory })),
  };
  const unhashedSnapshot = (buildVersion: string) => ({
    ...snapshot(buildVersion),
    version: 'https://service.test/vmok-manifest.json',
    publicPath: 'https://service.test/',
    remoteEntry: 'vmok-remote-entry.js',
  });
  const parent = createInstance({ name: 'parent-reuse', shared: {} });
  parent.moduleCache.set(name, {
    remoteInfo: {
      name,
      entry: 'https://service.test/vmok-remote-entry.js',
      buildVersion: 'build-1',
    },
    remoteEntryExports: hostContainer,
  } as any);

  const loadedUrls: string[] = [];
  const nextFactory = () => ({ render() {}, destroy() {} });
  jest.mocked(sdk.loadScript).mockImplementation(async (url) => {
    loadedUrls.push(url);
    (globalThis as any)[name] = {
      init() {},
      get: async () => () => ({ default: nextFactory }),
    };
  });

  // Same buildVersion as Host moduleCache -> 0 script network fetches!
  const reused = await loadServiceClient(
    {
      name,
      expose: './App',
      snapshot: unhashedSnapshot('build-1'),
    },
    parent,
  );
  expect(reused.factory).toBe(hostFactory);
  expect(loadedUrls).toEqual([]);

  // New buildVersion ('build-2') deployed at the exact same unhashed URL ->
  // appends mf_service_build=build-2 so browser cache does not serve 'build-1'.
  const updated = await loadServiceClient(
    {
      name,
      expose: './App',
      snapshot: unhashedSnapshot('build-2'),
    },
    parent,
  );
  try {
    expect(updated.factory).toBe(nextFactory);
    expect(loadedUrls).toEqual([
      'https://service.test/vmok-remote-entry.js?mf_service_build=build-2',
    ]);
  } finally {
    reused.release();
    updated.release();
  }
});

it('releases loadServiceClient scope in browser runtime plugin when selected.factory() throws', async () => {
  const { default: bridgeServicePlugin } =
    await import('../src/service/runtime-plugin');
  jest.mocked(sdk.loadScript).mockImplementation(async () => {
    (globalThis as any)[name] = {
      init() {},
      get: async () => () => ({
        default: () => {
          throw new Error('provider init exploded');
        },
      }),
    };
  });
  const remoteSnapshot = {
    ...snapshot('throw-v1'),
    serviceBaseUrl: 'https://service.test/',
    modules: [
      {
        moduleName: 'App',
        modulePath: './App',
        render: 'bridge',
        servicePath: 'render',
        assets: { js: { sync: [], async: [] }, css: { sync: [], async: [] } },
      },
    ],
  } as any;
  const host = createInstance({
    name: 'host-plugin-throw',
    remotes: [{ name, entry: remoteSnapshot.version }],
    shareStrategy: 'loaded-first',
    plugins: [
      bridgeServicePlugin({ ingressPath: '/_modern/mf/service' }),
      {
        name: 'fixture-snap',
        loadSnapshot: (args) => ({ ...args, remoteSnapshot }),
      },
    ],
  });
  const mod = await host.loadRemote<{ default: () => unknown }>(`${name}/App`);
  await expect(mod!.default()).rejects.toThrow('provider init exploded');
  expect(
    globalThis.__FEDERATION__.__INSTANCES__.filter((instance) =>
      instance.name.startsWith('bridge_service_client_'),
    ),
  ).toEqual([]);
  expect(Object.keys(globalThis.__GLOBAL_LOADING_REMOTE_ENTRY__)).toEqual([]);
});

describe('legacy MF 2.x / Vmok v1 global ModuleFederation constructor compatibility', () => {
  function installLegacyMF2Constructor() {
    const previousCtor = helpers.global.getGlobalFederationConstructor();
    const BaseConstructor = previousCtor || ModuleFederation;
    const legacyInstances: ModuleFederation[] = [];
    class LegacyMF2Federation extends BaseConstructor {
      constructor(options: any) {
        super(options);
        legacyInstances.push(this);
        // Simulate runtime-core@0.0.0-next-20250815085405:
        // 1. Missing newer hooks (`afterInitRemote`, `loadRemoteSnapshot`) on lifecycle objects
        //    when plugins are registered and removed.
        delete (this.loaderHook.lifecycle as any).afterInitRemote;
        delete (this.snapshotHandler.hooks.lifecycle as any).loadRemoteSnapshot;
        // Keep v3 base-class internal `.emit(...)` calls inert during loadRemote
        // while keeping both hook keys absent from `lifecycle` during register/release.
        const originalLoadRemote = this.remoteHandler.loadRemote.bind(
          this.remoteHandler,
        );
        this.remoteHandler.loadRemote = async (id: string, opts?: any) => {
          const prevAfterInit = (this.loaderHook.lifecycle as any)
            .afterInitRemote;
          const prevLoadRemoteSnap = (
            this.snapshotHandler.hooks.lifecycle as any
          ).loadRemoteSnapshot;
          if (!prevAfterInit) {
            (this.loaderHook.lifecycle as any).afterInitRemote = {
              emit: async () => undefined,
            };
          }
          if (!prevLoadRemoteSnap) {
            (this.snapshotHandler.hooks.lifecycle as any).loadRemoteSnapshot = {
              emit: async (payload: any) => payload,
            };
          }
          try {
            return await originalLoadRemote(id, opts);
          } finally {
            if (!prevAfterInit) {
              delete (this.loaderHook.lifecycle as any).afterInitRemote;
            }
            if (!prevLoadRemoteSnap) {
              delete (this.snapshotHandler.hooks.lifecycle as any)
                .loadRemoteSnapshot;
            }
          }
        };

        // 2. Patch every PluginSystem.removePlugin to match 2025-08-15 behavior:
        // iterating Object.keys(plugin) directly without guarding missing lifecycle keys,
        // which throws `TypeError: Cannot read properties of undefined (reading 'remove')`.
        for (const system of [
          this.hooks,
          this.remoteHandler.hooks,
          this.snapshotHandler.hooks,
          this.sharedHandler.hooks,
          this.loaderHook,
          this.bridgeHook,
        ]) {
          system.removePlugin = function legacyRemovePlugin(
            pluginName: string,
          ) {
            const plugin = this.registerPlugins[pluginName] as Record<
              string,
              any
            >;
            if (!plugin) {
              throw new Error(`The plugin "${pluginName}" is not registered.`);
            }
            Object.keys(plugin).forEach((key) => {
              if (key !== 'name') {
                // Intentionally unguarded: crashes if `this.lifecycle[key]` is undefined!
                (this.lifecycle as any)[key].remove(plugin[key]);
              }
            });
          };
        }
      }
    }
    helpers.global.setGlobalFederationConstructor(LegacyMF2Federation, true);
    return {
      legacyInstances,
      restore: () => {
        helpers.global.setGlobalFederationConstructor(previousCtor, true);
      },
    };
  }

  it('loads and releases cleanly on legacy MF 2.x constructor with non-.json Vmok semver snapshot.version and strict removePlugin', async () => {
    const { legacyInstances, restore: restoreCtor } =
      installLegacyMF2Constructor();
    try {
      const parent = createInstance({ name: 'legacy-arena-host', shared: {} });
      const vmokSnapshot = {
        ...snapshot('vmok-build-42'),
        // Vmok semver version (does NOT contain '.json'!)
        version: '1.0.42',
        publicPath: 'https://cdn.arena.test/app/',
        remoteEntry: 'vmok-remote-entry.js',
        globalName: 'vmok_app_global',
      };
      const client: BridgeServiceClient = {
        name,
        expose: './App',
        snapshot: vmokSnapshot,
      };
      let producer!: ModuleFederation;
      const factory = () => ({ render() {}, destroy() {} });
      const loadedUrls: string[] = [];
      jest.mocked(sdk.loadScript).mockImplementation(async (url) => {
        loadedUrls.push(url);
        (globalThis as any).vmok_app_global = {
          init() {
            producer ||= createInstance({
              name,
              id: `${name}:vmok-build-42`,
              remotes: [],
            });
          },
          get: async (expose: string) => {
            expect(expose).toBe('./App');
            return () => ({ default: factory });
          },
        };
      });

      const loaded = await loadServiceClient(client, parent);
      expect(loaded.factory).toBe(factory);
      expect(legacyInstances.length).toBeGreaterThanOrEqual(3);
      expect(loadedUrls).toEqual([
        'https://cdn.arena.test/app/vmok-remote-entry.js',
      ]);
      // Nested producer was pinned via `initContainer` fallback since `afterInitRemote` is absent!
      expect(
        producer.options.plugins.some((p) =>
          p?.name.startsWith('bridge-service-client-snapshots-'),
        ),
      ).toBe(true);
      const clientRuntime = legacyInstances.find((ins) =>
        ins.name.startsWith('bridge_service_client_'),
      )!;
      expect(clientRuntime).toBeDefined();
      const pinnedName = Object.keys(clientRuntime.hooks.registerPlugins).find(
        (k) => k.startsWith('bridge-service-client-snapshots-'),
      )!;
      expect(pinnedName).toBeDefined();
      const registeredPlugin = clientRuntime.hooks.registerPlugins[
        pinnedName
      ] as Record<string, unknown>;
      // Unsupported hooks must NOT be registered on legacy MF 2.x instances:
      expect(registeredPlugin.afterInitRemote).toBeUndefined();
      expect(registeredPlugin.loadRemoteSnapshot).toBeUndefined();
      expect(typeof registeredPlugin.initContainer).toBe('function');

      // Must release cleanly without triggering legacy `removePlugin` TypeError!
      expect(() => loaded.release()).not.toThrow();
      expect(
        producer.options.plugins.filter((p) =>
          p?.name.startsWith('bridge-service-client-snapshots-'),
        ),
      ).toEqual([]);
      expect(Object.keys(globalThis.__GLOBAL_LOADING_REMOTE_ENTRY__)).toEqual(
        [],
      );
      expect(
        globalThis.__FEDERATION__.__INSTANCES__.filter((ins) =>
          ins.name.startsWith('bridge_service_client_'),
        ),
      ).toEqual([]);
    } finally {
      delete (globalThis as any).vmok_app_global;
      restoreCtor();
    }
  });

  it('preserves the original loadRemote error without release() throwing or masking it on legacy MF 2.x constructor', async () => {
    const { legacyInstances, restore: restoreCtor } =
      installLegacyMF2Constructor();
    try {
      const parent = createInstance({
        name: 'legacy-arena-host-fail',
        shared: {},
      });
      const client: BridgeServiceClient = {
        name,
        expose: './App',
        snapshot: {
          ...snapshot('vmok-fail-1'),
          version: '2.0.0',
          publicPath: 'https://cdn.arena.test/fail/',
          remoteEntry: 'vmok-remote-entry.js',
        },
      };
      jest.mocked(sdk.loadScript).mockImplementation(async () => {
        (globalThis as any)[name] = {
          init() {},
          get: async () => {
            throw new Error('real expose chunk load failure');
          },
        };
      });

      await expect(loadServiceClient(client, parent)).rejects.toThrow(
        'real expose chunk load failure',
      );
      expect(legacyInstances.length).toBeGreaterThanOrEqual(2);
      expect(
        globalThis.__FEDERATION__.__INSTANCES__.filter((ins) =>
          ins.name.startsWith('bridge_service_client_'),
        ),
      ).toEqual([]);
    } finally {
      restoreCtor();
    }
  });
});

describe('bridgeServicePlugin CSR fallback (createServiceLazyModule) stylesheet injection and error reporting', () => {
  afterEach(() => {
    document.head.innerHTML = '';
  });

  it('injects remote sync CSS stylesheets on CSR fallback via beforeLoadRemote (MF 3.x) even when preload links exist, without duplicating active stylesheets', async () => {
    const { default: bridgeServicePlugin } =
      await import('../src/service/runtime-plugin');
    const render = jest.fn();
    const destroy = jest.fn();
    jest.mocked(sdk.loadScript).mockImplementation(async () => {
      (globalThis as any)[name] = {
        init() {},
        get: async () => () => ({
          default: () => ({ render, destroy }),
        }),
      };
    });
    // Simulate a prior parallel preload link emitted before Service SSR failed.
    const preloadLink = document.createElement('link');
    preloadLink.rel = 'preload';
    preloadLink.as = 'style';
    preloadLink.href = 'https://service.test/css-v1/static/css/App.css';
    document.head.appendChild(preloadLink);

    const remoteSnapshot = {
      ...snapshot('css-v1'),
      serviceBaseUrl: 'https://service.test/',
      modules: [
        {
          moduleName: 'App',
          modulePath: './App',
          render: 'bridge',
          servicePath: 'render',
          assets: {
            js: { sync: [], async: [] },
            css: {
              sync: ['static/css/App.css', 'static/css/shared.css'],
              async: [],
            },
          },
        },
      ],
    } as any;
    const host = createInstance({
      name: 'host-csr-css-mf3',
      remotes: [{ name, entry: remoteSnapshot.version }],
      shareStrategy: 'loaded-first',
      plugins: [
        bridgeServicePlugin({ ingressPath: '/_modern/mf/service' }),
        {
          name: 'fixture-snap-css',
          loadSnapshot: (args) => ({ ...args, remoteSnapshot }),
        },
      ],
    });
    const mod = await host.loadRemote<{
      default: () => Promise<{ render: jest.Mock; destroy: jest.Mock }>;
    }>(`${name}/App`);
    const provider = await mod!.default();
    expect(typeof provider.render).toBe('function');
    expect(typeof provider.destroy).toBe('function');

    const stylesheets = Array.from(
      document.head.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'),
    ).map((el) => el.href);
    expect(stylesheets).toEqual([
      'https://service.test/css-v1/static/css/App.css',
      'https://service.test/css-v1/static/css/shared.css',
    ]);

    // Invoking CSR fallback a second time must not duplicate stylesheet links.
    const provider2 = await mod!.default();
    expect(
      document.head.querySelectorAll('link[rel="stylesheet"]'),
    ).toHaveLength(2);
    await provider.destroy({
      moduleName: `${name}/App`,
      dom: document.createElement('div'),
    });
    await provider2.destroy({
      moduleName: `${name}/App`,
      dom: document.createElement('div'),
    });
    expect(destroy).toHaveBeenCalledTimes(2);
  });

  it('throws a clear error when CSR fallback snapshot is missing remoteEntry', async () => {
    const { default: bridgeServicePlugin } =
      await import('../src/service/runtime-plugin');
    const host = createInstance({
      name: 'host-csr-missing-entry',
      remotes: [],
      shareStrategy: 'loaded-first',
    });
    const plugin = bridgeServicePlugin({ ingressPath: '/_modern/mf/service' });
    const incompleteSnapshot = {
      version: 'https://service.test/no-entry/mf-manifest.json',
      buildVersion: 'no-entry-v1',
      publicPath: 'https://service.test/no-entry/',
      serviceBaseUrl: 'https://service.test/',
      modules: [
        {
          moduleName: 'App',
          modulePath: './App',
          render: 'bridge',
          servicePath: 'render',
        },
      ],
      remotesInfo: {},
      shared: [],
    } as any;
    const loaded = plugin.beforeLoadRemote!({
      remote: { name } as any,
      expose: './App',
      remoteSnapshot: incompleteSnapshot,
      origin: host,
    } as any) as { factory: () => { default: () => Promise<unknown> } };
    const mod = loaded.factory();
    await expect(mod.default()).rejects.toThrow(
      `Service App '${name}' cannot load CSR client without a resolved remoteEntry in its snapshot.`,
    );
  });

  it('injects remote sync CSS stylesheets on CSR fallback in legacy MF 2.x loadEntry path (no beforeLoadRemote)', async () => {
    const { default: bridgeServicePlugin } =
      await import('../src/service/runtime-plugin');
    const render = jest.fn();
    const destroy = jest.fn();
    jest.mocked(sdk.loadScript).mockImplementation(async () => {
      (globalThis as any)[name] = {
        init() {},
        get: async () => () => ({
          default: () => ({ render, destroy }),
        }),
      };
    });
    const remoteSnapshot = {
      ...snapshot('legacy-css-v1'),
      serviceBaseUrl: 'https://service.test/',
      modules: [
        {
          moduleName: 'App',
          modulePath: './App',
          render: 'bridge',
          servicePath: 'render',
          assets: {
            js: { sync: [], async: [] },
            css: { sync: ['static/css/LegacyApp.css'], async: [] },
          },
        },
      ],
    } as any;
    const host = createInstance({
      name: 'host-csr-css-mf2',
      remotes: [{ name, entry: remoteSnapshot.version }],
      shareStrategy: 'loaded-first',
    });
    // Simulate legacy MF 2.x host lacking `beforeLoadRemote` hook.
    delete (host.remoteHandler.hooks.lifecycle as any).beforeLoadRemote;
    const plugin = bridgeServicePlugin({ ingressPath: '/_modern/mf/service' });
    const legacyHooks = (plugin as any).apply(host);
    expect(typeof legacyHooks?.loadEntry).toBe('function');
    legacyHooks.afterResolve({
      remote: { name },
      expose: './App',
      remoteSnapshot,
    });
    const virtualContainer = await legacyHooks.loadEntry({
      remoteInfo: {
        name,
        entry: 'https://service.test/legacy-css-v1/entry.js',
      },
    });
    const factory = await virtualContainer.get('./App');
    const mod = factory();
    const provider = await mod.default();
    expect(typeof provider.render).toBe('function');
    const stylesheets = Array.from(
      document.head.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'),
    ).map((el) => el.href);
    expect(stylesheets).toEqual([
      'https://service.test/legacy-css-v1/static/css/LegacyApp.css',
    ]);
    await provider.destroy({
      moduleName: `${name}/App`,
      dom: document.createElement('div'),
    });
    expect(destroy).toHaveBeenCalledTimes(1);
  });
});
