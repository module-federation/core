/**
 * @jest-environment node
 */
import { describe, expect, it } from '@jest/globals';
import {
  computeDeploymentSnapshot,
  createDeploymentClient,
  createDiscoveryHandler,
  createHttpDeploymentClient,
  createMemoryDeploymentStore,
  DeploymentSnapshotExpiredError,
  findModuleInfoKey,
  isSnapshotExpiredError,
  matchDeploymentRoute,
  projectDeploymentSnapshot,
  projectGlobalModuleInfo,
  projectModuleInfoEntry,
  resolveManifest,
  SNAPSHOT_EXPIRED_CODE,
  toRouteSkeleton,
  type DeploymentConfig,
  type DeploymentDiscoveryContext,
  type DeploymentStore,
} from '../src/deployment';
import { generateSnapshotFromManifest } from '../src/generateSnapshotFromManifest';
import type { Manifest } from '../src/types';

function makeManifest(options: {
  name: string;
  buildVersion: string;
  publicPath?: string;
  exposes?: Array<{ name: string; path: string }>;
  remotes?: Array<{ name: string; entry: string }>;
}): Manifest {
  return {
    id: options.name,
    name: options.name,
    metaData: {
      name: options.name,
      type: 'app',
      buildInfo: {
        buildVersion: options.buildVersion,
        buildName: options.name,
      },
      remoteEntry: { name: 'remoteEntry.js', path: '', type: 'global' },
      types: { path: '', name: '', zip: '', api: '' },
      globalName: options.name,
      pluginVersion: '2.0.0',
      publicPath: options.publicPath ?? 'auto',
    },
    shared: [],
    remotes: (options.remotes || []).map((remote) => ({
      federationContainerName: remote.name,
      moduleName: remote.name,
      alias: remote.name,
      entry: remote.entry,
    })),
    exposes: (options.exposes || [{ name: 'App', path: './App' }]).map(
      (expose) => ({
        id: `${options.name}:${expose.name}`,
        name: expose.name,
        path: expose.path,
        assets: {
          js: { sync: [], async: [] },
          css: { sync: [], async: [] },
        },
      }),
    ),
  };
}

describe('@module-federation/sdk deployment helpers', () => {
  const URLS = {
    uiV1: 'https://cdn.example.com/ui/v1/mf-manifest.json',
    uiV2: 'https://cdn.example.com/ui/v2/mf-manifest.json',
    shopV1: 'https://cdn.example.com/shop/v1/mf-manifest.json',
    recV1: 'https://cdn.example.com/rec/v1/mf-manifest.json',
    recV2: 'https://cdn.example.com/rec/v2/mf-manifest.json',
  };

  const manifests: Record<string, Manifest> = {
    [URLS.uiV1]: makeManifest({
      name: 'ui_lib',
      buildVersion: '1.0.0',
      exposes: [{ name: 'Button', path: './Button' }],
    }),
    [URLS.uiV2]: makeManifest({
      name: 'ui_lib',
      buildVersion: '2.0.0',
      exposes: [{ name: 'Button', path: './Button' }],
    }),
    [URLS.shopV1]: makeManifest({
      name: 'shop',
      buildVersion: '1.0.0',
      exposes: [{ name: 'App', path: './App' }],
      remotes: [{ name: 'ui_lib', entry: URLS.uiV1 }],
    }),
    [URLS.recV1]: makeManifest({
      name: 'recommendation',
      buildVersion: '1.0.0',
      exposes: [{ name: 'App', path: './App' }],
    }),
    [URLS.recV2]: makeManifest({
      name: 'recommendation',
      buildVersion: '2.0.0',
      exposes: [{ name: 'App', path: './App' }],
    }),
  };

  const loadManifest = async (url: string) => {
    const found = manifests[url];
    if (!found) throw new Error(`404 manifest: ${url}`);
    return found;
  };

  async function publishDeployment(
    store: DeploymentStore,
    source: string,
    config: DeploymentConfig,
  ) {
    const snapshot = await computeDeploymentSnapshot(config, {
      loadManifest,
      readDeployment: (input) => store.read(input),
    });
    const deploymentId = await store.save(source, snapshot);
    await store.activate(source, deploymentId);
    return { snapshot, deploymentId };
  }

  function makeCtx(
    overrides: Partial<DeploymentDiscoveryContext> = {},
  ): DeploymentDiscoveryContext {
    return {
      consumer: null,
      pathname: '/',
      search: '',
      basename: '/',
      mountId: 'root',
      ...overrides,
    };
  }

  function createRecordedHandlerFetch(
    handler: (request: Request) => Promise<Response>,
  ) {
    const calls: Array<{
      method: string;
      url: string;
      priority?: string;
      cacheControl: string | null;
    }> = [];
    const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const response = await handler(new Request(url, init));
      calls.push({
        method: init?.method ?? 'GET',
        url,
        priority: (init as RequestInit & { priority?: string })?.priority,
        cacheControl: response.headers.get('cache-control'),
      });
      return response;
    };
    return { calls, fetch: fetchImpl as typeof fetch };
  }

  it('resolveManifest infers auto publicPath and computeDeploymentSnapshot preserves static deps + overrides', async () => {
    const resolved = await resolveManifest(URLS.shopV1, { loadManifest });
    expect(resolved.moduleName).toBe('shop');
    expect(
      'publicPath' in resolved.snapshot && resolved.snapshot.publicPath,
    ).toBe('https://cdn.example.com/shop/v1/');

    const snapshot = await computeDeploymentSnapshot(
      {
        consumer: 'portal',
        sid: 'portal-sid-1',
        applications: [
          {
            manifestUrl: URLS.shopV1,
            route: 'shop/*',
            expose: './App',
            children: { source: 'shop-deployment' },
          },
        ],
        overrides: { ui_lib: URLS.uiV2 },
      },
      { loadManifest },
    );

    expect(snapshot.routes).toEqual([
      {
        route: 'shop/*',
        moduleName: 'shop',
        expose: './App',
        versionOrUrl: URLS.shopV1,
        discoverChildren: true,
      },
    ]);
    const shopInfo = snapshot.moduleInfo[`shop:${URLS.shopV1}`];
    expect(
      shopInfo && 'remotesInfo' in shopInfo && shopInfo.remotesInfo,
    ).toEqual({
      ui_lib: { matchedVersion: URLS.uiV2 },
    });
    expect(snapshot.moduleInfo[`ui_lib:${URLS.uiV2}`]).toBeDefined();

    await expect(
      computeDeploymentSnapshot(
        {
          consumer: 'portal',
          applications: [
            { manifestUrl: URLS.shopV1, route: 'shop/*', expose: './Missing' },
          ],
        },
        { loadManifest },
      ),
    ).rejects.toThrow(/Expose "\.\/Missing" does not exist/);
  });

  it('supports multi-layer discovery, fixed child pinning without drift, slim dehydrate/hydrate, and sid expiration', async () => {
    const store = createMemoryDeploymentStore();
    const { deploymentId: shopDepId1 } = await publishDeployment(
      store,
      'shop-deployment',
      {
        consumer: 'shop',
        consumerManifestUrl: URLS.shopV1,
        sid: 'shop-sid-1',
        applications: [
          {
            manifestUrl: URLS.recV1,
            route: 'recommend/*',
            expose: './App',
            children: false,
          },
        ],
      },
    );
    await publishDeployment(store, 'portal', {
      consumer: 'portal',
      sid: 'portal-sid-1',
      applications: [
        {
          manifestUrl: URLS.shopV1,
          route: 'shop/*',
          expose: './App',
          children: { source: 'shop-deployment' },
        },
      ],
    });

    const client = createDeploymentClient({
      rootSource: 'portal',
      readDeployment: (input) => store.read(input),
    });

    // Legacy eager call without `phase` narrows routes to DeploymentRemoteRoute[] at compile time.
    const rootRes = await client.getApplications({
      consumer: null,
      pathname: '/shop/recommend/detail',
      search: '',
      basename: '/',
      mountId: 'root',
      transactionId: 'tx-1',
    });
    expect(rootRes.routes[0].moduleName).toBe('shop');

    const shopConsumer = {
      moduleName: 'shop',
      expose: './App',
      versionOrUrl: URLS.shopV1,
    };
    const shopRes = await client.getApplications({
      consumer: shopConsumer,
      pathname: '/shop/recommend/detail',
      search: '',
      basename: '/shop',
      mountId: 'm_shop',
      parentMountId: 'root',
      transactionId: 'tx-1',
    });
    expect(shopRes.routes[0].versionOrUrl).toBe(URLS.recV1);
    client.lifecycle.onCommit('tx-1');

    // Dehydrate & hydrate into fresh browser clients (default non-strict vs strictSid)
    const dehydrated = client.lifecycle.dehydrate();
    const browserClient = createDeploymentClient({
      rootSource: 'portal',
      readDeployment: (input) => store.read(input),
    });
    browserClient.lifecycle.hydrate(dehydrated);

    const strictBrowserClient = createDeploymentClient({
      rootSource: 'portal',
      readDeployment: (input) => store.read(input),
      strictSid: true,
    });
    strictBrowserClient.lifecycle.hydrate(dehydrated);

    // Publish shop v2 -> default strictSid: false accepts latest snapshot and advances ledger on commit
    await publishDeployment(store, 'shop-deployment', {
      consumer: 'shop',
      consumerManifestUrl: URLS.shopV1,
      sid: 'shop-sid-2',
      applications: [
        {
          manifestUrl: URLS.recV2,
          route: 'recommend/*',
          expose: './App',
          children: false,
        },
      ],
    });

    const driftedShopRes = await browserClient.getApplications({
      consumer: shopConsumer,
      pathname: '/shop/recommend/new',
      search: '',
      basename: '/shop',
      mountId: 'm_shop',
      parentMountId: 'root',
      transactionId: 'tx-2',
    });
    expect(driftedShopRes.sid).toBe('shop-sid-2');
    expect(driftedShopRes.routes[0].versionOrUrl).toBe(URLS.recV2);
    browserClient.lifecycle.onCommit('tx-2');
    expect(
      (
        browserClient.lifecycle.dehydrate() as {
          acceptedSids: Record<string, string>;
        }
      ).acceptedSids['shop-deployment'],
    ).toBe('shop-sid-2');

    // Explicit strictSid: true preserves DeploymentSnapshotExpiredError on drift
    await expect(
      strictBrowserClient.getApplications(
        makeCtx({
          consumer: shopConsumer,
          pathname: '/shop/recommend/new',
          basename: '/shop',
          mountId: 'm_shop',
          parentMountId: 'root',
          transactionId: 'tx-2-strict',
        }),
      ),
    ).rejects.toMatchObject({
      code: SNAPSHOT_EXPIRED_CODE,
      source: 'shop-deployment',
      expectedSid: 'shop-sid-1',
      receivedSid: 'shop-sid-2',
    });

    // Fixed child deployment pinned to shopDepId1 NEVER drifts to v2,
    // and dehydrate() omits raw fixedChildren snapshot payloads while keeping deploymentId pointers.
    await publishDeployment(store, 'portal-pinned', {
      consumer: 'portal',
      sid: 'portal-sid-pinned',
      applications: [
        {
          manifestUrl: URLS.shopV1,
          route: 'shop/*',
          expose: './App',
          children: { source: 'shop-deployment', deploymentId: shopDepId1 },
        },
      ],
    });

    const pinnedClient = createDeploymentClient({
      rootSource: 'portal-pinned',
      readDeployment: (input) => store.read(input),
    });
    await pinnedClient.getApplications(
      makeCtx({ pathname: '/shop/recommend', transactionId: 'tx-pin' }),
    );
    const pinnedShopRes = await pinnedClient.getApplications({
      consumer: shopConsumer,
      pathname: '/shop/recommend',
      search: '',
      basename: '/shop',
      mountId: 'm_shop',
      parentMountId: 'root',
      transactionId: 'tx-pin',
    });
    expect(pinnedShopRes.routes[0].versionOrUrl).toBe(URLS.recV1);
    pinnedClient.lifecycle.onCommit('tx-pin');

    const pinnedDehydrated = pinnedClient.lifecycle.dehydrate() as {
      mounts: Record<string, Record<string, unknown>>;
    };
    expect(pinnedDehydrated.mounts.root.fixedChildren).toBeUndefined();
    expect(pinnedDehydrated.mounts.root.bundledChildren).toBeUndefined();

    // Rehydrating without embedded fixedChildren still resolves pinned depId1 via sources pointer!
    const rehydratedPinned = createDeploymentClient({
      rootSource: 'portal-pinned',
      readDeployment: (input) => store.read(input),
    });
    rehydratedPinned.lifecycle.hydrate(pinnedDehydrated);
    const afterHydratePinned = await rehydratedPinned.getApplications({
      consumer: shopConsumer,
      pathname: '/shop/recommend',
      search: '',
      basename: '/shop',
      mountId: 'm_shop',
      parentMountId: 'root',
    });
    expect(afterHydratePinned.routes[0].versionOrUrl).toBe(URLS.recV1);
    expect(await store.list('shop-deployment')).toHaveLength(2);
  });

  it('serves pre-bundled dynamic children in full-delivery mode with zero extra reads while keeping sid checks', async () => {
    const shopSnap = await computeDeploymentSnapshot(
      {
        consumer: 'shop',
        consumerManifestUrl: URLS.shopV1,
        sid: 'shop-s1',
        applications: [
          {
            manifestUrl: URLS.recV1,
            route: 'recommend/*',
            expose: './App',
            children: false,
          },
        ],
      },
      { loadManifest },
    );
    const portalSnap = await computeDeploymentSnapshot(
      {
        consumer: 'portal',
        sid: 'portal-s1',
        applications: [
          {
            manifestUrl: URLS.shopV1,
            route: 'shop/*',
            expose: './App',
            children: { source: 'shop-deployment' },
          },
        ],
      },
      { loadManifest },
    );

    const childKey = Object.keys(portalSnap.sources)[0];
    const fullSnap = {
      ...portalSnap,
      bundledChildren: { [childKey]: shopSnap },
    };

    const readCalls: string[] = [];
    const client = createDeploymentClient({
      rootSource: 'portal',
      readDeployment: async ({ source }) => {
        readCalls.push(source);
        return source === 'portal' ? fullSnap : shopSnap;
      },
    });

    const rootRes = await client.getApplications({
      consumer: null,
      pathname: '/shop/recommend',
      search: '',
      basename: '/',
      mountId: 'root',
      transactionId: 'tx-full',
    });
    expect(rootRes.routes[0].moduleName).toBe('shop');

    const childRes = await client.getApplications({
      consumer: {
        moduleName: 'shop',
        expose: './App',
        versionOrUrl: URLS.shopV1,
      },
      pathname: '/shop/recommend',
      search: '',
      basename: '/shop',
      mountId: 'm-shop',
      parentMountId: 'root',
      transactionId: 'tx-full',
    });
    expect(childRes.routes[0].moduleName).toBe('recommendation');
    client.lifecycle.onCommit('tx-full');
    expect(readCalls).toEqual(['portal']);
  });

  it('supports custom generateSnapshot and canonical ResolvedProducer.version for registry-backed deployments', async () => {
    const regionalShopManifest = makeManifest({
      name: 'shop',
      buildVersion: '1.2.3',
      publicPath: '__CDN_PREFIX__/shop/1.2.3/',
      exposes: [{ name: 'App', path: './App' }],
      remotes: [{ name: 'ui_lib', entry: 'tag:stable' }],
    });
    const regionalUiManifest = makeManifest({
      name: 'ui_lib',
      buildVersion: '2.4.0',
      publicPath: '__CDN_PREFIX__/ui/2.4.0/',
      exposes: [{ name: 'Button', path: './Button' }],
    });

    const generateRegionalSnapshot = (
      manifest: Manifest,
      options?: {
        version?: string;
        remotes?: Record<string, string>;
        overrides?: Record<string, string>;
      },
    ) => {
      const base = generateSnapshotFromManifest(manifest, options);
      return 'publicPath' in base && typeof base.publicPath === 'string'
        ? {
            ...base,
            publicPath: base.publicPath.replace(
              '__CDN_PREFIX__',
              'https://cn-cdn.example.com',
            ),
          }
        : base;
    };

    const snapshot = await computeDeploymentSnapshot(
      {
        consumer: 'app:portal',
        sid: 'portal-v1',
        applications: [
          {
            manifestUrl: 'app:shop@tag:stable',
            route: 'shop/*',
            expose: './App',
            children: { source: 'shop-children' },
          },
        ],
      },
      {
        generateSnapshot: generateRegionalSnapshot,
        resolveRemote: async ({ moduleName, reference }) =>
          `${moduleName}@${reference}`,
        resolveManifest: async (specifier) => {
          if (specifier === 'app:shop@tag:stable') {
            return {
              manifestUrl: specifier,
              moduleName: 'app:shop',
              version: '1.2.3',
              manifest: regionalShopManifest,
              snapshot: generateRegionalSnapshot(regionalShopManifest, {
                version: '1.2.3',
              }),
            };
          }
          if (specifier === 'ui_lib@tag:stable') {
            return {
              manifestUrl: specifier,
              moduleName: 'ui_lib',
              version: '2.4.0',
              manifest: regionalUiManifest,
              snapshot: generateRegionalSnapshot(regionalUiManifest, {
                version: '2.4.0',
              }),
            };
          }
          throw new Error(`Unexpected specifier: ${specifier}`);
        },
      },
    );

    expect(snapshot.routes[0]).toMatchObject({
      moduleName: 'app:shop',
      versionOrUrl: '1.2.3',
      discoverChildren: true,
    });
    expect(snapshot.moduleInfo['app:shop:1.2.3']).toMatchObject({
      publicPath: 'https://cn-cdn.example.com/shop/1.2.3/',
      remotesInfo: { ui_lib: { matchedVersion: '2.4.0' } },
    });
    expect(snapshot.moduleInfo['ui_lib:2.4.0']).toMatchObject({
      publicPath: 'https://cn-cdn.example.com/ui/2.4.0/',
    });
    expect(snapshot.sources['app:shop::./App::1.2.3']).toMatchObject({
      source: 'shop-children',
      moduleName: 'app:shop',
      expose: './App',
    });
  });

  it('projectModuleInfoEntry & projectGlobalModuleInfo slim snapshots, normalize publicPath, and preserve transitive deps & protocol fields', () => {
    const richProvider = {
      version: '1.0.0',
      buildVersion: 'build-42',
      globalName: 'svc_shop',
      serviceBaseUrl: 'https://svc.example.com',
      remoteEntry: 'remoteEntry.js',
      remoteEntryType: 'global',
      ssrRemoteEntry: 'ssr/remoteEntry.js',
      ssrRemoteEntryType: 'commonjs-module',
      getPublicPath: 'function() { return "https://cdn.example.com/shop/"; }',
      remoteTypes: '@mf-types/index.d.ts',
      remoteTypesZip: '@mf-types.zip',
      remoteTypesAPI: 'https://types.example.com',
      consumerList: ['portal'],
      remotesInfo: { ui_lib: { matchedVersion: '2.0.0' } },
      shared: [
        {
          sharedName: 'react',
          version: '19.0.0',
          assets: {
            js: { sync: ['react.sync.js'], async: ['react.async.js'] },
            css: { sync: [], async: ['react.async.css'] },
          },
        },
      ],
      modules: [
        {
          moduleName: 'App',
          modulePath: './App',
          render: 'bridge' as const,
          servicePath: '/__mf_service/App',
          assets: {
            js: {
              sync: ['static/js/app.sync.js'],
              async: ['static/js/heavy.async.js'],
            },
            css: {
              sync: ['static/css/app.sync.css'],
              async: ['static/css/lazy.async.css'],
            },
          },
        },
        {
          moduleName: 'OtherPage',
          modulePath: './OtherPage',
          assets: {
            js: { sync: ['other.sync.js'], async: [] },
            css: { sync: [], async: [] },
          },
        },
      ],
    };

    const slimDefault = projectModuleInfoEntry(richProvider as any) as any;
    expect(slimDefault).toMatchObject({
      publicPath: 'https://cdn.example.com/shop/',
      buildVersion: 'build-42',
      serviceBaseUrl: 'https://svc.example.com',
      ssrRemoteEntry: 'ssr/remoteEntry.js',
      ssrRemoteEntryType: 'commonjs-module',
      remotesInfo: { ui_lib: { matchedVersion: '2.0.0' } },
    });
    expect(slimDefault.getPublicPath).toBeUndefined();
    expect(slimDefault.remoteEntryType).toBeUndefined();
    expect(slimDefault.remoteTypes).toBeUndefined();
    expect(slimDefault.remoteTypesZip).toBeUndefined();
    expect(slimDefault.remoteTypesAPI).toBeUndefined();
    expect(slimDefault.consumerList).toBeUndefined();
    expect(slimDefault.shared).toBeUndefined();
    expect(slimDefault.modules[0]).toEqual({
      moduleName: 'App',
      modulePath: './App',
      render: 'bridge',
      servicePath: '/__mf_service/App',
      assets: {
        js: { sync: ['static/js/app.sync.js'] },
        css: { sync: ['static/css/app.sync.css'] },
      },
    });

    const noAssets = projectModuleInfoEntry(richProvider as any, {
      assetsMode: 'none',
      includeShared: true,
    }) as any;
    expect(noAssets.modules[0].assets).toBeUndefined();
    expect(noAssets.modules[0].servicePath).toBe('/__mf_service/App');
    expect(noAssets.shared[0].assets).toBeUndefined();

    const allAssets = projectModuleInfoEntry(richProvider as any, {
      assetsMode: 'all',
    }) as any;
    expect(allAssets.modules[0].assets.js.async).toEqual([
      'static/js/heavy.async.js',
    ]);

    // publicPath normalization for 'auto' / omitted / unresolvable relative
    expect(
      (
        projectModuleInfoEntry({
          version: '1.0.0',
          globalName: 'app_auto',
          remoteEntry: 'https://cdn.example.com/app-auto/remoteEntry.js',
          publicPath: 'auto',
          modules: [],
        } as any) as any
      ).publicPath,
    ).toBe('https://cdn.example.com/app-auto/');
    expect(
      (
        projectModuleInfoEntry({
          version: '1.0.0',
          globalName: 'app_omitted',
          remoteEntry: 'https://cdn.example.com/app-omitted/remoteEntry.js',
          modules: [],
        } as any) as any
      ).publicPath,
    ).toBe('https://cdn.example.com/app-omitted/');
    expect(
      (
        projectModuleInfoEntry({
          version: '1.0.0',
          globalName: 'app_rel',
          remoteEntry: 'remoteEntry.js',
          publicPath: 'auto',
          modules: [],
        } as any) as any
      ).publicPath,
    ).toBeUndefined();

    // Transitive closure scoping: exposes allowlist applies ONLY to direct targets, never to transitive ui_lib.
    const scoped = projectGlobalModuleInfo(
      {
        portal: {
          version: '',
          remotesInfo: {
            svc_shop: { matchedVersion: '1.0.0' },
            unused_app: { matchedVersion: '9.9.9' },
          },
        } as any,
        'svc_shop:1.0.0': richProvider as any,
        'ui_lib:2.0.0': {
          version: '2.0.0',
          globalName: 'ui_lib',
          remoteEntry: 'remoteEntry.js',
          remoteEntryType: 'module',
          publicPath: 'https://cdn.example.com/ui/',
          remotesInfo: {},
          shared: [],
          modules: [
            {
              moduleName: 'Widget',
              modulePath: './Widget',
              assets: {
                js: { sync: ['widget.sync.js'], async: ['widget.async.js'] },
                css: { sync: ['widget.sync.css'], async: [] },
              },
            },
          ],
        } as any,
        'unused_app:9.9.9': {
          version: '9.9.9',
          globalName: 'unused_app',
          remoteEntry: 'remoteEntry.js',
          publicPath: 'https://cdn.example.com/unused/',
          modules: [],
        } as any,
      },
      {
        keys: ['portal', 'svc_shop:1.0.0'],
        consumerKey: 'portal',
        exposes: ['./App'],
      },
    );

    expect(Object.keys(scoped).sort()).toEqual([
      'portal',
      'svc_shop:1.0.0',
      'ui_lib:2.0.0',
    ]);
    expect((scoped.portal as any).remotesInfo).toEqual({
      svc_shop: { matchedVersion: '1.0.0' },
    });
    expect(
      (scoped['svc_shop:1.0.0'] as any).modules.map((m: any) => m.moduleName),
    ).toEqual(['App']);
    expect((scoped['ui_lib:2.0.0'] as any).remoteEntryType).toBe('module');
    expect((scoped['ui_lib:2.0.0'] as any).remotesInfo).toBeUndefined();
    expect((scoped['ui_lib:2.0.0'] as any).modules).toEqual([
      {
        moduleName: 'Widget',
        modulePath: './Widget',
        assets: {
          js: { sync: ['widget.sync.js'] },
          css: { sync: ['widget.sync.css'] },
        },
      },
    ]);
  });

  it('aligns matchDeploymentRoute with React Router defaults (case-insensitive, optional segments), fixes findModuleInfoKey version guard, and preserves raw entries when projectModuleInfo=false', async () => {
    const routes = [
      { route: 'Shop/*', id: 'shop' },
      { route: 'café/*', id: 'cafe' },
      { route: 'teams/:id?', id: 'teams' },
      { route: 'teams/new', id: 'teams-new' },
      { route: '*', id: 'catchall' },
    ];
    expect(matchDeploymentRoute(routes, '/shop/1')?.id).toBe('shop');
    expect(matchDeploymentRoute(routes, '/SHOP/42', '/')?.id).toBe('shop');
    expect(matchDeploymentRoute(routes, '/Portal/shop/1', '/portal')?.id).toBe(
      'shop',
    );
    expect(matchDeploymentRoute(routes, '/caf%C3%A9/orders')?.id).toBe('cafe');
    expect(matchDeploymentRoute(routes, '/teams')?.id).toBe('teams');
    expect(matchDeploymentRoute(routes, '/teams/99')?.id).toBe('teams');
    expect(matchDeploymentRoute(routes, '/teams/new')?.id).toBe('teams-new');

    // findModuleInfoKey rejects mismatched bare-name versions
    const bareMap = {
      shop: { version: '1.0.0', remoteEntry: 'a.js', globalName: 'shop' },
    } as any;
    expect(findModuleInfoKey(bareMap, 'shop', '1.0.0')).toBe('shop');
    expect(findModuleInfoKey(bareMap, 'shop', '2.0.0')).toBeUndefined();

    // toRouteSkeleton accepts already-skeleton routes cleanly
    expect(toRouteSkeleton({ route: 'orders/*', title: 'Orders' })).toEqual({
      route: 'orders/*',
      title: 'Orders',
    });

    // isSnapshotExpiredError recognizes both class instances and serialized error codes
    const exp = new DeploymentSnapshotExpiredError('expired', {
      cause: new Error('root'),
    });
    expect(isSnapshotExpiredError(exp)).toBe(true);
    expect(isSnapshotExpiredError({ code: SNAPSHOT_EXPIRED_CODE })).toBe(true);
    expect(isSnapshotExpiredError(new Error('other'))).toBe(false);

    // projectModuleInfo: false slices keys WITHOUT stripping fields (remoteTypes / consumerList preserved!)
    const dep = await computeDeploymentSnapshot(
      {
        consumer: 'portal',
        sid: 'sid-raw',
        applications: [
          { manifestUrl: URLS.shopV1, route: 'shop/*', expose: './App' },
          { manifestUrl: URLS.recV1, route: 'rec/*', expose: './App' },
        ],
      },
      { loadManifest },
    );
    const shopKey = `shop:${URLS.shopV1}`;
    (dep.moduleInfo[shopKey] as any).remoteTypes = '@mf-types/index.d.ts';
    (dep.moduleInfo[shopKey] as any).remoteTypesZip = '@mf-types.zip';

    const unprojectedInitial = projectDeploymentSnapshot(dep, {
      phase: 'initial',
      pathname: '/shop/home',
      projectModuleInfo: false,
    });
    expect(Object.keys(unprojectedInitial.moduleInfo).sort()).toEqual([
      'portal',
      shopKey,
      `ui_lib:${URLS.uiV1}`,
    ]);
    expect((unprojectedInitial.moduleInfo[shopKey] as any).remoteTypes).toBe(
      '@mf-types/index.d.ts',
    );
    expect((unprojectedInitial.moduleInfo[shopKey] as any).remoteTypesZip).toBe(
      '@mf-types.zip',
    );
  });

  it('supports progressive phases, CDN Cache-Control, priority forwarding, 409 drift, and stateless nested child discovery across handler & HTTP client', async () => {
    const store = createMemoryDeploymentStore();
    await publishDeployment(store, 'shop-children', {
      consumer: 'shop',
      consumerManifestUrl: URLS.shopV1,
      sid: 'shop-child-sid-1',
      applications: [
        {
          manifestUrl: URLS.recV1,
          route: 'recommend/*',
          expose: './App',
          title: 'Recommend',
          children: false,
        },
      ],
    });
    const { snapshot: depV1 } = await publishDeployment(store, 'portal', {
      consumer: 'portal',
      sid: 'sid-v1',
      applications: [
        {
          manifestUrl: URLS.shopV1,
          route: 'shop/*',
          expose: './App',
          title: 'Shop',
          meta: { icon: 'cart' },
          children: { source: 'shop-children' },
        },
        {
          manifestUrl: URLS.recV1,
          route: 'rec/*',
          expose: './App',
          title: 'Recommend',
          meta: { icon: 'star' },
          children: false,
        },
      ],
    });

    // Direct projection: initial phase keeps only matched module + transitive ui_lib, unmatched sibling as skeleton.
    const initialProj = projectDeploymentSnapshot(depV1, {
      phase: 'initial',
      pathname: '/shop/home',
    });
    expect(initialProj.hasCompletion).toBe(true);
    expect(initialProj.sid).toBe('sid-v1');
    expect(initialProj.routes).toEqual([
      expect.objectContaining({
        route: 'shop/*',
        moduleName: 'shop',
        title: 'Shop',
        meta: { icon: 'cart' },
      }),
      { route: 'rec/*', title: 'Recommend', meta: { icon: 'star' } },
    ]);
    expect(Object.keys(initialProj.moduleInfo).sort()).toEqual([
      'portal',
      `shop:${URLS.shopV1}`,
      `ui_lib:${URLS.uiV1}`,
    ]);

    const handler = createDiscoveryHandler({
      rootSource: 'portal',
      readDeployment: (input) => store.read(input),
    });
    const recorded = createRecordedHandlerFetch(handler);
    const httpClient = createHttpDeploymentClient({
      endpoint: 'https://portal.test/api/discovery',
      fetch: recorded.fetch,
    });

    // 1. Stage 1 initial GET -> no-store, priority: high
    const initialRes = await httpClient.getApplications(
      makeCtx({
        pathname: '/shop/recommend/1',
        phase: 'initial',
        priority: 'high',
      }),
    );
    expect(initialRes.sid).toBe('sid-v1');
    expect(initialRes.hasCompletion).toBe(true);
    expect(recorded.calls[0]).toMatchObject({
      method: 'GET',
      priority: 'high',
      cacheControl: 'no-store',
    });

    // 2. Stateless nested child discovery over HTTP POST (works without cross-request server memory!)
    const childRes = await httpClient.getApplications(
      makeCtx({
        consumer: {
          moduleName: 'shop',
          expose: './App',
          versionOrUrl: URLS.shopV1,
        },
        pathname: '/shop/recommend/1',
        basename: '/shop',
        mountId: 'm_shop',
        parentMountId: 'root',
        phase: 'initial',
        priority: 'high',
      }),
    );
    expect(childRes.sid).toBe('shop-child-sid-1');
    expect((childRes.routes[0] as any).moduleName).toBe('recommendation');
    expect(recorded.calls[1]).toMatchObject({
      method: 'POST',
      cacheControl: 'no-store',
    });

    // 3. Stage 2 completion GET -> public immutable, priority: low
    const completionRes = await httpClient.getApplications({
      consumer: null,
      pathname: '/',
      search: '',
      basename: '/',
      mountId: 'root',
      phase: 'completion',
      priority: 'low',
      sid: initialRes.sid,
    });
    expect(completionRes.routes).toHaveLength(2);
    expect(completionRes.routes[1].moduleName).toBe('recommendation');
    expect(recorded.calls[2]).toMatchObject({
      priority: 'low',
      cacheControl: 'public, max-age=31536000, immutable',
    });

    // 4. Stage 3 single-route GET -> public immutable, priority: high
    const routeRes = await httpClient.getApplications(
      makeCtx({
        pathname: '/rec/top',
        phase: 'route',
        priority: 'high',
        sid: initialRes.sid,
      }),
    );
    expect(routeRes.routes).toHaveLength(1);
    expect((routeRes.routes[0] as any).moduleName).toBe('recommendation');
    expect(recorded.calls[3]).toMatchObject({
      priority: 'high',
      cacheControl: 'public, max-age=31536000, immutable',
    });

    // 5. Cache-Control safety checks: missing pinned deploymentId -> 409; POST & missing pathname -> no-store; getConsumerContext -> private immutable
    const missingPinned = await handler(
      new Request('https://portal.test/api/discovery?deploymentId=missing-dep'),
    );
    expect(missingPinned.status).toBe(409);
    expect(((await missingPinned.json()) as { code: string }).code).toBe(
      SNAPSHOT_EXPIRED_CODE,
    );

    const postRes = await handler(
      new Request('https://portal.test/api/discovery', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ phase: 'completion', sid: 'sid-v1' }),
      }),
    );
    expect(postRes.headers.get('cache-control')).toBe('no-store');

    const missingPathRes = await handler(
      new Request('https://portal.test/api/discovery?phase=route&sid=sid-v1'),
    );
    expect(missingPathRes.headers.get('cache-control')).toBe('no-store');

    const tenantHandler = createDiscoveryHandler({
      rootSource: 'portal',
      readDeployment: (input) => store.read(input),
      getConsumerContext: () => ({ source: 'portal' }),
    });
    const tenantRes = await tenantHandler(
      new Request(
        'https://portal.test/api/discovery?phase=completion&sid=sid-v1',
      ),
    );
    expect(tenantRes.headers.get('cache-control')).toBe(
      'private, max-age=31536000, immutable',
    );

    // 6. Publish v2 -> default sidDriftPolicy: 'latest' returns 200 + latest snapshot + no-store
    //    and advances httpClient's sid ledger so subsequent requests carry sid-v2 and hit immutable cache.
    const depId2 = await store.save('portal', { ...depV1, sid: 'sid-v2' });
    await store.activate('portal', depId2);

    const driftedRouteRes = await httpClient.getApplications(
      makeCtx({
        pathname: '/rec/top',
        phase: 'route',
        priority: 'high',
        sid: 'sid-v1',
      }),
    );
    expect(driftedRouteRes.sid).toBe('sid-v2');
    expect((driftedRouteRes.routes[0] as any).moduleName).toBe(
      'recommendation',
    );
    expect(recorded.calls[4]).toMatchObject({
      method: 'GET',
      cacheControl: 'no-store',
    });

    // Follow-up request without explicit ctx.sid automatically uses advanced sid-v2 and gets immutable cache
    const cachedV2Res = await httpClient.getApplications(
      makeCtx({
        pathname: '/rec/top',
        phase: 'route',
        priority: 'high',
      }),
    );
    expect(cachedV2Res.sid).toBe('sid-v2');
    expect(new URL(recorded.calls[5].url).searchParams.get('sid')).toBe(
      'sid-v2',
    );
    expect(recorded.calls[5]).toMatchObject({
      method: 'GET',
      cacheControl: 'public, max-age=31536000, immutable',
    });

    // Missing sid in GET completion returns 200 with no-store
    const noSidRes = await handler(
      new Request('https://portal.test/api/discovery?phase=completion'),
    );
    expect(noSidRes.status).toBe(200);
    expect(noSidRes.headers.get('cache-control')).toBe('no-store');

    // Nested consumer branch: default 'latest' returns 200 + no-store on child sid drift; 'reject' returns 409
    const childSnapV1 = await store.read({ source: 'shop-children' });
    const childDepId2 = await store.save('shop-children', {
      ...childSnapV1!,
      sid: 'shop-child-sid-2',
    });
    await store.activate('shop-children', childDepId2);

    const driftedChildRes = await httpClient.getApplications(
      makeCtx({
        consumer: {
          moduleName: 'shop',
          expose: './App',
          versionOrUrl: URLS.shopV1,
        },
        pathname: '/shop/recommend/1',
        basename: '/shop',
        mountId: 'm_shop',
        parentMountId: 'root',
        phase: 'route',
        priority: 'high',
        sid: 'shop-child-sid-1',
      }),
    );
    expect(driftedChildRes.sid).toBe('shop-child-sid-2');
    expect(recorded.calls[6]).toMatchObject({
      method: 'POST',
      cacheControl: 'no-store',
    });

    // Strict HTTP client against default 'latest' handler still throws on 200 sid mismatch
    const strictHttpClient = createHttpDeploymentClient({
      endpoint: 'https://portal.test/api/discovery',
      fetch: recorded.fetch,
      strictSid: true,
    });
    await expect(
      strictHttpClient.getApplications(
        makeCtx({
          pathname: '/rec/top',
          phase: 'route',
          sid: 'sid-v1',
        }),
      ),
    ).rejects.toMatchObject({
      code: SNAPSHOT_EXPIRED_CODE,
      expectedSid: 'sid-v1',
      receivedSid: 'sid-v2',
    });

    // Explicit sidDriftPolicy: 'reject' preserves HTTP 409 for both root and nested consumer requests
    const rejectHandler = createDiscoveryHandler({
      rootSource: 'portal',
      readDeployment: (input) => store.read(input),
      sidDriftPolicy: 'reject',
    });
    const rejectRootRes = await rejectHandler(
      new Request(
        'https://portal.test/api/discovery?phase=route&pathname=/rec/top&sid=sid-v1',
      ),
    );
    expect(rejectRootRes.status).toBe(409);
    expect(rejectRootRes.headers.get('cache-control')).toBe('no-store');
    expect(await rejectRootRes.json()).toMatchObject({
      code: SNAPSHOT_EXPIRED_CODE,
      expectedSid: 'sid-v1',
      receivedSid: 'sid-v2',
    });

    const rejectChildRes = await rejectHandler(
      new Request('https://portal.test/api/discovery', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          consumer: {
            moduleName: 'shop',
            expose: './App',
            versionOrUrl: URLS.shopV1,
          },
          pathname: '/shop/recommend/1',
          basename: '/shop',
          mountId: 'm_shop',
          parentMountId: 'root',
          phase: 'route',
          sid: 'shop-child-sid-1',
        }),
      }),
    );
    expect(rejectChildRes.status).toBe(409);
    expect(rejectChildRes.headers.get('cache-control')).toBe('no-store');
    expect(await rejectChildRes.json()).toMatchObject({
      code: SNAPSHOT_EXPIRED_CODE,
      expectedSid: 'shop-child-sid-1',
      receivedSid: 'shop-child-sid-2',
    });
  });

  it('preserves 3-layer mount ancestry across direct SSR dehydrate -> HTTP client hydrate when resolving a grandchild sibling skeleton', async () => {
    const catalogUrl = 'https://cdn.example.com/catalog/v1/mf-manifest.json';
    const itemUrl = 'https://cdn.example.com/item/v1/mf-manifest.json';
    const offerUrl = 'https://cdn.example.com/offer/v1/mf-manifest.json';
    const extraManifests: Record<string, Manifest> = {
      ...manifests,
      [catalogUrl]: makeManifest({ name: 'catalog', buildVersion: '1.0.0' }),
      [itemUrl]: makeManifest({ name: 'item', buildVersion: '1.0.0' }),
      [offerUrl]: makeManifest({ name: 'offer', buildVersion: '1.0.0' }),
    };
    const load3LayerManifest = async (url: string) => {
      const found = extraManifests[url];
      if (!found) throw new Error(`404 manifest: ${url}`);
      return found;
    };

    const store = createMemoryDeploymentStore();
    const publish3Layer = async (source: string, config: DeploymentConfig) => {
      const snap = await computeDeploymentSnapshot(config, {
        loadManifest: load3LayerManifest,
        readDeployment: (input) => store.read(input),
      });
      const id = await store.save(source, snap);
      await store.activate(source, id);
      return snap;
    };

    // Layer 3 (`catalog`): `item/*` + sibling `offer/*`
    await publish3Layer('catalog-children', {
      consumer: 'catalog',
      consumerManifestUrl: catalogUrl,
      sid: 'catalog-sid-1',
      applications: [
        {
          manifestUrl: itemUrl,
          route: 'item/*',
          expose: './App',
          children: false,
        },
        {
          manifestUrl: offerUrl,
          route: 'offer/*',
          expose: './App',
          title: 'Offer',
          children: false,
        },
      ],
    });
    // Layer 2 (`shop`): mounts `catalog/*` -> `catalog-children`
    await publish3Layer('shop-children', {
      consumer: 'shop',
      consumerManifestUrl: URLS.shopV1,
      sid: 'shop-sid-1',
      applications: [
        {
          manifestUrl: catalogUrl,
          route: 'catalog/*',
          expose: './App',
          children: { source: 'catalog-children' },
        },
      ],
    });
    // Layer 1 (`portal`): mounts `shop/*` -> `shop-children`
    await publish3Layer('portal', {
      consumer: 'portal',
      sid: 'portal-sid-1',
      applications: [
        {
          manifestUrl: URLS.shopV1,
          route: 'shop/*',
          expose: './App',
          children: { source: 'shop-children' },
        },
      ],
    });

    // 1. Server SSR: direct `createDeploymentClient` discovers `portal -> shop -> catalog` on `/shop/catalog/item`
    const ssrClient = createDeploymentClient({
      rootSource: 'portal',
      readDeployment: (input) => store.read(input),
    });
    const txId = 'tx-ssr-3layer';
    await ssrClient.getApplications(
      makeCtx({
        pathname: '/shop/catalog/item',
        phase: 'initial',
        transactionId: txId,
      }),
    );
    await ssrClient.getApplications(
      makeCtx({
        consumer: {
          moduleName: 'shop',
          expose: './App',
          versionOrUrl: URLS.shopV1,
        },
        pathname: '/shop/catalog/item',
        basename: '/shop',
        mountId: 'm_shop',
        parentMountId: 'root',
        phase: 'initial',
        transactionId: txId,
      }),
    );
    const ssrCatalog = await ssrClient.getApplications(
      makeCtx({
        consumer: {
          moduleName: 'catalog',
          expose: './App',
          versionOrUrl: catalogUrl,
        },
        pathname: '/shop/catalog/item',
        basename: '/shop/catalog',
        mountId: 'm_catalog',
        parentMountId: 'm_shop',
        phase: 'initial',
        transactionId: txId,
      }),
    );
    expect(ssrCatalog.routes).toEqual([
      expect.objectContaining({ route: 'item/*', moduleName: 'item' }),
      { route: 'offer/*', title: 'Offer' },
    ]);
    ssrClient.lifecycle.onCommit(txId);

    // 2. JSON round-trip dehydration -> hydrate directly into browser `createHttpDeploymentClient`
    //    WITHOUT re-discovering `root` or `shop` in the browser!
    const dehydratedJson = JSON.stringify(ssrClient.lifecycle.dehydrate());
    const handler = createDiscoveryHandler({
      rootSource: 'portal',
      readDeployment: (input) => store.read(input),
    });
    const postedBodies: Array<Record<string, unknown>> = [];
    const httpClient = createHttpDeploymentClient({
      endpoint: 'https://portal.test/api/discovery',
      fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
        if (typeof init?.body === 'string') {
          postedBodies.push(JSON.parse(init.body) as Record<string, unknown>);
        }
        const url = typeof input === 'string' ? input : input.toString();
        return handler(new Request(url, init));
      }) as typeof fetch,
    });
    httpClient.lifecycle.hydrate(JSON.parse(dehydratedJson));

    // 3. On-demand navigation to grandchild sibling skeleton `/shop/catalog/offer`
    const offerRes = await httpClient.getApplications(
      makeCtx({
        consumer: {
          moduleName: 'catalog',
          expose: './App',
          versionOrUrl: catalogUrl,
        },
        pathname: '/shop/catalog/offer',
        basename: '/shop/catalog',
        mountId: 'm_catalog',
        parentMountId: 'm_shop',
        phase: 'route',
        priority: 'high',
      }),
    );

    expect(postedBodies).toHaveLength(1);
    expect(postedBodies[0]).toMatchObject({
      sid: 'catalog-sid-1',
      consumerChain: [
        { moduleName: 'shop', expose: './App', versionOrUrl: URLS.shopV1 },
        { moduleName: 'catalog', expose: './App', versionOrUrl: catalogUrl },
      ],
    });
    expect(offerRes.routes).toEqual([
      expect.objectContaining({ route: 'offer/*', moduleName: 'offer' }),
    ]);
  });

  it('resolves relative endpoints with trusted baseUrl outside browsers, rejects bare relative URLs with global fetch, and forwards ctx.search on root GET', async () => {
    const seenUrls: string[] = [];
    const clientWithBase = createHttpDeploymentClient({
      endpoint: '/api/deployments/discover',
      baseUrl: 'https://discovery.internal:8443',
      source: 'portal',
      fetch: (async (input: RequestInfo | URL) => {
        seenUrls.push(String(input));
        return new Response(
          JSON.stringify({
            phase: 'initial',
            sid: 'sid-search-1',
            routes: [],
            hasCompletion: false,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }) as typeof fetch,
    });

    await clientWithBase.getApplications(
      makeCtx({
        pathname: '/shop/items',
        search: '?tab=sale&sort=asc',
        phase: 'initial',
      }),
    );

    expect(seenUrls).toHaveLength(1);
    const parsed = new URL(seenUrls[0]);
    expect(parsed.origin).toBe('https://discovery.internal:8443');
    expect(parsed.pathname).toBe('/api/deployments/discover');
    expect(parsed.searchParams.get('pathname')).toBe('/shop/items');
    expect(parsed.searchParams.get('search')).toBe('?tab=sale&sort=asc');

    const bareRelativeClient = createHttpDeploymentClient({
      endpoint: '/api/deployments/discover',
      source: 'portal',
    });
    await expect(
      bareRelativeClient.getApplications(makeCtx({ pathname: '/' })),
    ).rejects.toThrow(/absolute endpoint URL or a trusted "baseUrl"/);
  });

  it('prevents out-of-order concurrent HTTP responses from regressing the local sid ledger', async () => {
    let resolveSlowA!: (value: Response) => void;
    const slowAPromise = new Promise<Response>((resolve) => {
      resolveSlowA = resolve;
    });
    const seenSids: Array<string | null> = [];

    const httpClient = createHttpDeploymentClient({
      endpoint: 'https://portal.test/api/discovery',
      fetch: (async (input: RequestInfo | URL) => {
        const parsed = new URL(String(input));
        seenSids.push(parsed.searchParams.get('sid'));
        const pathname = parsed.searchParams.get('pathname');
        if (pathname === '/a') {
          return slowAPromise;
        }
        return new Response(
          JSON.stringify({
            phase: 'route',
            sid: 's2',
            routes: [],
            moduleInfo: {},
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }) as typeof fetch,
    });

    httpClient.lifecycle.hydrate({
      version: 1,
      acceptedSids: { root: 's1' },
    });

    const reqA = httpClient.getApplications(
      makeCtx({ pathname: '/a', phase: 'route' }),
    );
    const reqB = httpClient.getApplications(
      makeCtx({ pathname: '/b', phase: 'route' }),
    );

    // /b finishes first with s2; /a finishes later with stale s1
    await reqB;
    resolveSlowA(
      new Response(
        JSON.stringify({
          phase: 'route',
          sid: 's1',
          routes: [],
          moduleInfo: {},
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    await reqA;

    // Next request must carry s2, not regressed s1
    await httpClient.getApplications(
      makeCtx({ pathname: '/c', phase: 'route' }),
    );
    expect(seenSids).toEqual(['s1', 's1', 's2']);
  });
});
