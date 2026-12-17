import { afterEach, describe, expect, it, rs } from '@rstest/core';
import {
  CurrentGlobal,
  FederationKernel,
} from '@module-federation/runtime-core/kernel';
import { init as composeInit } from '../src/compose';
import { init, registerShared } from '../src/index';
import { remote } from '@module-federation/runtime-core/remote';
import { shared } from '@module-federation/runtime-core/shared';
import { snapshot } from '@module-federation/runtime-core/snapshot';
import { web } from '@module-federation/runtime-core/platform/web';
import { node } from '@module-federation/runtime-core/platform/node';

function registerForeignInstance(name: string) {
  const foreign = new FederationKernel({ name });
  CurrentGlobal.__FEDERATION__.__INSTANCES__.unshift(foreign);
  return foreign;
}

describe('runtime/compose', () => {
  afterEach(() => {
    CurrentGlobal.__FEDERATION__.__DEBUG_CONSTRUCTOR__ = undefined;
  });

  it('constructs FederationKernel even when a debug constructor is set', () => {
    CurrentGlobal.__FEDERATION__.__DEBUG_CONSTRUCTOR__ = class {
      constructor() {
        throw new Error('debug constructor used');
      }
    } as unknown as typeof FederationKernel;

    const host = composeInit({ name: 'compose-debug' }, {});

    expect(host).toBeInstanceOf(FederationKernel);
    expect(host.options.name).toBe('compose-debug');
  });

  it('does not match a page-global instance by a build-id define', () => {
    (
      globalThis as { FEDERATION_BUILD_IDENTIFIER?: string }
    ).FEDERATION_BUILD_IDENTIFIER = 'foreign:1.0.0';
    const foreign = new FederationKernel({
      name: 'foreign-build',
      id: 'foreign:1.0.0',
    });
    CurrentGlobal.__FEDERATION__.__INSTANCES__.unshift(foreign);
    try {
      expect(init({ name: 'own-build' })).not.toBe(foreign);
    } finally {
      delete (globalThis as { FEDERATION_BUILD_IDENTIFIER?: string })
        .FEDERATION_BUILD_IDENTIFIER;
    }
  });

  it('reuses the bundle-local instance before a page-global match', () => {
    const first = composeInit({ name: 'compose-reuse' }, {});
    const foreign = registerForeignInstance('compose-reuse');

    const second = composeInit({ name: 'compose-reuse' }, {});

    expect(second).toBe(first);
    expect(second).not.toBe(foreign);
  });

  it('shares the bundle-local instance with the public init', () => {
    const first = init({ name: 'shared-current' });
    registerForeignInstance('shared-current');

    expect(composeInit({ name: 'shared-current' }, {})).toBe(first);
    expect(init({ name: 'shared-current' })).toBe(first);
  });

  it.each([
    {
      capability: 'remote',
      options: {
        remotes: [{ name: 'shop', entry: 'https://example.test/shop.js' }],
      },
    },
    {
      capability: 'shared',
      options: { shared: { answer: { version: '1.0.0', lib: () => 42 } } },
    },
  ])(
    'rejects public init requiring a missing $capability before mutation',
    ({ capability, options }) => {
      const name = 'public-reuse-' + capability;
      const first = composeInit({ name, version: '1' }, {});
      expect(() =>
        init({
          name,
          version: '1',
          ...options,
          plugins: [{ name: 'must-not-register' }],
        }),
      ).toThrow('required ' + capability + ' capability');
      expect(first.options.plugins).toEqual([]);
      expect(first.options.remotes).toEqual([]);
      expect(first.options.shared).toEqual({});
      expect(init({ name, version: '1', remotes: [], shared: {} })).toBe(first);
    },
  );

  it('rejects adding an unavailable capability before changing the instance', () => {
    const first = composeInit({ name: 'immutable-composition' }, {});

    expect(() =>
      composeInit(
        {
          name: first.name,
          plugins: [{ name: 'must-not-register' }],
          remotes: [{ name: 'app', entry: 'https://example.test/remote.js' }],
        },
        { remote, platform: web },
      ),
    ).toThrow('the requested remote capability is unavailable');
    expect(first.options.plugins).toEqual([]);
    expect(first.options.remotes).toEqual([]);
    expect(composeInit({ name: first.name }, {})).toBe(first);
  });

  it('rejects public share registration when the current instance has no shared capability', () => {
    const first = composeInit({ name: 'public-register-shared' }, {});
    expect(() =>
      registerShared({ answer: { version: '1.0.0', lib: () => 42 } }),
    ).toThrow('Shared dependency loading is disabled');
    expect(first.options.shared).toEqual({});
  });

  it('rejects adding snapshot plugins to an already constructed composition', () => {
    const first = composeInit(
      { name: 'immutable-snapshot' },
      { remote, platform: web },
    );
    expect(() =>
      composeInit({ name: first.name }, { remote, snapshot, platform: web }),
    ).toThrow('the requested snapshot capability is unavailable');
    expect(first.options.plugins).toEqual([]);
  });

  it('rejects a manifest without retaining plugins or partially registering remotes', () => {
    const name = 'public-reuse-without-snapshot';
    const capabilities = { remote, platform: node };
    const first = composeInit({ name }, capabilities);
    const registerRemote = rs.fn();
    const apply = rs.fn(() => ({ registerRemote }));
    const options = {
      name,
      remotes: [
        {
          name: 'shop',
          entry: 'https://example.test/shop.js?fallback=shop.json',
        },
        { name: 'app', entry: 'https://example.test/mf-manifest.json?build=2' },
      ],
      plugins: [{ name: 'temporary-observer', apply }],
    };

    expect(() => init(options)).toThrow('requires the snapshot capability');
    expect(() => composeInit(options, capabilities)).toThrow(
      'requires the snapshot capability',
    );
    expect(apply).toHaveBeenCalledTimes(2);
    expect(first.options.plugins).toEqual([]);
    expect(first.options.remotes).toEqual([]);
    expect(init({ name, remotes: [options.remotes[0]] })).toBe(first);
    expect(first.options.remotes.map(({ name }) => name)).toEqual(['shop']);
    expect(registerRemote).not.toHaveBeenCalled();
  });

  it('accepts compatible subsets and equivalent built-in package copies', () => {
    const first = init({ name: 'compatible-subset' });
    const copiedRemote = {
      id: remote.id,
      create: (host: Parameters<typeof remote.create>[0]) =>
        remote.create(host),
    };
    expect(
      composeInit(
        { name: first.name },
        { remote: copiedRemote, platform: { ...web } },
      ),
    ).toBe(first);
    expect(composeInit({ name: first.name }, { shared })).toBe(first);
    expect(init({ name: first.name })).toBe(first);
  });

  it('rejects a different capability implementation', () => {
    const first = composeInit({ name: 'different-sharing' }, { shared });
    expect(() =>
      composeInit(
        { name: first.name },
        { shared: { ...shared, id: 'custom-shared/1' } },
      ),
    ).toThrow('the requested shared capability has a different implementation');
  });

  it('isolates unnamed custom platforms and accepts explicit evaluator compatibility', () => {
    const platform = { ...web, entryCacheKey: undefined };
    const first = composeInit(
      { name: 'custom-platform' },
      { remote, platform },
    );
    expect(composeInit({ name: first.name }, { remote, platform })).toBe(first);
    expect(() =>
      composeInit({ name: first.name }, { remote, platform: { ...platform } }),
    ).toThrow('the requested platform uses a different evaluator');

    const compatible = { ...platform, entryCacheKey: 'custom-evaluator/1' };
    const second = composeInit(
      { name: 'compatible-platform' },
      { remote, platform: compatible },
    );
    expect(
      composeInit(
        { name: second.name },
        { remote, platform: { ...compatible } },
      ),
    ).toBe(second);
  });

  it('does not infer the composition of an older registered runtime', () => {
    const first = init({ name: 'older-runtime' });
    Reflect.deleteProperty(first, 'capabilities');

    expect(init({ name: first.name })).toBe(first);
    expect(composeInit({ name: first.name }, {})).toBe(first);
    expect(() => composeInit({ name: first.name }, { shared })).toThrow(
      'the requested shared capability is unavailable',
    );
    expect(() => composeInit({ name: first.name }, { platform: web })).toThrow(
      'the existing platform cannot be verified',
    );
  });
});
