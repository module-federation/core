import { describe, expect, it } from '@jest/globals';
import {
  extractStaticPublicPath,
  findModuleInfoKey,
  projectGlobalModuleInfo,
  projectModuleInfoEntry,
  sliceGlobalModuleInfo,
} from '../src/projectModuleInfo';

describe('@module-federation/sdk projectModuleInfo helpers', () => {
  it('extractStaticPublicPath parses simple static return/arrow expressions safely', () => {
    expect(
      extractStaticPublicPath("return 'https://cdn.example.com/shop/';"),
    ).toBe('https://cdn.example.com/shop/');
    expect(
      extractStaticPublicPath('() => "https://cdn.example.com/cart/"'),
    ).toBe('https://cdn.example.com/cart/');
    expect(
      extractStaticPublicPath('return window.__PUBLIC_PATH__ + "/shop/";'),
    ).toBeUndefined();
  });

  it('projectModuleInfoEntry and projectGlobalModuleInfo slim entries while keeping transitive deps and protocol fields', () => {
    const richProvider = {
      version: '1.2.3',
      buildVersion: 'build-123',
      globalName: 'shop_app',
      serviceBaseUrl: 'https://shop.example.com',
      serviceForwardHeaders: ['x-tenant-id', 123, 'x-locale'],
      remoteEntry: 'https://cdn.example.com/shop/remoteEntry.js',
      remoteEntryType: 'global',
      getPublicPath: "return 'https://cdn.example.com/shop/';",
      remoteTypes: '@mf-types.d.ts',
      remoteTypesZip: '@mf-types.zip',
      consumerList: ['host'],
      shared: [
        {
          sharedName: 'react',
          version: '19.0.0',
          assets: {
            js: { sync: ['react.js'], async: ['react-async.js'] },
            css: { sync: [], async: [] },
          },
        },
      ],
      remotesInfo: {
        dep: { matchedVersion: '2.0.0' },
      },
      modules: [
        {
          moduleName: 'App',
          modulePath: './App',
          render: 'bridge',
          servicePath: '/_mf/app',
          assets: {
            js: { sync: ['app.js'], async: ['lazy.js'] },
            css: { sync: ['app.css'], async: ['lazy.css'] },
          },
        },
        {
          moduleName: 'Admin',
          modulePath: './Admin',
          assets: {
            js: { sync: ['admin.js'], async: [] },
            css: { sync: [], async: [] },
          },
        },
      ],
    };

    const slimDefault = projectModuleInfoEntry(richProvider as any, {
      exposes: ['./App'],
    }) as any;
    expect(slimDefault.publicPath).toBe('https://cdn.example.com/shop/');
    expect(slimDefault.getPublicPath).toBeUndefined();
    expect(slimDefault.remoteEntryType).toBeUndefined();
    expect(slimDefault.remoteTypes).toBeUndefined();
    expect(slimDefault.consumerList).toBeUndefined();
    expect(slimDefault.shared).toBeUndefined();
    expect(slimDefault.serviceBaseUrl).toBe('https://shop.example.com');
    expect(slimDefault.serviceForwardHeaders).toEqual([
      'x-tenant-id',
      'x-locale',
    ]);
    expect(slimDefault.modules).toEqual([
      {
        moduleName: 'App',
        modulePath: './App',
        render: 'bridge',
        servicePath: '/_mf/app',
        assets: {
          js: { sync: ['app.js'] },
          css: { sync: ['app.css'] },
        },
      },
    ]);

    const noAssets = projectModuleInfoEntry(richProvider as any, {
      assetsMode: 'none',
      includeShared: true,
    }) as any;
    expect(noAssets.shared[0].assets).toBeUndefined();
    expect(noAssets.modules[0].assets).toBeUndefined();
    expect(noAssets.modules[0].servicePath).toBe('/_mf/app');

    const fullGlobal = {
      host: {
        remotesInfo: {
          shop: { matchedVersion: '1.2.3' },
          unused: { matchedVersion: '0.1.0' },
        },
      },
      'shop:1.2.3': richProvider,
      'dep:2.0.0': {
        version: '2.0.0',
        remoteEntry: 'https://cdn.example.com/dep/remoteEntry.js',
        publicPath: 'auto',
        modules: [],
      },
      'unused:0.1.0': {
        version: '0.1.0',
        remoteEntry: 'https://cdn.example.com/unused/remoteEntry.js',
        modules: [],
      },
    };

    const projected = projectGlobalModuleInfo(fullGlobal as any, {
      keys: ['host', 'shop:1.2.3'],
      consumerKey: 'host',
      includeTransitiveRemotes: true,
    });
    expect(Object.keys(projected).sort()).toEqual([
      'dep:2.0.0',
      'host',
      'shop:1.2.3',
    ]);
    expect((projected['dep:2.0.0'] as any).publicPath).toBe(
      'https://cdn.example.com/dep/',
    );
    expect((projected['host'] as any).remotesInfo).toEqual({
      shop: { matchedVersion: '1.2.3' },
    });

    const sliced = sliceGlobalModuleInfo(fullGlobal as any, {
      keys: ['host', 'shop:1.2.3'],
      consumerKey: 'host',
    });
    expect(Object.keys(sliced).sort()).toEqual([
      'dep:2.0.0',
      'host',
      'shop:1.2.3',
    ]);
    expect((sliced['shop:1.2.3'] as any).remoteTypes).toBe('@mf-types.d.ts');
  });

  it('findModuleInfoKey resolves prefixed, versioned, and unversioned keys with version guard', () => {
    const info = {
      'app:shop:1.2.3': { version: '1.2.3', remoteEntry: 'shop.js' },
      cart: { version: '2.0.0', remoteEntry: 'cart.js' },
    } as any;

    expect(findModuleInfoKey(info, 'shop', '1.2.3')).toBe('app:shop:1.2.3');
    expect(findModuleInfoKey(info, 'cart', '2.0.0')).toBe('cart');
    expect(findModuleInfoKey(info, 'cart', '9.9.9')).toBeUndefined();
    expect(findModuleInfoKey(info, 'cart')).toBe('cart');
  });
});
