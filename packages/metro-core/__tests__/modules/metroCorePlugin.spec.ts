import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createContext, runInContext } from 'node:vm';
import { describe, expect, it, rs } from '@rstest/core';
import { createInstance } from '@module-federation/runtime';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const { transformSync } = require('@babel/core');
const federationPlugin = require('../../babel-plugin/index');
const patchRequire = require('../../babel-plugin/patch-require');

const metroRequirePath = require.resolve(
  'metro-runtime/src/polyfills/require.js',
  { paths: [require.resolve('metro')] },
);
const metroRequireSource = readFileSync(metroRequirePath, 'utf8');
const pluginSource = ts.transpileModule(
  readFileSync(path.resolve('src/modules/metroCorePlugin.ts'), 'utf8'),
  {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2021,
    },
  },
).outputText;

// Transform a file the way createBabelTransformer does for bundle `prefix`.
function transform(code: string, filename: string, prefix: string) {
  return transformSync(code, {
    babelrc: false,
    configFile: false,
    filename,
    plugins: [
      [
        federationPlugin,
        { blacklistedPaths: [], remotes: {}, shared: {}, globalPrefix: prefix },
      ],
      patchRequire,
    ],
  }).code as string;
}

function createRefreshAdapter() {
  return {
    register: rs.fn(),
    isLikelyComponentType: (value: unknown) => typeof value === 'function',
    getFamilyByType: () => undefined,
    performReactRefresh: rs.fn(),
    performFullRefresh: rs.fn(),
  };
}

function deferred() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

// One JS realm in which each Metro bundle runs its prelude and its own
// transformed module system, as entry bundles do on device.
function createRealm() {
  const realm: Record<string, any> = createContext({
    __DEV__: true,
    console: { ...console, warn: rs.fn() },
    setTimeout: (callback: () => void) => callback(),
    URLSearchParams,
    __FEDERATION__: { __NATIVE__: {} },
  });
  realm.global = realm;
  // Bundles evaluated by the test's fake loader, keyed by entry URL.
  const bundles = new Map<string, () => void>();

  const runBundle = (prefix: string, init?: () => void) => {
    realm.__METRO_GLOBAL_PREFIX__ = prefix;
    // Metro wraps polyfills in their own function scope.
    runInContext(
      `(function (global) {${transform(
        metroRequireSource,
        metroRequirePath,
        prefix,
      )}\n})(globalThis);`,
      realm,
    );
    init?.();
  };
  const createFederationPlugin = (prefix: string) => {
    const module = { exports: {} as { default: () => any } };
    realm[`${prefix}__loadBundleAsync`] = async (url: string) => {
      bundles.get(url.split('?')[0])?.();
    };
    runInContext(
      `(function (module, exports, require) {${transform(
        pluginSource,
        '/project/metroCorePlugin.js',
        prefix,
      )}\n})`,
      realm,
    )(module, module.exports, () => ({ Platform: { OS: 'ios' } }));
    return module.exports.default();
  };
  const defineComponent = (prefix: string, id: number, name: string) => {
    realm[`${prefix}__d`](
      (
        _global: unknown,
        _require: unknown,
        _a: unknown,
        _b: unknown,
        module: any,
      ) => {
        module.exports = { [name]: () => name };
      },
      id,
      [],
      `${name}.js`,
    );
    realm[`${prefix}__r`](id);
  };
  const editComponent = (prefix: string, id: number, name: string) =>
    realm[`${prefix}__accept`](
      id,
      (
        _global: unknown,
        _require: unknown,
        _a: unknown,
        _b: unknown,
        module: any,
      ) => {
        module.exports = { [name]: () => `${name} edited` };
      },
      [],
      { [id]: [] },
    );
  const remote = (
    name: string,
    register = true,
    entry = `http://${name}:8082/${name}.bundle`,
  ) => {
    bundles.set(entry, () =>
      runBundle(name, () => {
        if (register) realm.__FEDERATION__.__NATIVE__[name] ??= {};
        if (register) realm.__FEDERATION__.__NATIVE__[name].exports = { name };
      }),
    );
    return { name, entryGlobalName: name, entry };
  };

  return {
    realm,
    runBundle,
    createFederationPlugin,
    defineComponent,
    editComponent,
    remote,
  };
}

describe('Metro remote Fast Refresh', () => {
  it('uses the bundle owner when a successful public runtime has another name', async () => {
    const { realm, runBundle, createFederationPlugin, ...app } = createRealm();
    const hostRefresh = createRefreshAdapter();
    runBundle('host', () => {
      realm.host__ReactRefresh = hostRefresh;
    });
    const entry = app.remote('auxiliary');
    const plugin = createFederationPlugin('host');
    const evaluateBundle = realm.host__loadBundleAsync;
    realm.host__loadBundleAsync = async (url: string) => {
      await evaluateBundle(url);
      realm.__FEDERATION__.__NATIVE__.auxiliary.exports = {
        init() {},
        get: async () => () => {
          app.defineComponent('auxiliary', 1, 'Card');
          return realm.auxiliary__r(1);
        },
      };
    };
    const preloader = createInstance({
      name: 'independent-runtime',
      remotes: [{ ...entry, name: 'auxiliaryAlias', type: 'global' }],
      plugins: [plugin],
    });

    const remote = await preloader.loadRemote<{ Card: () => string }>(
      'auxiliaryAlias/Card',
    );
    expect(remote?.Card()).toBe('Card');
    expect(
      hostRefresh.register.mock.calls
        .filter(([type]) => typeof type === 'function')
        .map(([type]) => type()),
    ).toContain('Card');
    app.editComponent('auxiliary', 1, 'Card');
    expect(hostRefresh.performReactRefresh).toHaveBeenCalledTimes(1);
  });

  it('uses the renderer adapter after an auxiliary runtime failed to acquire the entry', async () => {
    const { realm, runBundle, createFederationPlugin, ...app } = createRealm();
    const hostRefresh = createRefreshAdapter();
    runBundle('host', () => {
      realm.__FEDERATION__.__NATIVE__.host = {};
      realm.host__ReactRefresh = hostRefresh;
    });
    const entry = app.remote('recovered');
    const plugin = createFederationPlugin('host');
    const evaluateBundle = realm.host__loadBundleAsync;
    let attempts = 0;
    realm.host__loadBundleAsync = async (url: string) => {
      if (++attempts === 1) throw new Error('offline');
      await evaluateBundle(url);
      realm.__FEDERATION__.__NATIVE__.recovered.exports = {
        init() {},
        get: async () => () => {
          app.defineComponent('recovered', 1, 'Card');
          return realm.recovered__r(1);
        },
      };
    };
    const preloader = createInstance({
      name: 'preloader',
      remotes: [{ ...entry, name: 'failedAlias', type: 'global' }],
      plugins: [plugin],
    });
    const host = createInstance({
      name: 'host',
      remotes: [{ ...entry, name: 'recoveredAlias', type: 'global' }],
      plugins: [plugin],
    });

    await expect(preloader.loadRemote('failedAlias/Card')).rejects.toThrow(
      'offline',
    );
    const remote = await host.loadRemote<{ Card: () => string }>(
      'recoveredAlias/Card',
    );
    expect(remote?.Card()).toBe('Card');
    expect(
      hostRefresh.register.mock.calls
        .filter(([type]) => typeof type === 'function')
        .map(([type]) => type()),
    ).toContain('Card');
    app.editComponent('recovered', 1, 'Card');
    expect(hostRefresh.performReactRefresh).toHaveBeenCalledTimes(1);
  });

  it.each([
    'first fails before second succeeds',
    'second succeeds before first fails',
    'second succeeds before first succeeds',
    'both fail',
  ])('handles overlapping bundle acquisitions when %s', async (order) => {
    const { realm, runBundle, createFederationPlugin, ...app } = createRealm();
    const firstRefresh = createRefreshAdapter();
    const secondRefresh = createRefreshAdapter();
    runBundle('firstHost', () => {
      realm.firstHost__ReactRefresh = firstRefresh;
    });
    runBundle('secondHost', () => {
      realm.secondHost__ReactRefresh = secondRefresh;
    });
    const name = order.replaceAll(' ', '_');
    const firstEntry = app.remote(
      name,
      true,
      `http://first:8082/${name}.bundle`,
    );
    const secondEntry = app.remote(
      name,
      true,
      `http://second:8082/${name}.bundle`,
    );
    const startLoad = async (
      prefix: string,
      entry: typeof firstEntry,
      alias: string,
    ) => {
      const gate = deferred();
      const started = deferred();
      const plugin = createFederationPlugin(prefix);
      const evaluateBundle = realm[`${prefix}__loadBundleAsync`];
      realm[`${prefix}__loadBundleAsync`] = async (url: string) => {
        started.resolve();
        await gate.promise;
        await evaluateBundle(url);
        realm.__FEDERATION__.__NATIVE__[name].exports = {
          init() {},
          get: async () => () => {
            app.defineComponent(name, 1, 'Card');
            return realm[`${name}__r`](1);
          },
        };
      };
      const instance = createInstance({
        name: `${alias}-runtime`,
        remotes: [{ ...entry, name: alias, type: 'global' }],
        plugins: [plugin],
      });
      const settled = instance
        .loadRemote<{ Card: () => string }>(`${alias}/Card`)
        .then(
          (value) => ({ value, error: undefined }),
          (error: Error) => ({ value: undefined, error }),
        );
      await started.promise;
      return { ...gate, settled };
    };
    const first = await startLoad('firstHost', firstEntry, `${name}-first`);
    const second = await startLoad('secondHost', secondEntry, `${name}-second`);

    if (order.startsWith('first') || order === 'both fail') {
      first.reject(new Error('offline'));
      expect((await first.settled).error?.message).toContain('offline');
    }
    if (order === 'both fail') {
      second.reject(new Error('offline'));
      expect((await second.settled).error?.message).toContain('offline');

      const retry = createFederationPlugin('firstHost');
      const evaluateBundle = realm.firstHost__loadBundleAsync;
      realm.firstHost__loadBundleAsync = async (url: string) => {
        await evaluateBundle(url);
        app.defineComponent(name, 1, 'Card');
      };
      await retry.loadEntry({
        origin: { name: 'firstHost' },
        remoteInfo: firstEntry,
      });
      expect(
        firstRefresh.register.mock.calls
          .filter(([type]) => typeof type === 'function')
          .map(([type]) => type()),
      ).toContain('Card');
      app.editComponent(name, 1, 'Card');
      expect(firstRefresh.performReactRefresh).toHaveBeenCalledTimes(1);
      expect(secondRefresh.register).not.toHaveBeenCalled();
      return;
    }

    second.resolve();
    expect((await second.settled).value?.Card()).toBe('Card');
    if (order === 'second succeeds before first fails') {
      first.reject(new Error('offline'));
      expect((await first.settled).error?.message).toContain('offline');
    } else if (order === 'second succeeds before first succeeds') {
      first.resolve();
      expect((await first.settled).value?.Card()).toBe('Card');
    }
    expect(
      secondRefresh.register.mock.calls
        .filter(([type]) => typeof type === 'function')
        .map(([type]) => type()),
    ).toContain('Card');
    app.editComponent(name, 1, 'Card');
    expect(secondRefresh.performReactRefresh).toHaveBeenCalledTimes(1);
    expect(firstRefresh.register).not.toHaveBeenCalled();
    expect(firstRefresh.performReactRefresh).not.toHaveBeenCalled();
    expect(realm.__FEDERATION__.__NATIVE__[name].refreshProvider).toBe(
      'secondHost',
    );
  });

  it("refreshes host, remote, and nested remote edits with the host's adapter", async () => {
    const { realm, runBundle, createFederationPlugin, ...app } = createRealm();
    const hostRefresh = createRefreshAdapter();
    runBundle('host', () => {
      realm.__FEDERATION__.__NATIVE__.host = {};
      // What React Native's setUpReactRefresh does during InitializeCore.
      realm[realm.__METRO_GLOBAL_PREFIX__ + '__ReactRefresh'] = hostRefresh;
    });
    app.defineComponent('host', 1, 'Home');

    await createFederationPlugin('host').loadEntry({
      origin: { name: 'host' },
      remoteInfo: app.remote('remote'),
    });
    await createFederationPlugin('remote').loadEntry({
      origin: { name: 'remote' },
      remoteInfo: app.remote('nested'),
    });
    // Another remote's prelude leaves the global prefix pointing at it.
    await createFederationPlugin('host').loadEntry({
      origin: { name: 'host' },
      remoteInfo: app.remote('other'),
    });
    expect(realm.__METRO_GLOBAL_PREFIX__).toBe('other');

    app.defineComponent('remote', 1, 'Card');
    app.defineComponent('nested', 1, 'Badge');
    expect(
      hostRefresh.register.mock.calls
        .filter(([type]) => typeof type === 'function')
        .map(([type]) => type()),
    ).toEqual(['Home', 'Card', 'Badge']);

    app.editComponent('host', 1, 'Home');
    app.editComponent('remote', 1, 'Card');
    app.editComponent('nested', 1, 'Badge');
    expect(hostRefresh.performReactRefresh).toHaveBeenCalledTimes(3);
    expect(hostRefresh.performFullRefresh).not.toHaveBeenCalled();
    expect(realm.console.warn).not.toHaveBeenCalled();
  });

  it("keeps a remote's own Refresh adapter ahead of the host's", async () => {
    const { realm, runBundle, createFederationPlugin, ...app } = createRealm();
    const hostRefresh = createRefreshAdapter();
    const remoteRefresh = createRefreshAdapter();
    runBundle('host', () => {
      realm.host__ReactRefresh = hostRefresh;
    });
    await createFederationPlugin('host').loadEntry({
      origin: { name: 'host' },
      remoteInfo: app.remote('remote'),
    });
    realm.remote__ReactRefresh = remoteRefresh;

    app.defineComponent('remote', 1, 'Card');
    app.editComponent('remote', 1, 'Card');
    expect(remoteRefresh.performReactRefresh).toHaveBeenCalledTimes(1);
    expect(hostRefresh.register).not.toHaveBeenCalled();
    expect(hostRefresh.performReactRefresh).not.toHaveBeenCalled();
  });

  it('rejects an entry that did not register, and loads it on retry', async () => {
    const { realm, runBundle, createFederationPlugin, remote } = createRealm();
    runBundle('host');
    const plugin = createFederationPlugin('host');
    const args = {
      origin: { name: 'host' },
      remoteInfo: remote('remote', false),
    };

    await expect(plugin.loadEntry(args)).rejects.toThrow(
      'Remote entry remote failed to register.',
    );
    await expect(plugin.loadEntry(args)).rejects.toThrow('failed to register');
    expect(
      await plugin.loadEntry({
        ...args,
        remoteInfo: remote('remote'),
      }),
    ).toBe(realm.__FEDERATION__.__NATIVE__.remote.exports);
  });
});
