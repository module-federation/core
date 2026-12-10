import { afterEach, assert, describe, it, expect, rs } from '@rstest/core';
import { ModuleFederation } from './runtimeTestUtils';
import { Global } from '../../../runtime-core/src/global';

const APP1_ENTRY1 =
  'http://localhost:1111/resources/register-remotes/app1/federation-remote-entry.js';
const APP1_ENTRY2 =
  'http://localhost:1111/resources/register-remotes/app1/federation-remote-entry2.js';
const APP2_ENTRY =
  'http://localhost:1111/resources/register-remotes/app2/federation-remote-entry.js';
const MANIFEST_URL =
  'http://localhost:1111/resources/register-remotes/manifest/federation-manifest.json';

const makeSnapshotManifest = (idx: 1 | 2, buildVersion: string) => ({
  id: '@register-remotes/manifest',
  name: '@register-remotes/manifest',
  metaData: {
    name: '@register-remotes/manifest',
    publicPath: 'http://localhost:1111/',
    type: 'app',
    globalName: `@snapshot/remote${idx}`,
    buildInfo: { buildVersion },
    remoteEntry: {
      name: 'federation-remote-entry.js',
      path: `resources/snapshot/remote${idx}`,
    },
    types: { name: 'index.d.ts', path: './' },
  },
  remotes: [],
  shared: [],
  exposes: [],
});

const createTrackedContainer = (
  clearer: (preserveShared: boolean) => boolean,
) => {
  const get = rs.fn();
  const clearers: WeakMap<object, (preserveShared: boolean) => boolean> = ((
    globalThis as any
  )[Symbol.for('module-federation.clear-cache.containers')] ||= new WeakMap());
  clearers.set(get, clearer);
  return { get, init: rs.fn() };
};

describe('ModuleFederation remote registration & updates', () => {
  afterEach(() => {
    delete (globalThis as any)['@register-remotes/app1'];
    delete (globalThis as any)['@register-remotes/app2'];
    delete (globalThis as any).app1;
  });

  it('registers new remotes and does not overwrite loaded remotes without force', async () => {
    const FM = new ModuleFederation({
      name: '@federation/instance',
      version: '1.0.1',
      remotes: [{ name: '@register-remotes/app1', entry: APP1_ENTRY1 }],
    });
    FM.registerRemotes([
      { name: '@register-remotes/app1', entry: APP1_ENTRY2 },
    ]);

    const app1Module = await FM.loadRemote<Promise<() => string>>(
      '@register-remotes/app1/say',
    );
    assert(app1Module);
    expect(await app1Module()).toBe('hello app1 entry1');

    FM.registerRemotes([{ name: '@register-remotes/app2', entry: APP2_ENTRY }]);
    const app2Module = await FM.loadRemote<Promise<() => string>>(
      '@register-remotes/app2/say',
    );
    assert(app2Module);
    expect(await app2Module()).toBe('hello app2');
  });

  it.each(['force', 'updateRemotes'] as const)(
    'replaces a loaded remote entry via %s',
    async (mode) => {
      const FM = new ModuleFederation({
        name: '@federation/instance',
        version: '1.0.1',
        remotes: [{ name: '@register-remotes/app1', entry: APP1_ENTRY1 }],
      });
      const first = await FM.loadRemote<Promise<() => string>>(
        '@register-remotes/app1/say',
      );
      assert(first);
      expect(await first()).toBe('hello app1 entry1');

      const next = [{ name: '@register-remotes/app1', entry: APP1_ENTRY2 }];
      if (mode === 'force') FM.registerRemotes(next, { force: true });
      else await FM.updateRemotes(next);

      const second = await FM.loadRemote<Promise<() => string>>(
        '@register-remotes/app1/say',
      );
      assert(second);
      expect(await second()).toBe('hello app1 entry2');
    },
  );

  it.each(['force', 'updateRemotes'] as const)(
    'reloads manifest snapshots when updated with the same entry via %s',
    async (mode) => {
      const manifests = [
        makeSnapshotManifest(1, 'first'),
        makeSnapshotManifest(2, 'second'),
      ];
      const manifestFetch = rs.fn((url: string) =>
        url === MANIFEST_URL
          ? Promise.resolve(
              new Response(
                JSON.stringify(manifests[manifestFetch.mock.calls.length - 1]),
                {
                  status: 200,
                  headers: { 'Content-Type': 'application/json' },
                },
              ),
            )
          : undefined,
      );
      const FM = new ModuleFederation({
        name: '@federation/instance',
        version: '1.0.1',
        remotes: [{ name: '@register-remotes/manifest', entry: MANIFEST_URL }],
        plugins: [{ name: 'manifest-fetch', fetch: manifestFetch }],
      });

      const appModule = await FM.loadRemote<Promise<() => string>>(
        '@register-remotes/manifest/say',
      );
      assert(appModule);
      expect(await appModule()).toBe('hello world "@snapshot/remote1"');

      const next = [
        { name: '@register-remotes/manifest', entry: MANIFEST_URL },
      ];
      if (mode === 'force') FM.registerRemotes(next, { force: true });
      else await FM.updateRemotes(next);

      const nextAppModule = await FM.loadRemote<Promise<() => string>>(
        '@register-remotes/manifest/say',
      );
      assert(nextAppModule);
      expect(await nextAppModule()).toBe('hello world "@snapshot/remote2"');
      expect(manifestFetch).toHaveBeenCalledTimes(2);
    },
  );

  it('emits removeRemote hook on updateRemotes and direct removeRemote', async () => {
    const removeRemote = rs.fn();
    const FM = new ModuleFederation({
      name: '@federation/instance',
      version: '1.0.1',
      remotes: [
        { name: '@register-remotes/app1', alias: 'app1', entry: APP1_ENTRY1 },
      ],
      plugins: [{ name: 'remove-remote-test-plugin', removeRemote }],
    });

    await FM.updateRemotes([
      { name: '@register-remotes/app1', alias: 'app1', entry: APP1_ENTRY2 },
    ]);
    expect(removeRemote).toHaveBeenCalledWith({
      remote: expect.objectContaining({ name: '@register-remotes/app1' }),
      origin: FM,
    });

    await FM.removeRemote('app1');
    expect(FM.options.remotes).toHaveLength(0);
    expect(removeRemote).toHaveBeenCalledTimes(2);

    await FM.removeRemote('app1');
    expect(removeRemote).toHaveBeenCalledTimes(3);
    expect(removeRemote).toHaveBeenLastCalledWith({
      remote: expect.objectContaining({ name: 'app1' }),
      origin: FM,
    });
  });

  it('clears loaded remote entry caches and keeps cleanup context when a removeRemote hook clears moduleCache first', async () => {
    for (const withEarlyCacheDeletePlugin of [false, true]) {
      const observed = rs.fn();
      const remoteEntryClear = rs.fn(() => true);
      const libClear = rs.fn(() => true);
      const globalClear = rs.fn(() => true);
      const FM = new ModuleFederation({
        name: '@federation/instance',
        version: '1.0.1',
        remotes: [
          {
            name: '@register-remotes/app1',
            alias: 'app1',
            entry: APP1_ENTRY1,
          },
        ],
        plugins: withEarlyCacheDeletePlugin
          ? [
              {
                name: 'module-cache-first-remove-plugin',
                removeRemote({ origin }) {
                  origin.moduleCache.delete('@register-remotes/app1');
                },
              },
              {
                name: 'later-remove-hook',
                removeRemote({ origin, remoteInfo }) {
                  expect(origin.moduleCache.has('@register-remotes/app1')).toBe(
                    false,
                  );
                  observed(remoteInfo);
                },
              },
            ]
          : [],
      });

      FM.moduleCache.set('@register-remotes/app1', {
        remoteInfo: {
          name: '@register-remotes/app1',
          alias: 'app1',
          entry: APP1_ENTRY1,
          type: 'global',
          entryGlobalName: 'app1',
          shareScope: 'default',
        },
        remoteEntryExports: createTrackedContainer(remoteEntryClear),
        lib: createTrackedContainer(libClear),
      } as any);
      (globalThis as any).app1 = createTrackedContainer(globalClear);
      Global.__FEDERATION__.moduleInfo = {
        '@federation/instance:1.0.1': {
          version: '1.0.1',
          remoteEntry: '',
          remotesInfo: {
            '@register-remotes/app1': { matchedVersion: APP1_ENTRY1 },
            '@register-remotes/app2': {
              matchedVersion: 'http://localhost:1111/app2/mf-manifest.json',
            },
          },
        },
        [`@register-remotes/app1:${APP1_ENTRY1}`]: {
          version: APP1_ENTRY1,
          remoteEntry: 'static/remoteEntry.js',
        },
      } as any;
      Global.__FEDERATION__.__MANIFEST_LOADING__[APP1_ENTRY1] = Promise.resolve(
        {} as any,
      );
      FM.snapshotHandler.manifestCache.set(APP1_ENTRY1, {} as any);
      Global.__FEDERATION__.__SHARE__.settledRemote = {
        default: {
          react: {
            '1': {
              from: '@register-remotes/app1',
              useIn: [],
              loaded: true,
              loading: Promise.resolve(() => ({})),
            } as any,
          },
        },
      };

      await FM.removeRemote('app1');

      expect(
        Global.__FEDERATION__.__SHARE__.settledRemote?.default?.react,
      ).toBeUndefined();
      delete Global.__FEDERATION__.__SHARE__.settledRemote;
      if (withEarlyCacheDeletePlugin) {
        expect(observed).toHaveBeenCalledWith(
          expect.objectContaining({
            name: '@register-remotes/app1',
            entryGlobalName: 'app1',
            entry: APP1_ENTRY1,
          }),
        );
      }
      expect(remoteEntryClear).toHaveBeenCalledTimes(1);
      expect(libClear).toHaveBeenCalledTimes(1);
      expect(globalClear).toHaveBeenCalledTimes(1);
      expect(FM.moduleCache.has('@register-remotes/app1')).toBe(false);
      expect((globalThis as any).app1).toBeUndefined();
      expect(
        Global.__FEDERATION__.moduleInfo['@federation/instance:1.0.1']
          .remotesInfo?.['@register-remotes/app1'],
      ).toBeUndefined();
      expect(
        Global.__FEDERATION__.moduleInfo['@federation/instance:1.0.1']
          .remotesInfo?.['@register-remotes/app2'],
      ).toEqual({
        matchedVersion: 'http://localhost:1111/app2/mf-manifest.json',
      });
      expect(
        Global.__FEDERATION__.moduleInfo[
          `@register-remotes/app1:${APP1_ENTRY1}`
        ],
      ).toBeUndefined();
      expect(
        Global.__FEDERATION__.__MANIFEST_LOADING__[APP1_ENTRY1],
      ).toBeUndefined();
      expect(FM.snapshotHandler.manifestCache.has(APP1_ENTRY1)).toBe(false);
    }
  });

  it.each([
    { registered: true, loading: false },
    { registered: false, loading: false },
    { registered: true, loading: true },
    { registered: false, loading: true },
  ])('keeps shared provider caches: %j', async ({ registered, loading }) => {
    const providerName = '@register-remotes/app1';
    const remoteEntryClear = rs.fn();
    const selectiveClear = rs.fn();
    const clearer = (preserveShared: boolean) => {
      if (preserveShared) selectiveClear();
      else remoteEntryClear();
      return !preserveShared;
    };
    const shared: any = {
      version: '1.0.0',
      from: providerName,
      get: rs.fn(),
      shareConfig: { requiredVersion: false },
      scope: ['default'],
      useIn: loading ? [providerName] : [providerName, 'another-remote'],
      deps: [],
      lib: loading ? undefined : () => ({ value: 'shared from app1' }),
      loaded: !loading,
      loading: loading
        ? Promise.resolve(() => ({ value: 'shared from app1' }))
        : undefined,
      strategy: 'version-first' as const,
    };
    const FM = new ModuleFederation({
      name: '@federation/instance',
      version: '1.0.1',
      remotes: [{ name: providerName, alias: 'app1', entry: APP1_ENTRY1 }],
    });
    const previousInstances = [...Global.__FEDERATION__.__INSTANCES__];
    const previousShareScope = Global.__FEDERATION__.__SHARE__;

    FM.moduleCache.set(providerName, {
      remoteInfo: {
        name: providerName,
        alias: 'app1',
        entry: APP1_ENTRY1,
        type: 'global',
        entryGlobalName: 'app1',
        shareScope: 'default',
      },
      remoteEntryExports: createTrackedContainer(clearer),
    } as any);
    (globalThis as any).app1 = createTrackedContainer(clearer);
    if (registered) {
      Global.__FEDERATION__.__INSTANCES__.push({
        name: providerName,
        options: { id: providerName },
        moduleCache: new Map(),
        shareScopeMap: {},
      } as any);
    }
    Global.__FEDERATION__.__SHARE__ = {
      [providerName]: {
        default: { 'shared-from-app1': { '1.0.0': shared } },
      },
    };
    const loadingKey = `${providerName}:${APP1_ENTRY1}`;
    const loadingEntries = (globalThis as any).__GLOBAL_LOADING_REMOTE_ENTRY__;
    loadingEntries[loadingKey] = Promise.resolve((globalThis as any).app1);
    const sharedFactory = shared.lib || shared.loading;
    try {
      await FM.removeRemote('app1');
      expect(FM.options.remotes).toHaveLength(0);
      expect(remoteEntryClear).not.toHaveBeenCalled();
      expect(selectiveClear).toHaveBeenCalledTimes(2);
      expect(FM.moduleCache.has(providerName)).toBe(false);
      expect((globalThis as any).app1).toBeUndefined();
      expect(loadingEntries[loadingKey]).toBeUndefined();
      expect(shared.lib || shared.loading).toBe(sharedFactory);
      expect(shared.providerState).toBe(1);
      expect(shared.useIn).toEqual(loading ? [] : ['another-remote']);
    } finally {
      Global.__FEDERATION__.__INSTANCES__.splice(
        0,
        Global.__FEDERATION__.__INSTANCES__.length,
        ...previousInstances,
      );
      Global.__FEDERATION__.__SHARE__ = previousShareScope;
      delete loadingEntries[loadingKey];
    }
  });

  describe('serialized explicit Node remote updates', () => {
    const remote = (name: string, entry = 'https://example.test/v1.js') => ({
      name,
      entry,
    });

    it('serializes updates, captures input, and preserves unspecified registrations', async () => {
      let release!: () => void;
      const barrier = new Promise<void>((resolve) => {
        release = resolve;
      });
      const removed: string[] = [];
      const host = new ModuleFederation({
        name: 'queued',
        remotes: [remote('a'), remote('b')],
        plugins: [
          {
            name: 'drain',
            async removeRemote({ remote: item }) {
              removed.push((item as { entry: string }).entry);
              if (removed.length === 1) await barrier;
            },
          },
        ],
      });
      const first = host.updateRemotes([
        remote('a', 'https://example.test/v2.js'),
      ]);
      const input = remote('a', 'https://example.test/v3.js');
      const second = host.updateRemotes([input, remote('c')]);
      input.entry = 'caller-mutated';
      await Promise.resolve();
      expect(removed).toHaveLength(1);
      release();
      await Promise.all([first, second]);
      expect(removed).toEqual([
        'https://example.test/v1.js',
        'https://example.test/v2.js',
      ]);
      expect(
        host.options.remotes.map(({ name, entry }: any) => [name, entry]),
      ).toEqual([
        ['b', 'https://example.test/v1.js'],
        ['a', 'https://example.test/v3.js'],
        ['c', 'https://example.test/v1.js'],
      ]);
    });

    it('preflights the whole batch, allows retry after cleanup failure, and exchanges aliases', async () => {
      let fail = true;
      let removals = 0;
      const host = new ModuleFederation({
        name: 'retry',
        remotes: [
          { ...remote('a'), alias: 'first' },
          { ...remote('b'), alias: 'second' },
        ],
        plugins: [
          {
            name: 'failure',
            async removeRemote() {
              removals++;
              if (fail) {
                fail = false;
                throw new Error('cleanup failed');
              }
            },
          },
        ],
      });
      await expect(
        host.updateRemotes([
          remote('a', 'https://example.test/v2.js'),
          remote('b', ''),
        ]),
      ).rejects.toThrow();
      expect(removals).toBe(0);
      await expect(
        host.updateRemotes([
          { ...remote('a', 'https://example.test/v2.js'), alias: 'first' },
        ]),
      ).rejects.toThrow('cleanup failed');
      await host.updateRemotes([
        { ...remote('a', 'https://example.test/v2.js'), alias: 'second' },
        { ...remote('b'), alias: 'first' },
      ]);
      expect(host.options.remotes.map((item) => item.alias)).toEqual([
        'second',
        'first',
      ]);
    });
  });
});
