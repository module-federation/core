import { describe, expect, it, rs } from '@rstest/core';
import { ModuleFederation } from '../src/core';
import type { Shared, ShareStrategy } from '../src/type';

const policies = [
  { strategy: 'version-first', treeShaken: false },
  { strategy: 'loaded-first', treeShaken: false },
  { strategy: 'version-first', treeShaken: true },
  { strategy: 'loaded-first', treeShaken: true },
] satisfies Array<{ strategy: ShareStrategy; treeShaken: boolean }>;

describe.each(policies)(
  'missing shared getter: $strategy, treeShaken=$treeShaken',
  ({ strategy, treeShaken }) => {
    it('returns a miss for the selected record without publishing an acquisition', async () => {
      const localGet = rs.fn(async () => () => 'local');
      const errorLoadShare = rs.fn();
      const afterLoadShare = rs.fn();
      const selected: Shared[] = [];
      const selectedTreeShaking: boolean[] = [];
      const host = new ModuleFederation({
        name: 'missing-getter-host',
        shareStrategy: strategy,
        remotes: [],
        shared: {
          pkg: {
            version: '1.0.0',
            get: localGet,
            shareConfig: { requiredVersion: '^1.0.0', singleton: false },
            treeShaking: treeShaken
              ? { mode: 'runtime-infer', get: localGet }
              : undefined,
          },
        },
        plugins: [
          {
            name: 'observe-missing-getter',
            errorLoadShare,
            afterLoadShare,
            resolveShare(args) {
              const resolve = args.resolver;
              args.resolver = () => {
                const result = resolve();
                if (result) {
                  selected.push(result.shared);
                  selectedTreeShaking.push(result.useTreesShaking);
                }
                return result;
              };
              return args;
            },
          },
        ],
      });
      const provider = {
        version: '1.1.0',
        from: 'provider-without-getter',
        scope: ['default'],
        get: treeShaken ? localGet : undefined,
        shareConfig: { requiredVersion: '^1.0.0', singleton: false },
        treeShaking: treeShaken ? { mode: 'runtime-infer' } : undefined,
      } as Shared;
      host.shareScopeMap.default.pkg['1.1.0'] = provider;
      const target = treeShaken ? provider.treeShaking! : provider;
      const context = { moduleId: 'missing-getter-request' };

      expect(await host.loadShare('pkg', { context })).toBe(false);
      expect(await host.loadShare('pkg', { context })).toBe(false);
      expect(
        await Promise.all([
          host.loadShare('pkg', { context }),
          host.loadShare('pkg', { context }),
        ]),
      ).toEqual([false, false]);
      expect(selected).toEqual([provider, provider, provider, provider]);
      expect(selectedTreeShaking).toEqual([
        treeShaken,
        treeShaken,
        treeShaken,
        treeShaken,
      ]);
      expect(localGet).not.toHaveBeenCalled();
      expect(target.loaded).toBeFalsy();
      expect(target.lib).toBeFalsy();
      expect(target.loading).toBeFalsy();
      expect(afterLoadShare).not.toHaveBeenCalled();
      expect(errorLoadShare).toHaveBeenCalledTimes(4);
      expect(errorLoadShare).toHaveBeenLastCalledWith(
        expect.objectContaining({
          lifecycle: 'loadShare',
          pkgName: 'pkg',
          recovered: true,
          loadContext: context,
        }),
      );

      const factory = () => 'available';
      target.get = rs.fn(async () => factory);
      expect(await host.loadShare('pkg')).toBe(factory);
      expect(target.get).toHaveBeenCalledTimes(1);
      expect(target.lib).toBe(factory);
      expect(target.loaded).toBe(true);
    });
  },
);

it('does not register an undeclared package when no local getter exists', async () => {
  const host = new ModuleFederation({
    name: 'undeclared-share-host',
    remotes: [],
    shared: {},
  });

  expect(await host.loadShare('missing')).toBe(false);
  expect(await host.loadShare('missing')).toBe(false);
  expect(
    await Promise.all([host.loadShare('missing'), host.loadShare('missing')]),
  ).toEqual([false, false]);
  for (const scope of Object.values(host.shareScopeMap)) {
    expect(Object.hasOwn(scope, 'missing')).toBe(false);
  }
});

it.each(['factory', 'pending'] as const)(
  'uses an existing %s even when its getter is absent',
  async (state) => {
    const factory = () => 'existing';
    const get = rs.fn(async () => factory);
    const host = new ModuleFederation({
      name: 'existing-acquisition-host',
      remotes: [],
      shared: { pkg: { version: '1.0.0', get } },
    });
    const provider = host.shareScopeMap.default.pkg['1.0.0'];
    Reflect.deleteProperty(provider, 'get');
    if (state === 'factory') {
      provider.lib = factory;
      provider.loaded = true;
    } else {
      provider.loading = Promise.resolve(factory);
    }

    expect(await host.loadShare('pkg')).toBe(factory);
    expect(get).not.toHaveBeenCalled();
  },
);

it('keeps a rejected getter acquisition cached instead of retrying it', async () => {
  const failure = new Error('getter failed');
  const get = rs.fn(async () => {
    throw failure;
  });
  const host = new ModuleFederation({
    name: 'rejected-getter-host',
    remotes: [],
    shared: { pkg: { version: '1.0.0', get } },
  });

  await expect(host.loadShare('pkg')).rejects.toBe(failure);
  const provider = host.shareScopeMap.default.pkg['1.0.0'];
  const loading = provider.loading;
  await expect(host.loadShare('pkg')).rejects.toBe(failure);
  expect(provider.loading).toBe(loading);
  expect(get).toHaveBeenCalledTimes(1);
  expect(provider.loaded).toBeFalsy();
  expect(provider.lib).toBeFalsy();
});
