import { afterEach, describe, expect, it } from '@rstest/core';
import {
  CurrentGlobal,
  FederationKernel,
  type Capabilities,
  type UserOptions,
} from '@module-federation/runtime-core/kernel';
import {
  Global,
  setGlobalFederationConstructor,
} from '@module-federation/runtime-core';
import { remote } from '@module-federation/runtime-core/remote';
import { shared } from '@module-federation/runtime-core/shared';
import { snapshot } from '@module-federation/runtime-core/snapshot';
import { web } from '@module-federation/runtime-core/platform/web';
import { node } from '@module-federation/runtime-core/platform/node';
import { createInstance, init } from '../src';
import { init as composeInit } from '../src/compose';

const globals = globalThis as typeof globalThis & Record<string, unknown>;
const providerGlobal = Global as typeof Global & {
  _FEDERATION_RUNTIME_CORE?: unknown;
  _FEDERATION_RUNTIME_CORE_FROM?: unknown;
};
const full = { remote, shared, snapshot, platform: web };

function provide(capabilities: Capabilities, legacy = false) {
  class Provider extends FederationKernel {
    constructor(options: UserOptions) {
      super(options, capabilities);
      if (legacy) Reflect.deleteProperty(this, 'capabilities');
    }
  }
  providerGlobal._FEDERATION_RUNTIME_CORE = { ModuleFederation: Provider };
  setGlobalFederationConstructor(Provider, true);
  return Provider;
}

describe('explicit external runtime provider compatibility', () => {
  afterEach(() => {
    delete providerGlobal._FEDERATION_RUNTIME_CORE;
    delete providerGlobal._FEDERATION_RUNTIME_CORE_FROM;
    for (const key of [
      'FEDERATION_OPTIMIZE_NO_REMOTE',
      'FEDERATION_OPTIMIZE_NO_SHARED',
      'FEDERATION_OPTIMIZE_NO_SNAPSHOT_PLUGIN',
      'ENV_TARGET',
    ])
      delete globals[key];
    CurrentGlobal.__FEDERATION__.__DEBUG_CONSTRUCTOR__ = undefined;
  });

  it.each(['remote', 'shared', 'snapshot'] as const)(
    'rejects a provider missing %s before registering a new consumer',
    (name) => {
      provide({ ...full, [name]: undefined });
      expect(() =>
        createInstance({ name: `external-missing-${name}` }),
      ).toThrow(
        `external runtime provider does not provide the required ${name} capability`,
      );
      expect(CurrentGlobal.__FEDERATION__.__INSTANCES__).toEqual([]);
      expect(Global.__FEDERATION__.__SHARE__).toEqual({});
    },
  );

  it('cleans only its rejected registration after a hook selects the final id', () => {
    provide({ ...full, remote: undefined });
    const previous = {};
    Global.__FEDERATION__.__SHARE__.existing = previous;
    expect(() =>
      createInstance({
        name: 'external-rejected-hook',
        plugins: [
          {
            name: 'select-final-id',
            beforeInit(args) {
              args.userOptions.id = 'final-id';
              Global.__FEDERATION__.__SHARE__['hook-owned'] = previous;
              return args;
            },
          },
        ],
      }),
    ).toThrow('required remote capability');
    expect(Global.__FEDERATION__.__SHARE__).toEqual({
      existing: previous,
      'hook-owned': previous,
    });
  });

  it('preserves a preexisting share registration with the rejected id', () => {
    provide({ ...full, snapshot: undefined });
    const previous = {};
    Global.__FEDERATION__.__SHARE__.existing = previous;
    expect(() =>
      createInstance({ name: 'external-rejected-existing', id: 'existing' }),
    ).toThrow('required snapshot capability');
    expect(Global.__FEDERATION__.__SHARE__.existing).toBe(previous);
  });

  it('cleans its original map key when a later init hook changes the id', () => {
    provide({ ...full, snapshot: undefined });
    expect(() =>
      createInstance({
        name: 'external-late-id',
        id: 'original-id',
        plugins: [
          {
            name: 'change-id-after-sharing-init',
            init({ options }) {
              options.id = 'later-id';
            },
          },
        ],
      }),
    ).toThrow('required snapshot capability');
    expect(Global.__FEDERATION__.__SHARE__).toEqual({});
  });

  it('preserves a nested registered owner of the same map', () => {
    provide({ ...full, snapshot: undefined });
    let nested: FederationKernel | undefined;
    expect(() =>
      createInstance({
        name: 'external-nested',
        id: 'rejected-id',
        plugins: [
          {
            name: 'register-nested-owner',
            init({ origin }) {
              nested = composeInit(
                { name: 'nested-owner' },
                {
                  ...full,
                  shared: {
                    create(host) {
                      const handler = shared.create(host);
                      handler.shareScopeMap = origin.shareScopeMap;
                      return handler;
                    },
                  },
                },
              );
            },
          },
        ],
      }),
    ).toThrow('required snapshot capability');
    expect(Global.__FEDERATION__.__SHARE__).toEqual({
      'nested-owner': nested!.shareScopeMap,
    });
    expect(CurrentGlobal.__FEDERATION__.__INSTANCES__).toEqual([nested]);
  });

  it('validates reuse before changing options or registering plugins', () => {
    provide({ ...full, shared: undefined });
    globals.FEDERATION_OPTIMIZE_NO_SHARED = true;
    const first = init({ name: 'external-reuse' });
    globals.FEDERATION_OPTIMIZE_NO_SHARED = false;
    expect(() =>
      init({ name: first.name, plugins: [{ name: 'must-not-register' }] }),
    ).toThrow('required shared capability');
    expect(first.options.plugins.map((plugin) => plugin.name)).not.toContain(
      'must-not-register',
    );
    expect(CurrentGlobal.__FEDERATION__.__INSTANCES__).toEqual([first]);
  });

  it('uses consumer defines to accept an explicitly requested subset', () => {
    provide({ shared, platform: web });
    globals.FEDERATION_OPTIMIZE_NO_REMOTE = true;
    const instance = createInstance({
      name: 'external-subset',
      shared: { answer: { version: '1.0.0', lib: () => 42 } },
    });
    expect(instance.loadShareSync('answer')()).toBe(42);
    expect(instance.capabilities.remote).toBeUndefined();
  });

  it('accepts an all-off provider when the consumer requires no capabilities', () => {
    provide({});
    globals.FEDERATION_OPTIMIZE_NO_REMOTE = true;
    globals.FEDERATION_OPTIMIZE_NO_SHARED = true;
    expect(
      createInstance({ name: 'external-all-off' }).capabilities.platform,
    ).toBeUndefined();
  });

  it('accepts a full provider without name/version metadata', () => {
    provide(full);
    expect(providerGlobal._FEDERATION_RUNTIME_CORE_FROM).toBeUndefined();
    const first = init({ name: 'external-full' });
    expect(init({ name: first.name })).toBe(first);
  });

  it('preserves legacy providers without capability metadata', () => {
    provide(full, true);
    const first = init({
      name: 'external-legacy',
      shared: { answer: { version: '1.0.0', lib: () => 42 } },
    });
    expect(first.capabilities).toBeUndefined();
    expect(first.loadShareSync('answer')()).toBe(42);
    expect(init({ name: first.name })).toBe(first);
  });

  it.each([
    ['web', node],
    ['node', web],
  ] as const)(
    'rejects an explicit %s target with an incompatible provider platform',
    (target, platform) => {
      provide({ ...full, platform });
      globals.ENV_TARGET = target;
      expect(() => createInstance({ name: `external-${target}` })).toThrow(
        `platform incompatible with consumer target "${target}"`,
      );
      expect(CurrentGlobal.__FEDERATION__.__INSTANCES__).toEqual([]);
    },
  );

  it('preserves a compatible custom evaluator and does not infer an omitted target', () => {
    const platform = { ...web, entryCacheKey: 'provider-custom/1' };
    provide({ ...full, platform });
    globals.ENV_TARGET = 'web';
    expect(createInstance({ name: 'external-custom' }).platform).toBe(platform);
    delete globals.ENV_TARGET;
    provide({ ...full, platform: node });
    expect(createInstance({ name: 'external-authoritative' }).platform).toBe(
      node,
    );
  });

  it('does not apply provider requirements to unrelated public/composed instance reuse', () => {
    const composed = composeInit({ name: 'ordinary-composed' }, {});
    provide(full);
    expect(init({ name: composed.name })).toBe(composed);
  });
});
