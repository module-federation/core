import { describe, expect, it } from '@rstest/core';
import { getRegisteredShare } from '../src/utils/share';
import type { ShareScopeMap, Shared } from '../src/type';

const noopResolveHook: any = {
  emit: (params: any) => params,
};

function makeShared(version: string, overrides: Partial<Shared> = {}): Shared {
  return {
    version,
    from: `provider-${version}`,
    deps: [],
    useIn: [],
    scope: ['default'],
    loading: null,
    get: () => Promise.resolve(() => ({ version })),
    strategy: 'version-first',
    shareConfig: {
      singleton: false,
      requiredVersion: `^${version}`,
      strictVersion: false,
      eager: false,
    },
    ...overrides,
  };
}

describe('shared version selection consistency', () => {
  it('selects an already-loaded singleton version regardless of registration key order under version-first', () => {
    const loadedV1 = makeShared('1.0.0', {
      loaded: true,
      lib: () => ({ version: '1.0.0' }),
    });
    const unloadedV2 = makeShared('2.0.0');

    const consumer = makeShared('2.0.0', {
      from: 'consumer',
      strategy: 'version-first',
      shareConfig: {
        singleton: true,
        requiredVersion: '*',
        strictVersion: false,
        eager: false,
      },
    });

    const scopeLowThenHigh: ShareScopeMap = {
      default: {
        react: {
          '1.0.0': loadedV1,
          '2.0.0': unloadedV2,
        },
      },
    };
    const scopeHighThenLow: ShareScopeMap = {
      default: {
        react: {
          '2.0.0': unloadedV2,
          '1.0.0': loadedV1,
        },
      },
    };

    const res1 = getRegisteredShare(
      scopeLowThenHigh,
      'react',
      consumer,
      noopResolveHook,
    );
    const res2 = getRegisteredShare(
      scopeHighThenLow,
      'react',
      consumer,
      noopResolveHook,
    );

    expect(res1?.shared.version).toBe('1.0.0');
    expect(res2?.shared.version).toBe('1.0.0');
  });

  it('selects the highest satisfying non-singleton version regardless of registration order', () => {
    const consumer = makeShared('1.0.0', {
      from: 'consumer',
      strategy: 'version-first',
      shareConfig: {
        singleton: false,
        requiredVersion: '^1.0.0',
        strictVersion: false,
        eager: false,
      },
    });

    const scopeAscending: ShareScopeMap = {
      default: {
        lodash: {
          '1.0.0': makeShared('1.0.0'),
          '1.5.0': makeShared('1.5.0'),
          '2.0.0': makeShared('2.0.0'),
        },
      },
    };
    const scopeDescending: ShareScopeMap = {
      default: {
        lodash: {
          '2.0.0': makeShared('2.0.0'),
          '1.5.0': makeShared('1.5.0'),
          '1.0.0': makeShared('1.0.0'),
        },
      },
    };

    const resAsc = getRegisteredShare(
      scopeAscending,
      'lodash',
      consumer,
      noopResolveHook,
    );
    const resDesc = getRegisteredShare(
      scopeDescending,
      'lodash',
      consumer,
      noopResolveHook,
    );

    expect(resAsc?.shared.version).toBe('1.5.0');
    expect(resDesc?.shared.version).toBe('1.5.0');
  });

  it('continues checking subsequent scopes when an earlier scope has no satisfying non-singleton version', () => {
    const scopeMap: ShareScopeMap = {
      scopeA: {
        pkg: {
          '1.0.0': makeShared('1.0.0', { scope: ['scopeA'] }),
        },
      },
      scopeB: {
        pkg: {
          '2.1.0': makeShared('2.1.0', { scope: ['scopeB'] }),
        },
      },
    };

    const consumer = makeShared('2.0.0', {
      from: 'consumer',
      scope: ['scopeA', 'scopeB'],
      strategy: 'version-first',
      shareConfig: {
        singleton: false,
        requiredVersion: '^2.0.0',
        strictVersion: false,
        eager: false,
      },
    });

    const res = getRegisteredShare(scopeMap, 'pkg', consumer, noopResolveHook);
    expect(res?.shared.version).toBe('2.1.0');
  });
});
