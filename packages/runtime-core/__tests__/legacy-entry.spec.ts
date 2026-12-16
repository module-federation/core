import { afterEach, describe, expect, it, rs } from '@rstest/core';
import {
  getRemoteEntry,
  helpers,
  Module,
  resetFederationGlobalInfo,
  type ModuleFederation,
} from '../src';
import { getRemoteEntry as getKernelEntry } from '../src/kernel';
import { universal } from '../src/platform/universal';
import { preloadAssets as preloadKernelAssets } from '../src/utils/preload';

const remoteInfo = {
  name: 'legacy-public-entry',
  entry: '/legacy-public-entry.js',
  entryGlobalName: 'legacy_public_entry',
  type: 'global' as const,
  shareScope: 'default',
};

const legacyOrigin = () => {
  const loadEntry = rs.fn(async () => undefined);
  const origin = {
    name: 'legacy-origin',
    remoteHandler: { hooks: { lifecycle: { loadEntry: { emit: loadEntry } } } },
    loaderHook: { lifecycle: {} },
    options: { inBrowser: true },
    moduleCache: new Map(),
  } as unknown as ModuleFederation;
  return { origin, loadEntry };
};

afterEach(() => {
  rs.restoreAllMocks();
  resetFederationGlobalInfo();
});

describe('public entry loader compatibility', () => {
  it('loads for an older instance without adding a platform or requiring newer hooks', async () => {
    const { origin, loadEntry } = legacyOrigin();
    const entry = { init: rs.fn(), get: rs.fn() };
    const loadPlatform = rs
      .spyOn(universal, 'loadEntry')
      .mockResolvedValue(entry);

    await expect(getRemoteEntry({ origin, remoteInfo })).resolves.toBe(entry);

    expect(loadEntry).toHaveBeenCalledWith(expect.objectContaining({ origin }));
    expect(loadPlatform).toHaveBeenCalledTimes(1);
    expect(Object.hasOwn(origin, 'platform')).toBe(false);
  });

  it('loads the public Module through the same legacy evaluator', async () => {
    const { origin } = legacyOrigin();
    const entry = { init: rs.fn(), get: async () => () => 42 };
    const load = rs.spyOn(universal, 'loadEntry').mockResolvedValue(entry);
    const module = new Module({ host: origin, remoteInfo });
    const loaded = await module.getEntry();

    expect((await loaded.get('./answer'))()).toBe(42);
    expect(await getRemoteEntry({ origin, remoteInfo })).toBe(loaded);
    expect(load).toHaveBeenCalledTimes(1);
    expect(Object.hasOwn(origin, 'platform')).toBe(false);
  });

  it('keeps the composed kernel loader strict for the same older instance', async () => {
    const { origin } = legacyOrigin();
    const loadPlatform = rs.spyOn(universal, 'loadEntry');

    await expect(getKernelEntry({ origin, remoteInfo })).rejects.toThrow(
      'Remote entry loading requires an instance platform.',
    );
    expect(loadPlatform).not.toHaveBeenCalled();
  });

  it('does not replace an explicit platform with the universal fallback', async () => {
    const { origin } = legacyOrigin();
    const failure = new Error('explicit evaluator rejected');
    const explicit = rs.fn(async () => {
      throw failure;
    });
    const loadPlatform = rs.spyOn(universal, 'loadEntry');
    origin.platform = {
      ...universal,
      entryCacheKey: undefined,
      loadEntry: explicit,
    };

    await expect(getRemoteEntry({ origin, remoteInfo })).rejects.toBe(failure);
    expect(explicit).toHaveBeenCalledTimes(1);
    expect(loadPlatform).not.toHaveBeenCalled();
  });

  it('preloads an entry for an older instance through the public helper', async () => {
    const { origin } = legacyOrigin();
    const entry = { init: rs.fn(), get: async () => () => 42 };
    const load = rs.spyOn(universal, 'loadEntry').mockResolvedValue(entry);
    const assets = {
      cssAssets: [],
      jsAssetsWithoutEntry: [],
      entryAssets: [
        {
          name: remoteInfo.name,
          url: remoteInfo.entry,
          moduleInfo: remoteInfo,
        },
      ],
    };

    const [result] = await helpers.utils.preloadAssets(
      remoteInfo,
      origin,
      assets,
    );

    expect(result).toMatchObject({ status: 'success', error: undefined });
    expect(load).toHaveBeenCalledTimes(1);
    expect(await getRemoteEntry({ origin, remoteInfo })).toBe(entry);
    expect(load).toHaveBeenCalledTimes(1);
    expect(Object.hasOwn(origin, 'platform')).toBe(false);

    const strictOrigin = legacyOrigin().origin;
    const [strict] = await preloadKernelAssets(
      { ...remoteInfo, name: 'legacy-strict-preload' },
      strictOrigin,
      {
        ...assets,
        entryAssets: [
          {
            name: 'legacy-strict-preload',
            url: remoteInfo.entry,
            moduleInfo: { ...remoteInfo, name: 'legacy-strict-preload' },
          },
        ],
      },
    );
    expect(strict.status).toBe('error');
    expect(String(strict.error)).toContain(
      'Remote entry loading requires an instance platform.',
    );
    expect(load).toHaveBeenCalledTimes(1);
  });
});
