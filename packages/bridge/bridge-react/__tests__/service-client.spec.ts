import {
  createInstance,
  helpers,
  type ModuleFederation,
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
