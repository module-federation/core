import * as legacyRuntime from '@module-federation/runtime-legacy';
import * as publicRuntime from '@module-federation/runtime';
import {
  addGlobalSnapshot,
  resetFederationGlobalInfo,
  setGlobalFederationInstance,
} from '@module-federation/runtime-core';
import { FederationKernel } from '@module-federation/runtime-core/kernel';
import { TreeShakingStatus } from '@module-federation/sdk';
import type { ShareArgs } from '@module-federation/runtime/types';
import { getSharedFallbackGetter } from '../src/getSharedFallbackGetter';
import { createTreeShakingSharePlugin } from '../src/treeShakingSharePlugin';
import type { WebpackRequire } from '../src/types';

afterEach(resetFederationGlobalInfo);

it.each(['full', 're-shaken'] as const)(
  'loads a %s shared entry through an older external runtime',
  async (kind) => {
    const value = { kind };
    const entry = {
      init: jest.fn(async () => undefined),
      get: jest.fn(() => () => value),
    };
    const loadEntry = jest.fn(() => entry);
    // Construct the published class directly so a global debug override cannot
    // silently substitute the new constructor for this compatibility fixture.
    const origin = new legacyRuntime.ModuleFederation({
      name: `legacy-shared-${kind}`,
      plugins: [{ name: 'legacy-entry-loader', loadEntry }],
    });
    expect('platform' in origin).toBe(false);
    const runtime = {
      ...legacyRuntime,
      getRemoteEntry: jest.fn(function (
        this: unknown,
        options: Parameters<typeof legacyRuntime.getRemoteEntry>[0],
      ): ReturnType<typeof legacyRuntime.getRemoteEntry> {
        expect(this).toBe(runtime);
        return legacyRuntime.getRemoteEntry(options);
      }),
    };
    const localGet = jest.fn(() => () => 'local');
    const shared: ShareArgs = {
      version: '1.0.0',
      scope: 'custom',
      get: localGet,
      shareConfig: { requiredVersion: false, layer: 'server' },
      treeShaking: { status: TreeShakingStatus.NO_USE },
    };
    const initOptions = { name: origin.name, shared: { pkg: shared } };
    const webpackRequire = {
      p: '/assets/',
      federation: {
        runtime,
        instance: origin,
        libraryType: 'global',
        initOptions,
        sharedFallback: {
          pkg: [
            [
              'full.js',
              '1.0.0',
              'pkg_full',
              { shareScope: 'custom', layer: 'server' },
            ],
          ],
        },
        bundlerRuntime: { getSharedFallbackGetter },
      },
    } as unknown as WebpackRequire;
    const removeSnapshot = addGlobalSnapshot({
      [origin.name]: {
        shared: [
          {
            sharedName: 'pkg',
            version: '1.0.0',
            shareScope: 'custom',
            layer: 'server',
            treeShakingStatus: TreeShakingStatus.CALCULATED,
            secondarySharedTreeShakingName: 'pkg_secondary',
            secondarySharedTreeShakingEntry: '/secondary.js',
          },
        ],
      },
    } as Parameters<typeof addGlobalSnapshot>[0]);
    try {
      createTreeShakingSharePlugin(webpackRequire).beforeInit!({
        userOptions: initOptions,
        options: { shared: {} },
        origin,
      } as any);

      const getter = kind === 'full' ? shared.get! : shared.treeShaking!.get!;
      expect((await getter())()).toBe(value);
      expect(runtime.getRemoteEntry).toHaveBeenCalledWith({
        origin,
        remoteInfo: {
          name: kind === 'full' ? 'pkg_full' : 'pkg_secondary',
          entry: kind === 'full' ? '/assets/full.js' : '/secondary.js',
          type: 'global',
          entryGlobalName: kind === 'full' ? 'pkg_full' : 'pkg_secondary',
          shareScope: 'default',
        },
      });
      expect(loadEntry).toHaveBeenCalledTimes(1);
      expect(loadEntry).toHaveBeenCalledWith(
        expect.objectContaining({ origin }),
      );
      expect(entry.init).toHaveBeenCalledWith(
        origin,
        webpackRequire.federation.bundlerRuntime,
      );
      expect(localGet).not.toHaveBeenCalled();
      expect('platform' in origin).toBe(false);
    } finally {
      removeSnapshot();
    }
  },
);

it('loads an entry after the public API reuses an older global instance', async () => {
  const entry = { init: jest.fn(), get: jest.fn() };
  const loadEntry = jest.fn(() => entry);
  const origin = new legacyRuntime.ModuleFederation({
    name: 'legacy-global-instance',
    plugins: [{ name: 'legacy-entry-loader', loadEntry }],
  });
  setGlobalFederationInstance(
    origin as unknown as publicRuntime.ModuleFederation,
  );
  expect(publicRuntime.init({ name: origin.name })).toBe(origin);

  await expect(
    publicRuntime.getRemoteEntry({
      origin: publicRuntime.getInstance()!,
      remoteInfo: {
        name: 'legacy-global-entry',
        entry: '/legacy-global.js',
        type: 'global',
        entryGlobalName: 'legacy_global',
        shareScope: 'default',
      },
    }),
  ).resolves.toBe(entry);
  expect(loadEntry).toHaveBeenCalledWith(expect.objectContaining({ origin }));
  expect('platform' in origin).toBe(false);
});

it('keeps an explicit platform authoritative when the namespace has a loader', async () => {
  const failure = new Error('explicit platform rejected the entry');
  const loadEntry = jest.fn(async () => {
    throw failure;
  });
  const origin = new FederationKernel(
    { name: 'explicit-shared-platform' },
    {
      platform: {
        isBrowser: () => false,
        loadScript: async () => undefined,
        loadEntry,
      },
    },
  );
  const legacyLoader = jest.fn();
  const webpackRequire = {
    p: '/',
    federation: {
      instance: origin,
      runtime: { getRemoteEntry: legacyLoader },
      sharedFallback: { pkg: [['explicit.js', '1.0.0', 'explicit']] },
    },
  } as unknown as WebpackRequire;
  const get = getSharedFallbackGetter({
    shareKey: 'pkg',
    version: '1.0.0',
    factory: () => () => 'local',
    webpackRequire,
  });

  await expect(get()).rejects.toBe(failure);
  expect(loadEntry).toHaveBeenCalledTimes(1);
  expect(legacyLoader).not.toHaveBeenCalled();
});
