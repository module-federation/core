import { describe, expect, it } from '@rstest/core';
import {
  CurrentGlobal,
  resetFederationGlobalInfo,
  type UserOptions,
} from '@module-federation/runtime-core';
import { remote } from '@module-federation/runtime-core/remote';
import { shared } from '@module-federation/runtime-core/shared';
import { web } from '@module-federation/runtime-core/platform/web';
import { registerRemotes } from '../src/api';
import { init as composeInit } from '../src/compose';
import { createInstance, getInstance, init } from '../src';

const initializers = [
  ['public', init],
  [
    'composed',
    (options: UserOptions) =>
      composeInit(options, { remote, shared, platform: web }),
  ],
] as const;

describe('instance lifecycle', () => {
  it.each(initializers)(
    'keeps the %s bundle usable when a shell replaces a same-name remote',
    async (kind, initialize) => {
      const name = 'catalog-' + kind;
      const app = initialize({ name, version: '2.0.0' });
      const shell = createInstance({
        name: 'shell',
        remotes: [{ name, entry: 'https://example.test/v1.js' }],
      });
      shell.initRawContainer(name, 'https://example.test/v1.js', {
        init: () => undefined,
        get: async () => () => 42,
      });
      expect(await shell.loadRemote(name + '/value')).toBe(42);
      shell.registerRemotes([{ name, entry: 'https://example.test/v2.js' }], {
        force: true,
      });
      registerRemotes([
        { name: 'other', entry: 'https://example.test/other.js' },
      ]);
      expect(getInstance()).toBe(app);
      expect(app.options.remotes[0].name).toBe('other');
    },
  );

  it.each(initializers)(
    'preserves the %s default selection policy when reusing an instance',
    (kind, initialize) => {
      const name = 'versioned-' + kind;
      const a = initialize({ name, version: '1', remotes: [] });
      const b = initialize({ name, version: '2', remotes: [] });
      expect(initialize({ name, version: '1', remotes: [] })).toBe(a);
      registerRemotes([
        { name: 'catalog', entry: 'https://example.test/entry.js' },
      ]);
      const [active, other] = kind === 'public' ? [b, a] : [a, b];
      expect(getInstance()).toBe(active);
      expect(active.options.remotes[0].name).toBe('catalog');
      expect(other.options.remotes).toEqual([]);
      resetFederationGlobalInfo();
      expect(getInstance()).toBeNull();
      expect(() => registerRemotes([])).toThrow('RUNTIME-009');
    },
  );

  it.each(initializers)(
    'creates a clean %s instance and registers it again',
    (kind, initialize) => {
      const name = `reset-${kind}`;
      const id = `${name}:1.0.0`;
      const oldRemote = {
        name: 'old-remote',
        entry: 'http://localhost:1111/old-remote.js',
      };
      const first = initialize({
        name,
        id,
        remotes: [oldRemote],
        plugins: [{ name: 'old-plugin' }],
        shared: {
          'old-shared': {
            version: '1.0.0',
            lib: () => ({ stale: true }),
          },
        },
      });
      first.initRawContainer(oldRemote.name, oldRemote.entry, {
        init: () => undefined,
        get: async () => () => ({ stale: true }),
      });
      expect(first.moduleCache.has(oldRemote.name)).toBe(true);
      expect(first.options.shared).toHaveProperty('old-shared');

      resetFederationGlobalInfo();
      const second = initialize({ name, id });

      expect(second).not.toBe(first);
      expect(CurrentGlobal.__FEDERATION__.__INSTANCES__).toEqual([second]);
      expect(CurrentGlobal.__FEDERATION__.__SHARE__[id]).toBe(
        second.shareScopeMap,
      );
      expect(second.options.remotes).toEqual([]);
      expect(second.options.plugins.map((plugin) => plugin.name)).not.toContain(
        'old-plugin',
      );
      expect(second.options.shared).toEqual({});
      expect(second.shareScopeMap).toEqual({});
      expect(second.moduleCache.size).toBe(0);
      expect(getInstance()).toBe(second);
      expect(init({ name, id })).toBe(second);
      expect(composeInit({ name, id }, {})).toBe(second);
    },
  );

  it.each(initializers)(
    'adopts a registered replacement as the %s default',
    (kind, initialize) => {
      const name = `reset-adopt-${kind}`;
      const first = initialize({ name });

      resetFederationGlobalInfo();
      const replacement = createInstance({ name });
      const adopted = initialize({ name });

      expect(adopted).toBe(replacement);
      expect(adopted).not.toBe(first);
      expect(getInstance()).toBe(replacement);
      expect(CurrentGlobal.__FEDERATION__.__INSTANCES__).toEqual([replacement]);
    },
  );
});
