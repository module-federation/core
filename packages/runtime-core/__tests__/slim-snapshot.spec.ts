import { describe, expect, it, beforeEach, afterEach } from '@rstest/core';
import type { GlobalModuleInfo } from '@module-federation/sdk';
import { ModuleFederation } from '../src/core';
import { addGlobalSnapshot, resetFederationGlobalInfo } from '../src/global';
import { generatePreloadAssets } from '../src/plugins/generate-preload-assets';
import { assignRemoteInfo } from '../src/plugins/snapshot';
import { getRemoteEntryInfoFromSnapshot } from '../src/utils/tool';

describe('slim snapshot runtime-core compatibility', () => {
  beforeEach(() => {
    resetFederationGlobalInfo();
  });

  afterEach(() => {
    resetFederationGlobalInfo();
  });

  it('defaults omitted remoteEntryType to global in getRemoteEntryInfoFromSnapshot and assignRemoteInfo', () => {
    const slimSnapshot = {
      version: '1.0.0',
      buildVersion: 'build-1',
      globalName: 'slim_remote',
      remoteEntry: 'https://cdn.example.com/slim/remoteEntry.js',
      modules: [],
    } as any;

    expect(getRemoteEntryInfoFromSnapshot(slimSnapshot)).toEqual({
      url: 'https://cdn.example.com/slim/remoteEntry.js',
      type: 'global',
      globalName: 'slim_remote',
    });

    const remoteInfo = { name: 'slim_remote' } as any;
    assignRemoteInfo(remoteInfo, slimSnapshot);
    expect(remoteInfo.type).toBe('global');
    expect(remoteInfo.entry).toBe(
      'https://cdn.example.com/slim/remoteEntry.js',
    );
    expect(remoteInfo.entryGlobalName).toBe('slim_remote');
    expect(remoteInfo.buildVersion).toBe('build-1');

    // Omitting globalName in SlimProviderModuleInfo yields empty string (defaulting to runtime-core custom global key) without undefined.
    const noGlobalNameInfo = {
      name: 'slim_remote',
      entryGlobalName: 'slim_remote',
    } as any;
    assignRemoteInfo(noGlobalNameInfo, {
      version: '1.0.0',
      remoteEntry: 'https://cdn.example.com/slim/remoteEntry.js',
    } as any);
    expect(noGlobalNameInfo.entryGlobalName).toBe('');
    expect(noGlobalNameInfo.type).toBe('global');
  });

  it('generates sync preload assets from slim snapshot without shared, remoteEntryType, publicPath, or async assets', () => {
    const slimSnapshot = {
      version: '1.0.0',
      buildVersion: 'build-2',
      globalName: 'slim_app',
      remoteEntry: 'https://cdn.example.com/slim-app/remoteEntry.js',
      modules: [
        {
          moduleName: 'App',
          modulePath: './App',
          render: 'bridge' as const,
          assets: {
            js: { sync: ['static/js/app.sync.js'] },
            css: { sync: ['static/css/app.sync.css'] },
          },
        },
      ],
    } as any;

    const globalSnapshot: GlobalModuleInfo = {
      portal: {
        version: '',
        remotesInfo: {
          slim_app: { matchedVersion: '1.0.0' },
        },
      } as any,
      'slim_app:1.0.0': slimSnapshot,
    };

    const host = new ModuleFederation({
      name: 'portal',
      remotes: [{ name: 'slim_app', version: '1.0.0' }],
    });

    const syncAssets = generatePreloadAssets(
      host,
      {
        remote: { name: 'slim_app', version: '1.0.0' },
        preloadConfig: {
          nameOrAlias: 'slim_app',
          exposes: ['./App'],
          resourceCategory: 'sync',
          share: false,
          depsRemote: false,
        },
      },
      { name: 'slim_app', version: '1.0.0' },
      globalSnapshot,
      slimSnapshot,
    );

    expect(syncAssets.entryAssets).toHaveLength(1);
    expect(syncAssets.entryAssets[0].url).toBe(
      'https://cdn.example.com/slim-app/remoteEntry.js',
    );
    expect(syncAssets.entryAssets[0].moduleInfo.type).toBe('global');
    expect(syncAssets.jsAssetsWithoutEntry).toEqual([
      'https://cdn.example.com/slim-app/static/js/app.sync.js',
    ]);
    expect(syncAssets.cssAssets).toEqual([
      'https://cdn.example.com/slim-app/static/css/app.sync.css',
    ]);

    // Also verify resourceCategory: 'all' and assetsMode: 'none' (no assets object) do not throw.
    const noAssetsSnapshot = {
      version: '2.0.0',
      globalName: 'bare_app',
      remoteEntry: 'https://cdn.example.com/bare/remoteEntry.js',
      modules: [{ moduleName: 'App', modulePath: './App' }],
    } as any;

    const allCategoryRes = generatePreloadAssets(
      host,
      {
        remote: { name: 'bare_app', version: '2.0.0' },
        preloadConfig: {
          nameOrAlias: 'bare_app',
          exposes: ['./App'],
          resourceCategory: 'all',
          share: false,
          depsRemote: false,
        },
      },
      { name: 'bare_app', version: '2.0.0' },
      { 'bare_app:2.0.0': noAssetsSnapshot },
      noAssetsSnapshot,
    );
    expect(allCategoryRes.entryAssets[0].url).toBe(
      'https://cdn.example.com/bare/remoteEntry.js',
    );
    expect(allCategoryRes.jsAssetsWithoutEntry).toEqual([]);
    expect(allCategoryRes.cssAssets).toEqual([]);
  });

  it('loads a remote end-to-end using a slim global snapshot (no shared, no remoteEntryType, absolute remoteEntry without publicPath)', async () => {
    const slimGlobalSnapshot: GlobalModuleInfo = {
      'slim-host': {
        version: '1.0.0',
        remotesInfo: {
          slim_provider: { matchedVersion: '1.2.3' },
        },
      } as any,
      'slim_provider:1.2.3': {
        version: '1.2.3',
        buildVersion: 'v1.2.3',
        globalName: 'slim_provider_global',
        remoteEntry: 'https://cdn.example.com/slim-provider/remoteEntry.js',
        modules: [
          {
            moduleName: 'Widget',
            modulePath: './Widget',
            assets: {
              js: { sync: ['static/js/widget.js'] },
              css: { sync: ['static/css/widget.css'] },
            },
          },
        ],
      } as any,
    };

    addGlobalSnapshot(slimGlobalSnapshot);

    const preloadedUrls: string[] = [];
    const loadedEntries: Array<{ entry: string; type?: string }> = [];

    const host = new ModuleFederation({
      name: 'slim-host',
      version: '1.0.0',
      remotes: [{ name: 'slim_provider', version: '1.2.3' }],
      plugins: [
        {
          name: 'mock-slim-loader',
          beforeInit(args) {
            args.options.inBrowser = true;
            return args;
          },
          createLink({ url }) {
            preloadedUrls.push(url);
            const link = document.createElement('link');
            link.href = url;
            queueMicrotask(() => link.onload?.(new Event('load')));
            return link;
          },
          createScript({ url }) {
            preloadedUrls.push(url);
            const script = document.createElement('script');
            script.src = url;
            queueMicrotask(() => script.onload?.(new Event('load')));
            return script;
          },
          loadEntry({ remoteInfo }) {
            loadedEntries.push({
              entry: remoteInfo.entry,
              type: remoteInfo.type,
            });
            return {
              init() {},
              get(expose: string) {
                if (expose === './Widget') {
                  return Promise.resolve(() => ({
                    default: () => 'slim-widget-rendered',
                  }));
                }
                throw new Error(`Unexpected expose: ${expose}`);
              },
            };
          },
        },
      ],
    });

    const mod = await host.loadRemote<{ default: () => string }>(
      'slim_provider/Widget',
    );
    expect(mod?.default()).toBe('slim-widget-rendered');
    expect(loadedEntries.length).toBeGreaterThanOrEqual(1);
    for (const loaded of loadedEntries) {
      expect(loaded).toEqual({
        entry: 'https://cdn.example.com/slim-provider/remoteEntry.js',
        type: 'global',
      });
    }
    expect(preloadedUrls).toContain(
      'https://cdn.example.com/slim-provider/static/js/widget.js',
    );
    expect(preloadedUrls).toContain(
      'https://cdn.example.com/slim-provider/static/css/widget.css',
    );
  });
});
