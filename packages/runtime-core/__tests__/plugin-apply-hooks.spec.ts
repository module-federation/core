import { describe, expect, it, rs } from '@rstest/core';
import { FederationKernel } from '../src/kernel';
import { remote } from '../src/remote/capability';
import type {
  ModuleFederationRuntimePlugin,
  Platform,
  Remote,
  RuntimePluginHooks,
} from '../src/type';

const scriptEntry = 'https://example.test/app/remoteEntry.js';
const manifest = (name: string): Remote => ({
  name,
  entry: `https://example.test/${name}/mf-manifest.json`,
});

function createPlatform() {
  const loadEntry = rs.fn(async () => ({
    init: rs.fn(),
    get: async () => () => 42,
  }));
  const platform: Platform = {
    isBrowser: () => false,
    loadScript: async () => undefined,
    loadEntry,
  };
  return { platform, loadEntry };
}

function resolverPlugin(viaApply: boolean) {
  const resolved = rs.fn();
  const hooks: RuntimePluginHooks = {
    beforeRegisterRemote(args) {
      resolved(args.remote.name);
      if ('entry' in args.remote) args.remote.entry = scriptEntry;
      return args;
    },
  };
  const apply = rs.fn(() => hooks);
  const plugin: ModuleFederationRuntimePlugin = viaApply
    ? { name: 'resolver', apply }
    : { name: 'resolver', ...hooks };
  return { plugin, apply, resolved };
}

describe('hooks returned by plugin.apply()', () => {
  for (const viaApply of [false, true]) {
    it(`resolve manifests at construction (${viaApply ? 'apply' : 'direct'})`, async () => {
      const { platform, loadEntry } = createPlatform();
      const { plugin, apply, resolved } = resolverPlugin(viaApply);
      const kernel = new FederationKernel(
        { name: 'host', remotes: [manifest('remote')], plugins: [plugin] },
        { remote, platform },
      );

      expect(await kernel.loadRemote('remote/widget')).toBe(42);
      expect(loadEntry).toHaveBeenCalledWith(
        expect.objectContaining({
          remoteInfo: expect.objectContaining({ entry: scriptEntry }),
        }),
      );
      kernel.registerRemotes([manifest('next')]);
      expect(resolved.mock.calls).toEqual([['remote'], ['next']]);
      expect(apply).toHaveBeenCalledTimes(viaApply ? 1 : 0);
    });
  }

  it('resolves manifests passed to initOptions', async () => {
    const { platform } = createPlatform();
    const { plugin, apply, resolved } = resolverPlugin(true);
    const kernel = new FederationKernel({ name: 'host' }, { remote, platform });

    kernel.initOptions({
      name: 'host',
      remotes: [manifest('remote')],
      plugins: [plugin],
    });
    kernel.initOptions({
      name: 'host',
      remotes: [manifest('next')],
      plugins: [plugin],
    });

    expect(await kernel.loadRemote('remote/widget')).toBe(42);
    expect(resolved.mock.calls).toEqual([['remote'], ['next']]);
    expect(apply).toHaveBeenCalledTimes(1);
  });

  it('are removed when the remotes are still rejected', () => {
    const { platform } = createPlatform();
    const registered = rs.fn();
    const apply = rs.fn(() => ({ registerRemote: registered }));
    const kernel = new FederationKernel({ name: 'host' }, { remote, platform });

    expect(() =>
      kernel.initOptions({
        name: 'host',
        remotes: [manifest('remote')],
        plugins: [{ name: 'observer', apply }],
      }),
    ).toThrow('requires the snapshot capability');
    expect(apply).toHaveBeenCalledTimes(1);
    expect(kernel.options.plugins).toEqual([]);
    expect(kernel.options.remotes).toEqual([]);

    kernel.registerRemotes([{ name: 'script', entry: scriptEntry }]);
    expect(registered).not.toHaveBeenCalled();

    kernel.initOptions({
      name: 'host',
      remotes: [{ name: 'other', entry: scriptEntry }],
      plugins: [{ name: 'observer', apply }],
    });
    expect(apply).toHaveBeenCalledTimes(2);
    expect(registered).toHaveBeenCalledTimes(1);
  });

  it('are removed when a returned resolver leaves a manifest', () => {
    const { platform } = createPlatform();
    const seen = rs.fn();
    const apply = rs.fn(() => ({
      beforeRegisterRemote: (args: { remote: Remote }) => {
        seen(args.remote.name);
        return args;
      },
    }));
    const kernel = new FederationKernel({ name: 'host' }, { remote, platform });

    expect(() =>
      kernel.initOptions({
        name: 'host',
        remotes: [manifest('remote')],
        plugins: [{ name: 'noop-resolver', apply }],
      }),
    ).toThrow('requires the snapshot capability');
    expect(seen.mock.calls).toEqual([['remote']]);
    expect(kernel.options.plugins).toEqual([]);

    kernel.registerRemotes([{ name: 'script', entry: scriptEntry }]);
    expect(seen.mock.calls).toEqual([['remote']]);
  });

  it('retains a listener shared with an existing plugin on rollback', () => {
    const { platform } = createPlatform();
    const registered = rs.fn();
    const kernel = new FederationKernel(
      {
        name: 'host',
        plugins: [{ name: 'existing', registerRemote: registered }],
      },
      { remote, platform },
    );
    expect(() =>
      kernel.initOptions({
        name: 'host',
        remotes: [manifest('remote')],
        plugins: [
          { name: 'rejected', apply: () => ({ registerRemote: registered }) },
        ],
      }),
    ).toThrow('requires the snapshot capability');
    kernel.registerRemotes([{ name: 'script', entry: scriptEntry }]);
    expect(registered).toHaveBeenCalledTimes(1);
  });

  it('are removed when another plugin apply() throws', () => {
    const { platform } = createPlatform();
    const registered = rs.fn();
    const kernel = new FederationKernel({ name: 'host' }, { remote, platform });

    expect(() =>
      kernel.initOptions({
        name: 'host',
        plugins: [
          { name: 'first', apply: () => ({ registerRemote: registered }) },
          {
            name: 'second',
            apply: () => {
              throw new Error('apply failed');
            },
          },
        ],
      }),
    ).toThrow('apply failed');

    kernel.registerRemotes([{ name: 'script', entry: scriptEntry }]);
    expect(registered).not.toHaveBeenCalled();
    expect(kernel.options.plugins).toEqual([]);
  });
});
