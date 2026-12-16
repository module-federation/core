import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it, rs } from '@rstest/core';
import { FederationKernel, getRemoteEntry } from '../src/kernel';
import { remote } from '../src/remote/capability';
import { shared } from '../src/shared/capability';
import { snapshot } from '../src/plugins/snapshot/capability';
import { CurrentGlobal } from '../src/global';
import { PLATFORM_UNAVAILABLE_MESSAGE } from '../src/core';
import {
  FederationKernel as PublicFederationKernel,
  Module,
  ModuleFederation,
} from '../src';
import { Module as RemoteModule } from '../src/module';
import type {
  ModuleFederationRuntimePlugin,
  Platform,
  RemoteCapability,
  SharedCapability,
} from '../src/type';

declare global {
  // eslint-disable-next-line no-var
  var FEDERATION_OPTIMIZE_NO_REMOTE: boolean | undefined;
  // eslint-disable-next-line no-var
  var FEDERATION_OPTIMIZE_NO_SHARED: boolean | undefined;
  // eslint-disable-next-line no-var
  var FEDERATION_OPTIMIZE_NO_SNAPSHOT_PLUGIN: boolean | undefined;
  // eslint-disable-next-line no-var
  var FEDERATION_BUILD_IDENTIFIER: string | undefined;
}

const remoteInfo = {
  name: 'app',
  entry: 'http://localhost:1111/app/remoteEntry.js',
  type: 'global' as const,
  entryGlobalName: 'app',
  shareScope: 'default',
};

const pluginNames = (instance: FederationKernel) =>
  instance.options.plugins.map((plugin) => plugin.name);

describe('FederationKernel', () => {
  afterEach(() => {
    delete globalThis.FEDERATION_OPTIMIZE_NO_REMOTE;
    delete globalThis.FEDERATION_OPTIMIZE_NO_SHARED;
    delete globalThis.FEDERATION_OPTIMIZE_NO_SNAPSHOT_PLUGIN;
    delete globalThis.FEDERATION_BUILD_IDENTIFIER;
  });

  it('has disabled handlers and a platform that rejects loads without capabilities', async () => {
    const kernel = new FederationKernel({ name: 'bare' });

    expect(PublicFederationKernel).toBe(FederationKernel);
    expect(kernel.capabilities).toEqual({
      remote: undefined,
      shared: undefined,
      snapshot: undefined,
      platform: undefined,
    });
    expect(Object.isFrozen(kernel.capabilities)).toBe(true);
    expect(pluginNames(kernel)).toEqual([]);
    await expect(kernel.loadRemote('app/Button')).rejects.toThrow(
      'Remote loading is disabled',
    );
    expect(() => kernel.loadShareSync('react')).toThrow(
      'Shared dependency loading is disabled',
    );
    expect(() =>
      kernel.registerShared({ answer: { version: '1.0.0', lib: () => 42 } }),
    ).toThrow('Shared dependency loading is disabled');
    expect(() => kernel.registerShared({})).not.toThrow();
    await expect(
      kernel.platform.loadEntry({
        remoteInfo,
        loaderHook: kernel.loaderHook,
      }),
    ).rejects.toThrow(PLATFORM_UNAVAILABLE_MESSAGE);
    await expect(
      kernel.platform.loadScript(remoteInfo.entry, {}),
    ).rejects.toThrow(PLATFORM_UNAVAILABLE_MESSAGE);
  });

  it('loads a remote through the platform when given remote and platform', async () => {
    const factory = () => ({ default: 'Button' });
    const entry = {
      init: rs.fn(),
      get: rs.fn(async () => factory),
    };
    const platform: Platform = {
      isBrowser: () => true,
      loadScript: async () => undefined,
      loadEntry: rs.fn(async () => entry),
    };
    const kernel = new FederationKernel(
      { name: 'host', remotes: [{ name: 'app', entry: remoteInfo.entry }] },
      { remote, platform },
    );

    const mod = await kernel.loadRemote<{ default: string }>('app/Button');

    expect(mod).toEqual({ default: 'Button' });
    expect(platform.loadEntry).toHaveBeenCalledTimes(1);
    expect(entry.get).toHaveBeenCalledWith('./Button');
    expect(pluginNames(kernel)).toEqual([]);
  });

  it('rejects manifest registration before replacing a working remote or adding another', async () => {
    const script = { name: 'app', entry: remoteInfo.entry };
    const manifest = {
      name: 'app',
      entry: 'https://example.test/mf-manifest.json?build=2',
    };
    const loadEntry = rs.fn(async () => ({
      init: rs.fn(),
      get: async () => () => 'script',
    }));
    const platform: Platform = {
      isBrowser: () => false,
      loadScript: async () => undefined,
      loadEntry,
    };
    const capabilities = { remote, platform };
    const apply = rs.fn();
    expect(
      () =>
        new FederationKernel(
          {
            name: 'invalid-initial-manifest',
            remotes: [manifest],
            plugins: [{ name: 'spy', apply }],
          },
          capabilities,
        ),
    ).toThrow('requires the snapshot capability');
    expect(apply).toHaveBeenCalledTimes(1);

    const kernel = new FederationKernel(
      { name: 'manifest-replacement', remotes: [script] },
      capabilities,
    );
    expect(await kernel.loadRemote('app/Button')).toBe('script');
    expect(() =>
      kernel.registerRemotes(
        [
          { name: 'new-script', entry: 'https://example.test/new.js' },
          manifest,
        ],
        { force: true },
      ),
    ).toThrow('requires the snapshot capability');
    expect(
      kernel.options.remotes.map(({ name, entry }) => ({ name, entry })),
    ).toEqual([{ name: 'app', entry: remoteInfo.entry }]);
    expect(await kernel.loadRemote('app/Button')).toBe('script');
    expect(loadEntry).toHaveBeenCalledTimes(1);
    expect(loadEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        remoteInfo: expect.objectContaining({ entry: script.entry }),
      }),
    );
  });

  it('lets registration hooks resolve manifests before validating the batch', async () => {
    const manifest = { name: 'app', entry: 'https://example.test/app.json' };
    const seen: string[] = [];
    const loadEntry = rs.fn(async () => ({
      init: rs.fn(),
      get: async () => () => 'resolved',
    }));
    const kernel = new FederationKernel(
      {
        name: 'registration-resolver',
        remotes: [manifest],
        plugins: [
          {
            name: 'rewrite',
            beforeRegisterRemote({ remote }) {
              seen.push(remote.name);
              if ('entry' in remote) remote.entry = remoteInfo.entry;
            },
          },
        ],
      },
      {
        remote,
        platform: {
          isBrowser: () => false,
          loadScript: async () => undefined,
          loadEntry,
        },
      },
    );
    kernel.initOptions({
      name: kernel.name,
      remotes: [{ ...manifest, name: 'second' }],
    });
    kernel.registerRemotes([{ ...manifest, name: 'third' }]);
    expect(seen).toEqual(['app', 'second', 'third']);
    expect(await kernel.loadRemote('app/Button')).toBe('resolved');
    expect(loadEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        remoteInfo: expect.objectContaining({ entry: remoteInfo.entry }),
      }),
    );
  });

  it('keeps a working container when a later registration hook produces a manifest', async () => {
    const registered = rs.fn();
    const kernel = new FederationKernel(
      {
        name: 'batch',
        remotes: [remoteInfo],
        plugins: [
          {
            name: 'rewrite',
            beforeRegisterRemote({ remote }) {
              if (remote.name === 'second' && 'entry' in remote)
                remote.entry = 'https://example.test/app.json';
            },
            registerRemote: registered,
          },
        ],
      },
      { remote },
    );
    kernel.initRawContainer('app', remoteInfo.entry, {
      init: rs.fn(),
      get: () => async () => 'original',
    });
    expect(() =>
      kernel.registerRemotes(
        [
          { name: 'app', entry: 'https://example.test/new.js' },
          { name: 'second', entry: 'https://example.test/second.js' },
        ],
        { force: true },
      ),
    ).toThrow('requires the snapshot capability');
    expect(registered).toHaveBeenCalledTimes(1);
    expect(kernel.options.remotes).toEqual([remoteInfo]);
    expect(await kernel.loadRemote('app/Button')).toBe('original');
  });

  it('checks aliases before evicting earlier replacements', () => {
    const kernel = new FederationKernel(
      { name: 'alias', remotes: [remoteInfo] },
      { remote },
    );
    expect(() =>
      kernel.registerRemotes(
        [
          { ...remoteInfo, entry: 'https://example.test/new.js' },
          { ...remoteInfo, name: 'second', alias: 'ap' },
        ],
        { force: true },
      ),
    ).toThrow('not allowed to be the prefix');
    expect(kernel.options.remotes).toEqual([remoteInfo]);
  });

  it('keeps legacy disabled sharing registration a no-op', () => {
    globalThis.FEDERATION_OPTIMIZE_NO_SHARED = true;
    try {
      const host = new ModuleFederation({
        name: 'legacy-disabled',
        remotes: [],
      });
      host.registerShared({ answer: { version: '1.0.0', lib: () => 42 } });
      expect(host.options.shared).toEqual({});
      expect(() => host.loadShareSync('answer')).toThrow(
        'Shared dependency loading is disabled',
      );
    } finally {
      delete globalThis.FEDERATION_OPTIMIZE_NO_SHARED;
    }
  });

  it('lets an explicit resolver turn a manifest into a script without snapshot plugins', async () => {
    const loadEntry = rs.fn(async () => ({
      init: rs.fn(),
      get: async () => () => 'resolved',
    }));
    const platform: Platform = {
      isBrowser: () => false,
      loadScript: async () => undefined,
      loadEntry,
    };
    const kernel = new FederationKernel(
      {
        name: 'custom-manifest-resolver',
        plugins: [
          {
            name: 'custom-resolver',
            afterResolve(args) {
              args.remoteInfo.entry = remoteInfo.entry;
              return args;
            },
          },
        ],
      },
      { remote, platform },
    );
    kernel.registerRemotes([
      { name: 'app', entry: 'https://example.test/mf-manifest.json' },
    ]);
    expect(await kernel.loadRemote('app/Button')).toBe('resolved');
    expect(loadEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        remoteInfo: expect.objectContaining({ entry: remoteInfo.entry }),
      }),
    );
  });

  it('never passes a manifest to the platform if a custom loader declines it', async () => {
    const loadEntry = rs.fn(async () => undefined);
    const kernel = new FederationKernel(
      {
        name: 'declined',
        remotes: [{ name: 'app', entry: 'https://example.test/manifest.json' }],
        plugins: [{ name: 'custom', loadEntry: () => undefined }],
      },
      {
        remote,
        platform: {
          isBrowser: () => true,
          loadScript: async () => undefined,
          loadEntry,
        },
      },
    );
    await expect(kernel.loadRemote('app/Button')).rejects.toThrow(
      'requires the snapshot capability',
    );
    expect(loadEntry).not.toHaveBeenCalled();
  });

  it('keeps the selected platform through attempts to replace it', () => {
    const platform: Platform = {
      isBrowser: () => false,
      loadScript: async () => undefined,
      loadEntry: async () => undefined,
    };
    const kernel = new FederationKernel(
      { name: 'platform-binding' },
      { remote, platform },
    );
    expect(
      Reflect.set(kernel, 'platform', { ...platform, isBrowser: () => true }),
    ).toBe(false);
    expect(kernel.platform).toBe(platform);
    expect(kernel.platform).toBe(kernel.capabilities.platform);
    expect(kernel.platform.isBrowser()).toBe(false);
  });

  it('lets plugins attach listeners directly to disabled handlers', () => {
    const listener = rs.fn();
    const kernel = new FederationKernel({
      name: 'disabled-hook-registration',
      plugins: [
        {
          name: 'direct-listeners',
          apply(host) {
            host.remoteHandler.hooks.lifecycle.beforeRegisterRemote.on(
              listener,
            );
            host.sharedHandler.hooks.lifecycle.beforeRegisterShare.on(listener);
            host.snapshotHandler.hooks.lifecycle.beforeLoadRemoteSnapshot.on(
              listener,
            );
          },
        },
      ],
    });
    expect(pluginNames(kernel)).toContain('direct-listeners');
    expect(listener).not.toHaveBeenCalled();
  });

  it('uses explicit capabilities independently of the legacy optimization defines', async () => {
    globalThis.FEDERATION_OPTIMIZE_NO_REMOTE = true;
    globalThis.FEDERATION_OPTIMIZE_NO_SHARED = true;
    globalThis.FEDERATION_OPTIMIZE_NO_SNAPSHOT_PLUGIN = true;
    const entry = {
      init: rs.fn(),
      get: async () => () => 'composed-result',
    };
    const kernel = new FederationKernel(
      {
        name: 'explicit-capabilities',
        remotes: [{ name: 'app', entry: remoteInfo.entry }],
        shared: { react: { version: '18.0.0', lib: () => 'shared-result' } },
      },
      {
        remote,
        shared,
        snapshot,
        platform: {
          isBrowser: () => true,
          loadScript: async () => undefined,
          loadEntry: async () => entry,
        },
      },
    );

    expect(pluginNames(kernel)).toEqual([
      'snapshot-plugin',
      'generate-preload-assets-plugin',
    ]);
    expect(await kernel.loadRemote('app/Button')).toBe('composed-result');
    expect(kernel.loadShareSync<string>('react')()).toBe('shared-result');
  });

  it('loads a shared fallback entry through the platform without remote', async () => {
    const entry = { init: rs.fn(), get: rs.fn() };
    const platform: Platform = {
      isBrowser: () => true,
      loadScript: async () => undefined,
      loadEntry: rs.fn(async () => entry),
    };
    const kernel = new FederationKernel(
      { name: 'fallback-host' },
      { platform },
    );

    await expect(getRemoteEntry({ origin: kernel, remoteInfo })).resolves.toBe(
      entry,
    );
    expect(platform.loadEntry).toHaveBeenCalledTimes(1);
  });

  it('lets a loadEntry plugin resolve a fallback entry without remote', async () => {
    const container = { init: rs.fn(), get: rs.fn() };
    const kernel = new FederationKernel({
      name: 'fallback-plugin-host',
      plugins: [{ name: 'custom-entry', loadEntry: () => container }],
    });

    await expect(getRemoteEntry({ origin: kernel, remoteInfo })).resolves.toBe(
      container,
    );
  });

  it('ignores remotes a beforeInit plugin injects when remote is not composed', () => {
    const injectRemotes: ModuleFederationRuntimePlugin = {
      name: 'inject-remotes',
      beforeInit(args) {
        args.userOptions.remotes = [{ name: 'app', entry: remoteInfo.entry }];
        return args;
      },
    };

    const kernel = new FederationKernel({
      name: 'host',
      plugins: [injectRemotes],
    });

    expect(kernel.options.remotes).toEqual([]);
  });

  it('registers its share scope under the id it is given', () => {
    const kernel = new FederationKernel(
      { name: 'kernel-share-id', id: 'kernel-share-id:1.0.0' },
      { shared },
    );

    expect(
      CurrentGlobal.__FEDERATION__.__SHARE__['kernel-share-id:1.0.0'],
    ).toBe(kernel.shareScopeMap);
    expect(CurrentGlobal.__FEDERATION__.__SHARE__['kernel-share-id']).toBe(
      undefined,
    );
  });

  it('registers its share scope under an id a beforeInit plugin sets', () => {
    const buildId: ModuleFederationRuntimePlugin = {
      name: 'build-id',
      beforeInit(args) {
        args.userOptions.id ||= 'kernel-plugin-id:1.0.0';
        return args;
      },
    };
    const kernel = new FederationKernel(
      { name: 'kernel-plugin-id', plugins: [buildId] },
      { shared },
    );

    expect(kernel.options.id).toBe('kernel-plugin-id:1.0.0');
    expect(
      CurrentGlobal.__FEDERATION__.__SHARE__['kernel-plugin-id:1.0.0'],
    ).toBe(kernel.shareScopeMap);
    expect(CurrentGlobal.__FEDERATION__.__SHARE__['kernel-plugin-id']).toBe(
      undefined,
    );
  });

  it('rejects a custom remote with an incomplete snapshot service at construction', () => {
    const incomplete = {
      create(host: Parameters<typeof remote.create>[0]) {
        const handlers = remote.create(host);
        return {
          remote: handlers.remote,
          snapshot: { hooks: handlers.snapshot.hooks },
        };
      },
    } as unknown as RemoteCapability;

    expect(
      () =>
        new FederationKernel(
          { name: 'incomplete-snapshot' },
          {
            remote: incomplete,
            platform: {
              isBrowser: () => false,
              loadScript: async () => undefined,
              loadEntry: async () => undefined,
            },
          },
        ),
    ).toThrow(
      'Invalid remote snapshot capability: loadRemoteSnapshotInfo must be a function',
    );
  });

  it('validates a custom remote result before creating sharing or applying plugins', () => {
    const createShared = rs.fn(shared.create);
    const apply = rs.fn();
    const beforeInit = rs.fn((args) => args);
    const incomplete = {
      create(host: Parameters<typeof remote.create>[0]) {
        const handlers = remote.create(host);
        handlers.snapshot.manifestCache =
          {} as typeof handlers.snapshot.manifestCache;
        return handlers;
      },
    } as RemoteCapability;

    expect(
      () =>
        new FederationKernel(
          {
            name: 'invalid-snapshot-cache',
            plugins: [{ name: 'must-not-initialize', apply, beforeInit }],
          },
          { remote: incomplete, shared: { create: createShared } },
        ),
    ).toThrow(
      'Invalid remote snapshot manifestCache capability: delete must be a function',
    );
    expect(createShared).not.toHaveBeenCalled();
    expect(apply).not.toHaveBeenCalled();
    expect(beforeInit).not.toHaveBeenCalled();
  });

  it('validates a custom shared result before applying plugins', () => {
    const apply = rs.fn();
    const beforeInit = rs.fn((args) => args);
    const incomplete = {
      create: () => ({}),
    } as unknown as SharedCapability;

    expect(
      () =>
        new FederationKernel(
          {
            name: 'invalid-shared-handler',
            plugins: [{ name: 'must-not-initialize', apply, beforeInit }],
          },
          { shared: incomplete },
        ),
    ).toThrow('Invalid shared capability: formatShareInfos must be a function');
    expect(apply).not.toHaveBeenCalled();
    expect(beforeInit).not.toHaveBeenCalled();
  });
});

describe('root ModuleFederation', () => {
  afterEach(() => {
    delete globalThis.FEDERATION_OPTIMIZE_NO_REMOTE;
    delete globalThis.FEDERATION_OPTIMIZE_NO_SHARED;
    delete globalThis.FEDERATION_OPTIMIZE_NO_SNAPSHOT_PLUGIN;
    delete globalThis.FEDERATION_BUILD_IDENTIFIER;
  });

  it('composes shared, remote, snapshot and the universal platform', () => {
    const instance = new ModuleFederation({
      name: 'root',
      remotes: [{ name: 'app', entry: remoteInfo.entry }],
      shared: {
        react: { version: '18.0.0', lib: () => ({ root: true }) },
      },
    });

    expect(pluginNames(instance)).toEqual([
      'snapshot-plugin',
      'generate-preload-assets-plugin',
    ]);
    expect(instance.options.remotes.map((r) => r.name)).toEqual(['app']);
    expect(instance.loadShareSync<{ root: boolean }>('react')()).toEqual({
      root: true,
    });
    expect(instance.platform.isBrowser()).toBe(true);
    expect(instance.options.inBrowser).toBe(true);
    expect(instance.capabilities).toEqual({
      remote,
      shared,
      snapshot,
      platform: instance.platform,
    });
    expect(Object.isFrozen(instance.capabilities)).toBe(true);
  });

  it('honors legacy remote and sharing defines at the public root', async () => {
    globalThis.FEDERATION_OPTIMIZE_NO_REMOTE = true;
    globalThis.FEDERATION_OPTIMIZE_NO_SHARED = true;

    const instance = new ModuleFederation({
      name: 'root-defines',
      remotes: [{ name: 'app', entry: remoteInfo.entry }],
      shared: {
        react: { version: '18.0.0', lib: () => ({ root: true }) },
      },
    });

    expect(pluginNames(instance)).toEqual([]);
    expect(instance.options.remotes).toEqual([]);
    expect(instance.capabilities).toEqual({
      remote: undefined,
      shared: undefined,
      snapshot: undefined,
      platform: undefined,
    });
    expect(() => instance.loadShareSync('react')).toThrow(
      'Shared dependency loading is disabled',
    );
    await expect(instance.loadRemote('app/Button')).rejects.toThrow(
      'Remote loading is disabled',
    );
    await expect(
      instance.platform.loadEntry({
        remoteInfo,
        loaderHook: instance.loaderHook,
      }),
    ).rejects.toThrow(PLATFORM_UNAVAILABLE_MESSAGE);
  });

  it('honors the legacy snapshot define without disabling remote or shared capabilities', () => {
    globalThis.FEDERATION_OPTIMIZE_NO_SNAPSHOT_PLUGIN = true;
    const instance = new ModuleFederation({
      name: 'root-no-snapshot',
      remotes: [{ name: 'app', entry: remoteInfo.entry }],
      shared: { react: { version: '18.0.0', lib: () => 'shared-result' } },
    });

    expect(pluginNames(instance)).toEqual([]);
    expect(instance.options.remotes.map((value) => value.name)).toEqual([
      'app',
    ]);
    expect(instance.loadShareSync<string>('react')()).toBe('shared-result');
    expect(instance.capabilities).toEqual({
      remote,
      shared,
      snapshot: undefined,
      platform: instance.platform,
    });
  });

  it('uses the legacy build id for sharing unless the host supplies one', () => {
    globalThis.FEDERATION_BUILD_IDENTIFIER = 'legacy-host:1.0.0';
    const instance = new ModuleFederation({ name: 'legacy-host' });
    expect(instance.options.id).toBe('legacy-host:1.0.0');
    expect(CurrentGlobal.__FEDERATION__.__SHARE__['legacy-host:1.0.0']).toBe(
      instance.shareScopeMap,
    );
    const other = new ModuleFederation({ name: 'other', id: 'explicit' });
    expect(other.options.id).toBe('explicit');
    expect(CurrentGlobal.__FEDERATION__.__SHARE__['explicit']).toBe(
      other.shareScopeMap,
    );
    expect(Module).toBe(RemoteModule);
  });

  it('keeps the public Module switch for integrations defining flags before loading', async () => {
    const { stdout } = await promisify(execFile)(
      process.execPath,
      [path.join(__dirname, 'fixtures/legacy-root.cjs')],
      { timeout: 10_000 },
    );
    expect(JSON.parse(stdout)).toEqual({ disabledModule: true });
  }, 15_000);

  it('keeps Node full-root preload behavior separate from explicit kernel platforms', async () => {
    const { stdout } = await promisify(execFile)(
      process.execPath,
      [path.join(__dirname, 'fixtures/node-snapshot.cjs')],
      { timeout: 10_000 },
    );
    expect(JSON.parse(stdout)).toEqual({
      fullEntryAssets: 0,
      browserKernelEntryAssets: 1,
      nodeKernelEntryAssets: 0,
    });
  }, 15_000);
});
