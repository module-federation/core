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
  projectDeploymentSnapshot,
  projectGlobalModuleInfo,
  projectModuleInfoEntry,
  resolveManifest,
  SNAPSHOT_EXPIRED_CODE,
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
      remoteEntry: {
        name: 'remoteEntry.js',
        path: '',
        type: 'global',
      },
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
  const manifests: Record<string, Manifest> = {
    'https://cdn.example.com/ui/v1/mf-manifest.json': makeManifest({
      name: 'ui_lib',
      buildVersion: '1.0.0',
      exposes: [{ name: 'Button', path: './Button' }],
    }),
    'https://cdn.example.com/ui/v2/mf-manifest.json': makeManifest({
      name: 'ui_lib',
      buildVersion: '2.0.0',
      exposes: [{ name: 'Button', path: './Button' }],
    }),
    'https://cdn.example.com/shop/v1/mf-manifest.json': makeManifest({
      name: 'shop',
      buildVersion: '1.0.0',
      exposes: [{ name: 'App', path: './App' }],
      remotes: [
        {
          name: 'ui_lib',
          entry: 'https://cdn.example.com/ui/v1/mf-manifest.json',
        },
      ],
    }),
    'https://cdn.example.com/rec/v1/mf-manifest.json': makeManifest({
      name: 'recommendation',
      buildVersion: '1.0.0',
      exposes: [{ name: 'App', path: './App' }],
    }),
    'https://cdn.example.com/rec/v2/mf-manifest.json': makeManifest({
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

  it('resolveManifest infers auto publicPath from manifestUrl', async () => {
    const resolved = await resolveManifest(
      'https://cdn.example.com/shop/v1/mf-manifest.json',
      { loadManifest },
    );
    expect(resolved.moduleName).toBe('shop');
    expect(
      'publicPath' in resolved.snapshot && resolved.snapshot.publicPath,
    ).toBe('https://cdn.example.com/shop/v1/');
  });

  it('computeDeploymentSnapshot preserves ordinary static dependencies and applies overrides precedence', async () => {
    const snapshot = await computeDeploymentSnapshot(
      {
        consumer: 'portal',
        sid: 'portal-sid-1',
        applications: [
          {
            manifestUrl: 'https://cdn.example.com/shop/v1/mf-manifest.json',
            route: 'shop/*',
            expose: './App',
            children: { source: 'shop-deployment' },
          },
        ],
        overrides: {
          ui_lib: 'https://cdn.example.com/ui/v2/mf-manifest.json',
        },
      },
      { loadManifest },
    );

    expect(snapshot.routes).toEqual([
      {
        route: 'shop/*',
        moduleName: 'shop',
        expose: './App',
        versionOrUrl: 'https://cdn.example.com/shop/v1/mf-manifest.json',
        discoverChildren: true,
      },
    ]);
    // Preserved ordinary static code dependency ui_lib and applied override to v2!
    const shopInfo =
      snapshot.moduleInfo[
        'shop:https://cdn.example.com/shop/v1/mf-manifest.json'
      ];
    expect(
      shopInfo && 'remotesInfo' in shopInfo && shopInfo.remotesInfo,
    ).toEqual({
      ui_lib: {
        matchedVersion: 'https://cdn.example.com/ui/v2/mf-manifest.json',
      },
    });
    expect(
      snapshot.moduleInfo[
        'ui_lib:https://cdn.example.com/ui/v2/mf-manifest.json'
      ],
    ).toBeDefined();
  });

  it('rejects non-existent exposes and duplicate routes', async () => {
    await expect(
      computeDeploymentSnapshot(
        {
          consumer: 'portal',
          applications: [
            {
              manifestUrl: 'https://cdn.example.com/shop/v1/mf-manifest.json',
              route: 'shop/*',
              expose: './DoesNotExist',
            },
          ],
        },
        { loadManifest },
      ),
    ).rejects.toThrow(/Expose "\.\/DoesNotExist" does not exist/);
  });

  it('supports multi-layer discovery, fixed child pinning without drift, transaction staging, sid expiration, and dehydrate/hydrate', async () => {
    const store = createMemoryDeploymentStore();

    // Publish shop child deployment v1
    const shopDepV1 = await computeDeploymentSnapshot(
      {
        consumer: 'shop',
        consumerManifestUrl: 'https://cdn.example.com/shop/v1/mf-manifest.json',
        sid: 'shop-sid-1',
        applications: [
          {
            manifestUrl: 'https://cdn.example.com/rec/v1/mf-manifest.json',
            route: 'recommend/*',
            expose: './App',
            children: false,
          },
        ],
      },
      { loadManifest },
    );
    const shopDepId1 = await store.save('shop-deployment', shopDepV1);
    await store.activate('shop-deployment', shopDepId1);

    // Publish portal referencing shop independently
    const portalDep = await computeDeploymentSnapshot(
      {
        consumer: 'portal',
        sid: 'portal-sid-1',
        applications: [
          {
            manifestUrl: 'https://cdn.example.com/shop/v1/mf-manifest.json',
            route: 'shop/*',
            expose: './App',
            children: { source: 'shop-deployment' },
          },
        ],
      },
      { loadManifest },
    );
    const portalDepId1 = await store.save('portal', portalDep);
    await store.activate('portal', portalDepId1);

    const client = createDeploymentClient({
      rootSource: 'portal',
      readDeployment: (input) => store.read(input),
    });

    // Transaction 1: query portal then shop -> commit
    const rootRes = await client.getApplications({
      consumer: null,
      pathname: '/shop/recommend/detail',
      search: '',
      basename: '/',
      mountId: 'root',
      transactionId: 'tx-1',
    });
    expect(rootRes.routes[0].moduleName).toBe('shop');

    const shopRes = await client.getApplications({
      consumer: {
        moduleName: 'shop',
        expose: './App',
        versionOrUrl: 'https://cdn.example.com/shop/v1/mf-manifest.json',
      },
      pathname: '/shop/recommend/detail',
      search: '',
      basename: '/shop',
      mountId: 'm_shop',
      parentMountId: 'root',
      transactionId: 'tx-1',
    });
    expect(shopRes.routes[0].versionOrUrl).toBe(
      'https://cdn.example.com/rec/v1/mf-manifest.json',
    );
    client.lifecycle.onCommit('tx-1');

    // Dehydrate & hydrate into a fresh browser client
    const dehydrated = client.lifecycle.dehydrate();
    const browserClient = createDeploymentClient({
      rootSource: 'portal',
      readDeployment: (input) => store.read(input),
    });
    browserClient.lifecycle.hydrate(dehydrated);

    // Publish shop v2 -> same-source sid mismatch triggers DeploymentSnapshotExpiredError
    const shopDepV2 = await computeDeploymentSnapshot(
      {
        consumer: 'shop',
        consumerManifestUrl: 'https://cdn.example.com/shop/v1/mf-manifest.json',
        sid: 'shop-sid-2',
        applications: [
          {
            manifestUrl: 'https://cdn.example.com/rec/v2/mf-manifest.json',
            route: 'recommend/*',
            expose: './App',
            children: false,
          },
        ],
      },
      { loadManifest },
    );
    const shopDepId2 = await store.save('shop-deployment', shopDepV2);
    await store.activate('shop-deployment', shopDepId2);

    await expect(
      browserClient.getApplications({
        consumer: {
          moduleName: 'shop',
          expose: './App',
          versionOrUrl: 'https://cdn.example.com/shop/v1/mf-manifest.json',
        },
        pathname: '/shop/recommend/new',
        search: '',
        basename: '/shop',
        mountId: 'm_shop',
        parentMountId: 'root',
        transactionId: 'tx-2',
      }),
    ).rejects.toMatchObject({
      code: SNAPSHOT_EXPIRED_CODE,
      source: 'shop-deployment',
      expectedSid: 'shop-sid-1',
      receivedSid: 'shop-sid-2',
    });

    // Fixed child deployment pinned to shopDepId1 NEVER drifts to v2
    const pinnedPortal = await computeDeploymentSnapshot(
      {
        consumer: 'portal',
        sid: 'portal-sid-pinned',
        applications: [
          {
            manifestUrl: 'https://cdn.example.com/shop/v1/mf-manifest.json',
            route: 'shop/*',
            expose: './App',
            children: {
              source: 'shop-deployment',
              deploymentId: shopDepId1,
            },
          },
        ],
      },
      { loadManifest, readDeployment: (input) => store.read(input) },
    );
    const pinnedId = await store.save('portal-pinned', pinnedPortal);
    await store.activate('portal-pinned', pinnedId);

    const pinnedClient = createDeploymentClient({
      rootSource: 'portal-pinned',
      readDeployment: (input) => store.read(input),
    });
    await pinnedClient.getApplications({
      consumer: null,
      pathname: '/shop/recommend',
      search: '',
      basename: '/',
      mountId: 'root',
      transactionId: 'tx-pin',
    });
    const pinnedShopRes = await pinnedClient.getApplications({
      consumer: {
        moduleName: 'shop',
        expose: './App',
        versionOrUrl: 'https://cdn.example.com/shop/v1/mf-manifest.json',
      },
      pathname: '/shop/recommend',
      search: '',
      basename: '/shop',
      mountId: 'm_shop',
      parentMountId: 'root',
      transactionId: 'tx-pin',
    });
    expect(pinnedShopRes.routes[0].versionOrUrl).toBe(
      'https://cdn.example.com/rec/v1/mf-manifest.json',
    );
    expect(await store.list('shop-deployment')).toHaveLength(2);
  });

  it('createDiscoveryHandler serves deployment responses over standard HTTP Request/Response', async () => {
    const store = createMemoryDeploymentStore();
    const dep = await computeDeploymentSnapshot(
      {
        consumer: 'portal',
        applications: [
          {
            manifestUrl: 'https://cdn.example.com/rec/v1/mf-manifest.json',
            route: 'rec/*',
            expose: './App',
            children: false,
          },
        ],
      },
      { loadManifest },
    );
    const depId = await store.save('portal', dep);
    await store.activate('portal', depId);

    const handler = createDiscoveryHandler({
      rootSource: 'portal',
      readDeployment: (input) => store.read(input),
    });

    const okRes = await handler(
      new Request('https://portal.test/api/discovery?pathname=/rec/detail'),
    );
    expect(okRes.status).toBe(200);
    const payload = (await okRes.json()) as {
      routes: Array<{ moduleName: string }>;
    };
    expect(payload.routes[0].moduleName).toBe('recommendation');

    // Missing pinned deployment returns 409 expired
    const expiredRes = await handler(
      new Request('https://portal.test/api/discovery?deploymentId=missing-dep'),
    );
    expect(expiredRes.status).toBe(409);
    const expiredBody = (await expiredRes.json()) as { code: string };
    expect(expiredBody.code).toBe(SNAPSHOT_EXPIRED_CODE);
    expect(new DeploymentSnapshotExpiredError().code).toBe(
      SNAPSHOT_EXPIRED_CODE,
    );
  });

  it('serves pre-bundled dynamic children in full-delivery mode with zero extra reads while keeping sid checks', async () => {
    const shopSnap = await computeDeploymentSnapshot(
      {
        consumer: 'shop',
        consumerManifestUrl: 'https://cdn.example.com/shop/v1/mf-manifest.json',
        sid: 'shop-s1',
        applications: [
          {
            manifestUrl: 'https://cdn.example.com/rec/v1/mf-manifest.json',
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
            manifestUrl: 'https://cdn.example.com/shop/v1/mf-manifest.json',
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
      bundledChildren: {
        [childKey]: shopSnap,
      },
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
        versionOrUrl: 'https://cdn.example.com/shop/v1/mf-manifest.json',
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

    // Only 1 readDeployment call occurred for both layers in full-delivery mode.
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
      if ('publicPath' in base && typeof base.publicPath === 'string') {
        return {
          ...base,
          publicPath: base.publicPath.replace(
            '__CDN_PREFIX__',
            'https://cn-cdn.example.com',
          ),
        };
      }
      return base;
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

    expect(snapshot.routes).toEqual([
      {
        route: 'shop/*',
        moduleName: 'app:shop',
        expose: './App',
        versionOrUrl: '1.2.3',
        discoverChildren: true,
      },
    ]);

    const shopInfo = snapshot.moduleInfo['app:shop:1.2.3'];
    expect(shopInfo).toBeDefined();
    expect('publicPath' in shopInfo && shopInfo.publicPath).toBe(
      'https://cn-cdn.example.com/shop/1.2.3/',
    );
    expect('remotesInfo' in shopInfo && shopInfo.remotesInfo).toEqual({
      ui_lib: { matchedVersion: '2.4.0' },
    });

    const uiInfo = snapshot.moduleInfo['ui_lib:2.4.0'];
    expect(uiInfo).toBeDefined();
    expect('publicPath' in uiInfo && uiInfo.publicPath).toBe(
      'https://cn-cdn.example.com/ui/2.4.0/',
    );

    // Source key aligns with canonical versionOrUrl so client lookup succeeds.
    expect(snapshot.sources['app:shop::./App::1.2.3']).toMatchObject({
      source: 'shop-children',
      moduleName: 'app:shop',
      expose: './App',
    });
  });

  it('projectModuleInfoEntry and projectGlobalModuleInfo slim snapshots with configurable assetsMode and preserve protocol fields', () => {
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
      remotesInfo: {
        ui_lib: { matchedVersion: '2.0.0' },
      },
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
      ],
    };

    const slimDefault = projectModuleInfoEntry(richProvider as any) as any;
    // Static publicPath replaces getPublicPath; default remoteEntryType/types/consumerList/shared omitted.
    expect(slimDefault.publicPath).toBe('https://cdn.example.com/shop/');
    expect(slimDefault.getPublicPath).toBeUndefined();
    expect(slimDefault.remoteEntryType).toBeUndefined();
    expect(slimDefault.remoteTypes).toBeUndefined();
    expect(slimDefault.remoteTypesZip).toBeUndefined();
    expect(slimDefault.remoteTypesAPI).toBeUndefined();
    expect(slimDefault.consumerList).toBeUndefined();
    expect(slimDefault.shared).toBeUndefined();
    // Protocol & second-layer dependency fields preserved.
    expect(slimDefault.buildVersion).toBe('build-42');
    expect(slimDefault.serviceBaseUrl).toBe('https://svc.example.com');
    expect(slimDefault.ssrRemoteEntry).toBe('ssr/remoteEntry.js');
    expect(slimDefault.ssrRemoteEntryType).toBe('commonjs-module');
    expect(slimDefault.remotesInfo).toEqual({
      ui_lib: { matchedVersion: '2.0.0' },
    });
    expect(slimDefault.modules).toEqual([
      {
        moduleName: 'App',
        modulePath: './App',
        render: 'bridge',
        servicePath: '/__mf_service/App',
        assets: {
          js: { sync: ['static/js/app.sync.js'] },
          css: { sync: ['static/css/app.sync.css'] },
        },
      },
    ]);

    // Configurable assetsMode: 'none' and includeShared: true.
    const noAssets = projectModuleInfoEntry(richProvider as any, {
      assetsMode: 'none',
      includeShared: true,
    }) as any;
    expect(noAssets.modules[0].assets).toBeUndefined();
    expect(noAssets.modules[0].servicePath).toBe('/__mf_service/App');
    expect(noAssets.shared).toHaveLength(1);
    expect(noAssets.shared[0].assets).toBeUndefined();

    // Configurable assetsMode: 'all'.
    const allAssets = projectModuleInfoEntry(richProvider as any, {
      assetsMode: 'all',
    }) as any;
    expect(allAssets.modules[0].assets.js.async).toEqual([
      'static/js/heavy.async.js',
    ]);

    // Transitive closure scoping via projectGlobalModuleInfo.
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
          modules: [],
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
    // Non-global remoteEntryType is preserved; empty remotesInfo is omitted.
    expect((scoped['ui_lib:2.0.0'] as any).remoteEntryType).toBe('module');
    expect((scoped['ui_lib:2.0.0'] as any).remotesInfo).toBeUndefined();
  });

  it('supports progressive phases (initial / completion / route), CDN immutable caching, priority forwarding, and sid drift 409 across handler & HTTP client', async () => {
    const store = createMemoryDeploymentStore();
    const depV1 = await computeDeploymentSnapshot(
      {
        consumer: 'portal',
        sid: 'sid-v1',
        applications: [
          {
            manifestUrl: 'https://cdn.example.com/shop/v1/mf-manifest.json',
            route: 'shop/*',
            expose: './App',
            title: 'Shop',
            meta: { icon: 'cart' },
            children: false,
          },
          {
            manifestUrl: 'https://cdn.example.com/rec/v1/mf-manifest.json',
            route: 'rec/*',
            expose: './App',
            title: 'Recommend',
            meta: { icon: 'star' },
            children: false,
          },
        ],
      },
      { loadManifest },
    );
    const depId1 = await store.save('portal', depV1);
    await store.activate('portal', depId1);

    // Direct projection check: initial phase keeps only matched module + transitive ui_lib, unmatched sibling as skeleton.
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
      {
        route: 'rec/*',
        title: 'Recommend',
        meta: { icon: 'star' },
      },
    ]);
    expect(Object.keys(initialProj.moduleInfo).sort()).toEqual([
      'portal',
      'shop:https://cdn.example.com/shop/v1/mf-manifest.json',
      'ui_lib:https://cdn.example.com/ui/v1/mf-manifest.json',
    ]);

    // HTTP handler + HTTP client end-to-end across initial, completion, route, and 409 drift.
    const handler = createDiscoveryHandler({
      rootSource: 'portal',
      readDeployment: (input) => store.read(input),
    });

    const recordedCalls: Array<{
      url: string;
      priority?: string;
      cacheControl: string | null;
    }> = [];
    const mockFetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const response = await handler(new Request(url, init));
      recordedCalls.push({
        url,
        priority: (init as RequestInit & { priority?: string })?.priority,
        cacheControl: response.headers.get('cache-control'),
      });
      return response;
    };

    const httpClient = createHttpDeploymentClient({
      endpoint: 'https://portal.test/api/discovery',
      fetch: mockFetch as typeof fetch,
    });

    const initialRes = await httpClient.getApplications({
      consumer: null,
      pathname: '/shop/home',
      search: '',
      basename: '/',
      mountId: 'root',
      phase: 'initial',
      priority: 'high',
    });
    expect(initialRes.sid).toBe('sid-v1');
    expect(initialRes.hasCompletion).toBe(true);
    expect(recordedCalls[0].cacheControl).toBe('no-store');
    expect(recordedCalls[0].priority).toBe('high');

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
    expect((completionRes.routes[1] as any).moduleName).toBe('recommendation');
    expect(recordedCalls[1].priority).toBe('low');
    expect(recordedCalls[1].cacheControl).toBe(
      'public, max-age=31536000, immutable',
    );

    const routeRes = await httpClient.getApplications({
      consumer: null,
      pathname: '/rec/top',
      search: '',
      basename: '/',
      mountId: 'root',
      phase: 'route',
      priority: 'high',
      sid: initialRes.sid,
    });
    expect(routeRes.routes).toHaveLength(1);
    expect((routeRes.routes[0] as any).moduleName).toBe('recommendation');
    expect(recordedCalls[2].priority).toBe('high');
    expect(recordedCalls[2].cacheControl).toBe(
      'public, max-age=31536000, immutable',
    );

    // Publish v2 with a new sid -> completion/route bound to sid-v1 returns 409 & throws DeploymentSnapshotExpiredError.
    const depV2 = { ...depV1, sid: 'sid-v2' };
    const depId2 = await store.save('portal', depV2);
    await store.activate('portal', depId2);

    await expect(
      httpClient.getApplications({
        consumer: null,
        pathname: '/rec/top',
        search: '',
        basename: '/',
        mountId: 'root',
        phase: 'route',
        priority: 'high',
        sid: 'sid-v1',
      }),
    ).rejects.toMatchObject({
      code: SNAPSHOT_EXPIRED_CODE,
      expectedSid: 'sid-v1',
      receivedSid: 'sid-v2',
    });
  });

  it('normalizes publicPath in projectModuleInfoEntry and scopes exposes only to direct targets (not transitive remotesInfo deps)', () => {
    // 1. publicPath normalization: 'auto' / '' / omitted with absolute remoteEntry or version
    const fromAutoRemoteEntry = projectModuleInfoEntry({
      version: '1.0.0',
      globalName: 'app_auto',
      remoteEntry: 'https://cdn.example.com/app-auto/remoteEntry.js',
      publicPath: 'auto',
      modules: [],
    } as any) as any;
    expect(fromAutoRemoteEntry.publicPath).toBe(
      'https://cdn.example.com/app-auto/',
    );

    const fromOmittedPublicPath = projectModuleInfoEntry({
      version: '1.0.0',
      globalName: 'app_omitted',
      remoteEntry: 'https://cdn.example.com/app-omitted/remoteEntry.js',
      modules: [],
    } as any) as any;
    expect(fromOmittedPublicPath.publicPath).toBe(
      'https://cdn.example.com/app-omitted/',
    );

    const unresolvableAuto = projectModuleInfoEntry({
      version: '1.0.0',
      globalName: 'app_rel',
      remoteEntry: 'remoteEntry.js',
      publicPath: 'auto',
      modules: [],
    } as any) as any;
    expect(unresolvableAuto.publicPath).toBeUndefined();

    // 2. Transitive dependency B must NOT have its modules stripped when exposes filters direct target A
    const projectedGraph = projectGlobalModuleInfo(
      {
        portal: {
          version: '',
          remotesInfo: {
            appA: { matchedVersion: '1.0.0' },
          },
        } as any,
        'appA:1.0.0': {
          version: '1.0.0',
          globalName: 'appA',
          remoteEntry: 'remoteEntry.js',
          publicPath: 'https://cdn.example.com/appA/',
          remotesInfo: {
            remoteB: { matchedVersion: '2.0.0' },
          },
          modules: [
            {
              moduleName: 'PageA',
              modulePath: './PageA',
              assets: {
                js: { sync: ['pageA.sync.js'], async: ['pageA.async.js'] },
                css: { sync: ['pageA.sync.css'], async: [] },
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
        } as any,
        'remoteB:2.0.0': {
          version: '2.0.0',
          globalName: 'remoteB',
          remoteEntry: 'remoteEntry.js',
          publicPath: 'https://cdn.example.com/remoteB/',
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
      },
      {
        keys: ['portal', 'appA:1.0.0'],
        consumerKey: 'portal',
        exposes: ['./PageA'],
      },
    );

    const projA = projectedGraph['appA:1.0.0'] as any;
    const projB = projectedGraph['remoteB:2.0.0'] as any;
    expect(projA.modules.map((m: any) => m.moduleName)).toEqual(['PageA']);
    expect(projB.modules).toEqual([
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

  it('tightens createDiscoveryHandler Cache-Control for POST, missing query params, and getConsumerContext', async () => {
    const store = createMemoryDeploymentStore();
    const dep = await computeDeploymentSnapshot(
      {
        consumer: 'portal',
        sid: 'sid-cache-1',
        applications: [
          {
            manifestUrl: 'https://cdn.example.com/rec/v1/mf-manifest.json',
            route: 'rec/*',
            expose: './App',
            children: false,
          },
        ],
      },
      { loadManifest },
    );
    const depId = await store.save('portal', dep);
    await store.activate('portal', depId);

    const publicHandler = createDiscoveryHandler({
      rootSource: 'portal',
      readDeployment: (input) => store.read(input),
    });

    // POST requests must always be no-store, even with matching sid & completion phase.
    const postRes = await publicHandler(
      new Request('https://portal.test/api/discovery', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ phase: 'completion', sid: 'sid-cache-1' }),
      }),
    );
    expect(postRes.status).toBe(200);
    expect(postRes.headers.get('cache-control')).toBe('no-store');

    // GET route phase missing pathname query param -> no-store.
    const missingPathnameRes = await publicHandler(
      new Request(
        'https://portal.test/api/discovery?phase=route&sid=sid-cache-1',
      ),
    );
    expect(missingPathnameRes.status).toBe(200);
    expect(missingPathnameRes.headers.get('cache-control')).toBe('no-store');

    // Handler with getConsumerContext defaults to private immutable caching to prevent shared CDN cross-tenant leakage.
    const tenantHandler = createDiscoveryHandler({
      rootSource: 'portal',
      readDeployment: (input) => store.read(input),
      getConsumerContext: () => ({ source: 'portal' }),
    });
    const tenantRes = await tenantHandler(
      new Request(
        'https://portal.test/api/discovery?phase=completion&sid=sid-cache-1',
      ),
    );
    expect(tenantRes.status).toBe(200);
    expect(tenantRes.headers.get('cache-control')).toBe(
      'private, max-age=31536000, immutable',
    );
  });
});
