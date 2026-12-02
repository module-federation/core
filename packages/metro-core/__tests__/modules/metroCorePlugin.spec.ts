import { readFileSync } from 'node:fs';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, rs } from '@rstest/core';
import ts from 'typescript';

const compiled = ts.transpileModule(
  readFileSync(path.resolve('src/modules/metroCorePlugin.ts'), 'utf8'),
  {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2021,
    },
  },
).outputText;

function createPlugin(
  global: Record<string, any>,
  name: string,
  loader: (url: string) => Promise<void>,
  dev = true,
) {
  const module = { exports: {} as { default: () => any } };
  global[`${name}__loadBundleAsync`] = loader;
  runInNewContext(compiled, {
    globalThis: global,
    // Each compiled bundle has its own prefix even after another entry runs.
    __METRO_GLOBAL_PREFIX__: name,
    __DEV__: dev,
    URLSearchParams,
    module,
    exports: module.exports,
    require: () => ({ Platform: { OS: 'ios' } }),
  });
  return module.exports.default();
}

function remote(name: string) {
  return {
    name: `alias-for-${name}`,
    entryGlobalName: name,
    entry: `http://${name}:8082/entry.bundle`,
  };
}

describe('Metro remote Refresh ownership', () => {
  it('records the real host before evaluation and inherits it for nested remotes', async () => {
    const native: Record<string, any> = { host: {} };
    const global = {
      __FEDERATION__: { __NATIVE__: native },
      __METRO_GLOBAL_PREFIX__: 'unrelated-remote',
    };
    const exports = { get: rs.fn(), init: rs.fn() };
    const hostPlugin = createPlugin(global, 'host', async () => {
      expect(native.remote.refreshProvider).toBe('host');
      native.remote.exports = exports;
    });
    expect(
      await hostPlugin.loadEntry({
        origin: { name: 'host' },
        remoteInfo: remote('remote'),
      }),
    ).toBe(exports);

    const nestedPlugin = createPlugin(global, 'remote', async () => {
      expect(native.nested.refreshProvider).toBe('host');
      native.nested.exports = exports;
    });
    await nestedPlugin.loadEntry({
      origin: { name: 'remote' },
      remoteInfo: remote('nested'),
    });

    expect(native['alias-for-remote']).toBeUndefined();
    expect(native['alias-for-nested']).toBeUndefined();
  });

  it('keeps ownership separate when entries from two hosts finish out of order', async () => {
    const native: Record<string, any> = { firstHost: {}, secondHost: {} };
    const global = { __FEDERATION__: { __NATIVE__: native } };
    let finishFirst!: () => void;
    const firstPlugin = createPlugin(
      global,
      'firstHost',
      () =>
        new Promise<void>((resolve) => {
          finishFirst = resolve;
        }),
    );
    const secondPlugin = createPlugin(global, 'secondHost', async () => {
      native.secondRemote.exports = {};
    });

    const first = firstPlugin.loadEntry({
      origin: { name: 'firstHost' },
      remoteInfo: remote('firstRemote'),
    });
    await secondPlugin.loadEntry({
      origin: { name: 'secondHost' },
      remoteInfo: remote('secondRemote'),
    });
    native.firstRemote.exports = {};
    finishFirst();
    await first;

    expect(native.firstRemote.refreshProvider).toBe('firstHost');
    expect(native.secondRemote.refreshProvider).toBe('secondHost');
  });

  it('does not count pending metadata as registration after rejection or on retry', async () => {
    const native: Record<string, any> = { host: {} };
    const global = { __FEDERATION__: { __NATIVE__: native } };
    const exports = { get: rs.fn(), init: rs.fn() };
    const loader = rs
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(undefined)
      .mockImplementationOnce(async () => {
        native.remote.exports = exports;
      });
    const plugin = createPlugin(global, 'host', loader);
    const args = { origin: { name: 'host' }, remoteInfo: remote('remote') };

    await expect(plugin.loadEntry(args)).rejects.toThrow('offline');
    expect(native.remote).toEqual({});
    await expect(plugin.loadEntry(args)).rejects.toThrow('failed to register');
    expect(await plugin.loadEntry(args)).toBe(exports);
    expect(native.remote.refreshProvider).toBe('host');
  });

  it('lets another host own an entry after an acquisition failed to register it', async () => {
    const native: Record<string, any> = { firstHost: {}, secondHost: {} };
    const global = { __FEDERATION__: { __NATIVE__: native } };
    const firstPlugin = createPlugin(global, 'firstHost', async () => {
      throw new Error('offline');
    });
    await expect(
      firstPlugin.loadEntry({
        origin: { name: 'firstHost' },
        remoteInfo: remote('remote'),
      }),
    ).rejects.toThrow('offline');

    const secondPlugin = createPlugin(global, 'secondHost', async () => {
      expect(native.remote.refreshProvider).toBe('secondHost');
      native.remote.exports = { get: rs.fn(), init: rs.fn() };
    });
    await secondPlugin.loadEntry({
      origin: { name: 'secondHost' },
      remoteInfo: remote('remote'),
    });
    expect(native.remote.refreshProvider).toBe('secondHost');
  });

  it('does not discard an owner after another acquisition registered the entry', async () => {
    const native: Record<string, any> = { host: {} };
    const global = { __FEDERATION__: { __NATIVE__: native } };
    let failFirst!: (error: Error) => void;
    const loader = rs
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<void>((_, reject) => {
            failFirst = reject;
          }),
      )
      .mockImplementationOnce(async () => {
        native.remote.exports = { get: rs.fn(), init: rs.fn() };
      });
    const plugin = createPlugin(global, 'host', loader);
    const args = { origin: { name: 'host' }, remoteInfo: remote('remote') };
    const first = plugin.loadEntry(args);
    await plugin.loadEntry(args);
    failFirst(new Error('offline'));
    await expect(first).rejects.toThrow('offline');
    expect(native.remote.refreshProvider).toBe('host');
  });

  it('hands ownership to a pending alias when the earlier acquisition fails', async () => {
    const native: Record<string, any> = { firstHost: {}, secondHost: {} };
    const global = { __FEDERATION__: { __NATIVE__: native } };
    let failFirst!: (error: Error) => void;
    let finishSecond!: () => void;
    const firstPlugin = createPlugin(
      global,
      'firstHost',
      () =>
        new Promise<void>((_, reject) => {
          failFirst = reject;
        }),
    );
    const secondPlugin = createPlugin(
      global,
      'secondHost',
      () =>
        new Promise<void>((resolve) => {
          finishSecond = resolve;
        }),
    );
    const first = firstPlugin.loadEntry({
      origin: { name: 'firstHost' },
      remoteInfo: { ...remote('remote'), name: 'first-alias' },
    });
    const second = secondPlugin.loadEntry({
      origin: { name: 'secondHost' },
      remoteInfo: { ...remote('remote'), name: 'second-alias' },
    });

    expect(native.remote.refreshProvider).toBe('firstHost');
    failFirst(new Error('offline'));
    await expect(first).rejects.toThrow('offline');
    expect(native.remote.refreshProvider).toBe('secondHost');
    native.remote.exports = { get: rs.fn(), init: rs.fn() };
    finishSecond();
    await second;
    expect(native.remote.refreshProvider).toBe('secondHost');
    expect(native.remote.refreshLoads).toBeUndefined();
  });

  it.each(['rejects', 'resolves'])(
    'keeps the successful alias owner when an earlier acquisition %s',
    async (outcome) => {
      const native: Record<string, any> = { firstHost: {}, secondHost: {} };
      const global = { __FEDERATION__: { __NATIVE__: native } };
      let failFirst!: (error: Error) => void;
      let finishFirst!: () => void;
      const firstPlugin = createPlugin(
        global,
        'firstHost',
        () =>
          new Promise<void>((resolve, reject) => {
            finishFirst = resolve;
            failFirst = reject;
          }),
      );
      const first = firstPlugin.loadEntry({
        origin: { name: 'firstHost' },
        remoteInfo: { ...remote('remote'), name: 'first-alias' },
      });
      const secondPlugin = createPlugin(global, 'secondHost', async () => {
        native.remote.exports = { get: rs.fn(), init: rs.fn() };
      });
      await secondPlugin.loadEntry({
        origin: { name: 'secondHost' },
        remoteInfo: { ...remote('remote'), name: 'second-alias' },
      });
      expect(native.remote.refreshProvider).toBe('secondHost');
      if (outcome === 'rejects') {
        failFirst(new Error('offline'));
        await expect(first).rejects.toThrow('offline');
      } else {
        finishFirst();
        await first;
      }
      expect(native.remote.refreshProvider).toBe('secondHost');
      expect(native.remote.refreshLoads).toBeUndefined();
    },
  );

  it('leaves production entries without Refresh metadata', async () => {
    const native: Record<string, any> = { host: {} };
    const global = { __FEDERATION__: { __NATIVE__: native } };
    const plugin = createPlugin(
      global,
      'host',
      async (url) => {
        expect(url).toBe(remote('remote').entry);
        expect(native.remote).toBeUndefined();
        native.remote = { exports: {} };
      },
      false,
    );

    await plugin.loadEntry({
      origin: { name: 'host' },
      remoteInfo: remote('remote'),
    });
    expect(native.remote.refreshProvider).toBeUndefined();
  });
});
