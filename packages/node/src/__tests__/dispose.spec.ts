import {
  collectNodeRuntimeGraph,
  destroyNodeInstance,
  destroyNodeInstances,
  getNodeInstanceLifecycle,
} from '../lifecycle';
import { matchesDebugNamespaces } from '../lifecycle/debug';
import { describe, it, expect, rs } from '@rstest/core';
import { ModuleFederation } from './runtimeTestUtils';
import { ModuleFederation as CoreFederation } from '../../../runtime-core/src';
import { nodeRuntimeLifecycle } from '../lifecycle/plugin';
import {
  CurrentGlobal,
  setGlobalFederationInstance,
} from '../../../runtime-core/src/global';

const LAYERED_SHARES = Symbol.for('module-federation.share-scope.layers');

describe('instance disposal', () => {
  it('drains loads, rejects new work and removes owned roots once', async () => {
    const cleanup = rs.fn();
    const host = new ModuleFederation({
      name: 'dispose-host',
      plugins: [{ name: 'cleanup', dispose: cleanup }],
    });
    setGlobalFederationInstance(host);
    let finish!: (value: string) => void;
    rs.spyOn(host.remoteHandler, 'loadRemote').mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const load = host.loadRemote('pending');
    expect(getNodeInstanceLifecycle(host)?.closed).toBe(false);
    const destroyed = destroyNodeInstance(host);
    expect(getNodeInstanceLifecycle(host)?.closed).toBe(true);
    expect(destroyNodeInstance(host)).toBe(destroyed);
    await expect(host.loadRemote('later')).rejects.toThrow('disposed');
    expect(cleanup).not.toHaveBeenCalled();
    finish('loaded');
    await load;
    await destroyed;
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(CurrentGlobal.__FEDERATION__.__INSTANCES__).not.toContain(host);
    expect(host.moduleCache.size).toBe(0);
    expect(host.options.plugins).toEqual([]);
    expect(host.hooks.lifecycle.dispose.listeners.size).toBe(0);
    expect(destroyNodeInstance(host)).toBe(destroyed);
    expect(host).not.toHaveProperty('destroy');
    expect(host).not.toHaveProperty('disposed');
  });

  it('keeps another consumer’s shared factory and removes only its own use', async () => {
    const host = new ModuleFederation({ name: 'dispose-shared' });
    const other = new ModuleFederation({ name: 'dispose-other' });
    const lib = () => ({ retained: true });
    const shared = {
      from: host.name,
      useIn: [host.name, other.name],
      lib,
    } as any;
    other.shareScopeMap.default = { react: { '1': shared } };
    CurrentGlobal.__FEDERATION__.__SHARE__.other = other.shareScopeMap;
    setGlobalFederationInstance(host);
    setGlobalFederationInstance(other);
    await destroyNodeInstance(host);
    expect(other.shareScopeMap.default.react['1'].lib).toBe(lib);
    expect(shared.useIn).toEqual([other.name]);
    expect(CurrentGlobal.__FEDERATION__.__INSTANCES__).toContain(other);
    await destroyNodeInstance(other);
  });

  it('removes loaded regular and layered shared records cleanly on disposal', async () => {
    const host = new ModuleFederation({ name: 'dispose-settled' });
    const lib = () => ({ value: true });
    const regularShared = {
      from: host.name,
      useIn: [host.name],
      loaded: true,
      loading: Promise.resolve(lib),
      lib,
      get: () => Promise.resolve(lib),
    } as any;
    const layeredShared = {
      from: host.name,
      useIn: [host.name],
      loaded: true,
      lib,
      layer: 'rsc',
    } as any;
    const defaultScope: any = { react: { '1': regularShared } };
    const layeredMap = new Map([
      ['react', new Map([['rsc', { '19.0.0': layeredShared }]])],
    ]);
    Object.defineProperty(defaultScope, LAYERED_SHARES, {
      value: layeredMap,
      configurable: true,
    });
    host.shareScopeMap.default = defaultScope;
    const scope = host.shareScopeMap;
    CurrentGlobal.__FEDERATION__.__SHARE__.settled = scope;
    setGlobalFederationInstance(host);
    await destroyNodeInstance(host);
    expect(scope.default.react).toBeUndefined();
    expect((scope.default as any)[LAYERED_SHARES]).toBeUndefined();
    expect(CurrentGlobal.__FEDERATION__.__SHARE__.settled).toBeUndefined();
  });

  it('collects the runtime graph and retires a batch without sibling false-retention while keeping external singletons', async () => {
    const hostA = new ModuleFederation({
      name: 'batch-host-a',
      remotes: [
        { name: 'batch-provider', entry: 'https://example.test/p1.js' },
      ],
    });
    const hostB = new ModuleFederation({
      name: 'batch-host-b',
      remotes: [
        { name: 'batch-provider', entry: 'https://example.test/p1.js' },
      ],
    });
    const externalHost = new ModuleFederation({ name: 'external-live-host' });
    const provider = new CoreFederation({
      name: 'batch-provider',
      id: 'batch-provider:b1',
    });
    const nestedProvider = new CoreFederation({
      name: 'nested-provider',
      id: 'nested-provider:n1',
    });
    for (const ins of [hostA, hostB, externalHost, provider, nestedProvider]) {
      setGlobalFederationInstance(ins);
    }

    const containerClear = rs.fn(() => true);
    const get = rs.fn();
    const clearers: WeakMap<object, (preserveShared: boolean) => boolean> = ((
      globalThis as any
    )[Symbol.for('module-federation.clear-cache.containers')] ||=
      new WeakMap());
    clearers.set(get, containerClear);
    const entryExports = { init() {}, get };
    const remoteInfo = {
      name: 'batch-provider',
      buildVersion: 'b1',
      entry: 'https://example.test/p1.js',
      type: 'global',
      entryGlobalName: 'batch_provider_global',
      shareScope: 'default',
    } as any;
    (globalThis as any).batch_provider_global = entryExports;
    hostA.moduleCache.set('batch-provider', {
      remoteInfo,
      remoteEntryExports: entryExports,
    } as any);
    hostB.moduleCache.set('batch-provider', {
      remoteInfo,
      remoteEntryExports: entryExports,
    } as any);
    provider.moduleCache.set('nested-provider', {
      remoteInfo: {
        name: 'nested-provider',
        buildVersion: 'n1',
        entry: 'https://example.test/n1.js',
        type: 'global',
        entryGlobalName: 'nested_provider_global',
        shareScope: 'default',
      },
      remoteEntryExports: { init() {}, get: rs.fn() },
    } as any);

    const inBatchOnlyShare = {
      from: 'batch-provider',
      useIn: ['batch-provider', 'batch-host-a', 'batch-host-b'],
      loaded: true,
      lib: () => ({ batchOnly: true }),
    } as any;
    const externalSingletonShare = {
      from: 'batch-provider',
      useIn: ['batch-provider', 'batch-host-a', 'external-live-host'],
      loaded: true,
      lib: () => ({ externalAlive: true }),
    } as any;
    provider.shareScopeMap.default = {
      'batch-only-pkg': { '1.0.0': inBatchOnlyShare },
      'shared-singleton': { '1.0.0': externalSingletonShare },
    };
    CurrentGlobal.__FEDERATION__.__SHARE__['batch-provider:b1'] =
      provider.shareScopeMap;

    const graph = collectNodeRuntimeGraph([hostA, hostB]);
    expect(graph).toEqual([hostA, hostB, provider, nestedProvider]);
    expect(graph).not.toContain(externalHost);

    await destroyNodeInstances(graph);

    for (const retired of graph) {
      expect(CurrentGlobal.__FEDERATION__.__INSTANCES__).not.toContain(retired);
    }
    expect(CurrentGlobal.__FEDERATION__.__INSTANCES__).toContain(externalHost);
    expect(
      CurrentGlobal.__FEDERATION__.__SHARE__['batch-provider:b1']?.default?.[
        'batch-only-pkg'
      ],
    ).toBeUndefined();
    expect(externalSingletonShare.useIn).toEqual(['external-live-host']);
    expect(
      CurrentGlobal.__FEDERATION__.__SHARE__['batch-provider:b1']?.default?.[
        'shared-singleton'
      ]?.['1.0.0'],
    ).toBe(externalSingletonShare);

    delete CurrentGlobal.__FEDERATION__.__SHARE__['batch-provider:b1'];
    delete (globalThis as any).batch_provider_global;
    await destroyNodeInstance(externalHost);
  });

  it('runs all cleanup hooks and remains closed when cleanup fails', async () => {
    const host = new ModuleFederation({ name: 'dispose-failure' });
    setGlobalFederationInstance(host);
    const cleanup = rs.fn();
    const fail = () => {
      throw new Error('cleanup failed');
    };
    host.hooks.lifecycle.dispose.on(fail);
    host.hooks.lifecycle.dispose.on(cleanup);
    await expect(destroyNodeInstance(host)).rejects.toMatchObject({
      errors: [expect.objectContaining({ message: 'cleanup failed' })],
    });
    expect(CurrentGlobal.__FEDERATION__.__INSTANCES__).toContain(host);
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(getNodeInstanceLifecycle(host)?.closed).toBe(true);
    expect(() => host.registerRemotes([])).toThrow('disposed');
    host.hooks.lifecycle.dispose.remove(fail);
    await destroyNodeInstance(host);
    expect(CurrentGlobal.__FEDERATION__.__INSTANCES__).not.toContain(host);
  });

  it('requires the Node plugin without closing a plain runtime instance', async () => {
    const host = new CoreFederation({ name: 'unmanaged-host' });
    expect(getNodeInstanceLifecycle(host)).toBeUndefined();
    await expect(destroyNodeInstance(host)).rejects.toThrow(
      'has no Node lifecycle',
    );
    expect(() => host.registerRemotes([])).not.toThrow();
    expect(host).not.toHaveProperty('destroy');
    expect(host).not.toHaveProperty('disposed');
  });

  it('reuses the installed lifecycle when another plugin applies it again', async () => {
    const cleanup = rs.fn();
    const host = new ModuleFederation({
      name: 'repeated-install',
      plugins: [{ name: 'cleanup', dispose: cleanup }],
    });
    const lifecycle = getNodeInstanceLifecycle(host);
    const loadRemote = host.loadRemote;
    const retainedProviders = (host as any).retainedProviders;
    expect(nodeRuntimeLifecycle().apply!(host)).toBeUndefined();
    expect(getNodeInstanceLifecycle(host)).toBe(lifecycle);
    expect(host.loadRemote).toBe(loadRemote);
    expect((host as any).retainedProviders).toBe(retainedProviders);
    await destroyNodeInstance(host);
    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  it('reads and destroys an instance installed by another module copy', async () => {
    const host = new ModuleFederation({ name: 'separate-module-copies' });
    const lifecycle = getNodeInstanceLifecycle(host);
    rs.resetModules();
    const otherCopy = await import('../lifecycle');
    expect(otherCopy.getNodeInstanceLifecycle).not.toBe(
      getNodeInstanceLifecycle,
    );
    expect(otherCopy.getNodeInstanceLifecycle(host)).toBe(lifecycle);
    const pending = otherCopy.destroyNodeInstance(host);
    expect(destroyNodeInstance(host)).toBe(pending);
    await pending;
    expect(lifecycle?.closed).toBe(true);
  });

  it('keeps a timed-out instance closed and retries only after pending work drains', async () => {
    rs.useFakeTimers();
    try {
      const cleanup = rs.fn();
      const host = new ModuleFederation({
        name: 'drain-timeout',
        plugins: [{ name: 'cleanup', dispose: cleanup }],
      });
      let finish!: (value: string) => void;
      rs.spyOn(host.remoteHandler, 'loadRemote').mockImplementation(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      );
      const load = host.loadRemote('pending');
      const failed = expect(destroyNodeInstance(host)).rejects.toThrow(
        'disposal timed out',
      );
      await rs.advanceTimersByTimeAsync(15000);
      await failed;
      expect(cleanup).not.toHaveBeenCalled();
      expect(getNodeInstanceLifecycle(host)?.closed).toBe(true);
      await expect(host.loadRemote('late')).rejects.toThrow('disposed');
      const retry = destroyNodeInstance(host);
      finish('loaded');
      await load;
      await retry;
      expect(cleanup).toHaveBeenCalledTimes(1);
    } finally {
      rs.useRealTimers();
    }
  });

  describe('retention debug logging', () => {
    const createRetainedPair = (prefix: string, remoteName: string) => {
      const a = new ModuleFederation({
        name: `${prefix}-a`,
        remotes: [{ name: remoteName, entry: 'https://example.test/v1.js' }],
      });
      const b = new ModuleFederation({
        name: `${prefix}-b`,
        remotes: [{ name: remoteName, entry: 'https://example.test/v1.js' }],
      });
      setGlobalFederationInstance(a);
      setGlobalFederationInstance(b);
      const exportsObj = { init: () => {}, get: async () => () => ({}) };
      const remoteInfo = {
        name: remoteName,
        entry: 'https://example.test/v1.js',
        type: 'global',
        entryGlobalName: remoteName.replace(/-/g, '_'),
        shareScope: 'default',
      } as any;
      a.moduleCache.set(remoteName, {
        remoteInfo,
        remoteEntryExports: exportsObj,
      } as any);
      b.moduleCache.set(remoteName, {
        remoteInfo,
        remoteEntryExports: exportsObj,
      } as any);
      return { a, b };
    };

    it.each([
      { label: 'unset', debug: undefined, fedDebug: undefined, silent: true },
      {
        label: 'negated',
        debug: '*,-mf:node:lifecycle',
        fedDebug: undefined,
        silent: true,
      },
      {
        label: 'other namespace',
        debug: 'modern-js:mf-ssr',
        fedDebug: undefined,
        silent: true,
      },
      {
        label: 'enabled with sibling negation',
        debug: 'mf:node:lifecycle,-modern-js:mf-ssr',
        fedDebug: undefined,
        silent: false,
      },
    ])(
      'controls usedElsewhere debug output ($label)',
      async ({ debug, fedDebug, silent }) => {
        const prevFed = process.env.FEDERATION_DEBUG;
        const prevDbg = process.env.DEBUG;
        const debugSpy = rs
          .spyOn(console, 'debug')
          .mockImplementation(() => {});
        try {
          if (debug === undefined) delete process.env.DEBUG;
          else process.env.DEBUG = debug;
          if (fedDebug === undefined) delete process.env.FEDERATION_DEBUG;
          else process.env.FEDERATION_DEBUG = fedDebug;

          const { a, b } = createRetainedPair('dbg', 'shared-remote');
          await a.removeRemote('shared-remote');
          if (silent) {
            expect(debugSpy).not.toHaveBeenCalled();
          } else {
            const messages = debugSpy.mock.calls.map((args) => args.join(' '));
            expect(
              messages.some(
                (msg) =>
                  msg.includes('[MF Node Lifecycle]') &&
                  msg.includes('remote=shared-remote') &&
                  msg.includes('reason=usedElsewhere') &&
                  msg.includes('holders=dbg-b') &&
                  !msg.includes('Stack trace:'),
              ),
            ).toBe(true);
          }
          await destroyNodeInstance(a);
          await destroyNodeInstance(b);
        } finally {
          if (prevFed === undefined) delete process.env.FEDERATION_DEBUG;
          else process.env.FEDERATION_DEBUG = prevFed;
          if (prevDbg === undefined) delete process.env.DEBUG;
          else process.env.DEBUG = prevDbg;
          debugSpy.mockRestore();
        }
      },
    );

    it.each([true, false])(
      'logs preserveShared retention details (withProvider=%s)',
      async (withProvider) => {
        const prevFed = process.env.FEDERATION_DEBUG;
        const prevDbg = process.env.DEBUG;
        const debugSpy = rs
          .spyOn(console, 'debug')
          .mockImplementation(() => {});
        try {
          if (withProvider) {
            process.env.DEBUG = 'mf:node:lifecycle';
            delete process.env.FEDERATION_DEBUG;
          } else {
            delete process.env.DEBUG;
            process.env.FEDERATION_DEBUG = '1';
          }
          const remoteName = withProvider ? 'provider-remote' : 'bare-remote';
          const shareKey = withProvider ? 'provider-remote:b1' : 'bare-remote';
          const host = new ModuleFederation({
            name: 'host-preserve',
            remotes: [
              { name: remoteName, entry: 'https://example.test/p1.js' },
            ],
          });
          setGlobalFederationInstance(host);
          const provider = withProvider
            ? new ModuleFederation({ name: remoteName, id: shareKey })
            : undefined;
          if (provider) setGlobalFederationInstance(provider);

          const scopes = {
            default: {
              react: {
                '19.0.0': {
                  from: remoteName,
                  useIn: [remoteName, 'host-preserve'],
                  loaded: true,
                  lib: () => ({}),
                } as any,
              },
              ...(withProvider
                ? {
                    'react-dom': {
                      '19.0.0': {
                        from: remoteName,
                        useIn: [remoteName],
                        loading: Promise.resolve(),
                        loaded: false,
                      } as any,
                    },
                  }
                : {}),
            },
          };
          if (provider) provider.shareScopeMap = scopes;
          CurrentGlobal.__FEDERATION__.__SHARE__[shareKey] = scopes;
          host.moduleCache.set(remoteName, {
            remoteInfo: {
              name: remoteName,
              ...(withProvider ? { buildVersion: 'b1' } : {}),
              entry: 'https://example.test/p1.js',
              type: 'global',
              entryGlobalName: remoteName.replace(/-/g, '_'),
              shareScope: 'default',
            },
            remoteEntryExports: { init: () => {}, get: async () => () => ({}) },
          } as any);

          await host.removeRemote(remoteName);
          const messages = debugSpy.mock.calls.map((args) => args.join(' '));
          expect(
            messages.some(
              (msg) =>
                msg.includes('[MF Node Lifecycle]') &&
                msg.includes(`remote=${remoteName}`) &&
                msg.includes('provider=') === withProvider &&
                msg.includes('reason=preserveShared') &&
                msg.includes('react@19.0.0(useIn=host-preserve)') &&
                (!withProvider || msg.includes('react-dom@19.0.0(loading)')),
            ),
          ).toBe(true);
          delete CurrentGlobal.__FEDERATION__.__SHARE__[shareKey];
          await destroyNodeInstance(host);
        } finally {
          if (prevFed === undefined) delete process.env.FEDERATION_DEBUG;
          else process.env.FEDERATION_DEBUG = prevFed;
          if (prevDbg === undefined) delete process.env.DEBUG;
          else process.env.DEBUG = prevDbg;
          debugSpy.mockRestore();
        }
      },
    );

    it('matches independent per-namespace negation patterns', () => {
      expect(
        matchesDebugNamespaces('mf:node:lifecycle,-modern-js:mf-ssr', [
          'mf:node:lifecycle',
          'modern-js:mf-ssr',
        ]),
      ).toBe(true);
      expect(
        matchesDebugNamespaces('*,-mf:node:lifecycle', ['mf:node:lifecycle']),
      ).toBe(false);
    });
  });
});
