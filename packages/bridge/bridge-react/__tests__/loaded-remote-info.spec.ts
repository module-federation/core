import { runInNewContext } from 'node:vm';
import { ModuleFederation, helpers } from '@module-federation/enhanced/runtime';
import type { ModuleInfo } from '@module-federation/sdk';
import {
  bridgeProvenancePlugin,
  getBridgeLoadedRemoteInfo,
} from '../src/remote/provenance';

let sequence = 0;
function fixture(modules: Record<string, unknown>) {
  const name = `loaded_info_${++sequence}`;
  let version = 'v1';
  const afterResolve = jest.fn((args) => ({
    ...args,
    remoteSnapshot: {
      version,
      modules: Object.keys(modules).map((modulePath) => ({
        modulePath,
        moduleName: modulePath.slice(2),
        render: 'component',
      })),
    } as ModuleInfo,
  }));
  const instance = new ModuleFederation({
    name: `${name}_host`,
    inBrowser: false,
    remotes: [{ name, alias: 'shop', entry: `https://${name}.test/entry.js` }],
    plugins: [
      bridgeProvenancePlugin(),
      {
        name: 'loaded-info-fixture',
        afterResolve,
        loadEntry: () => ({
          init() {},
          get: async (expose: string) => () => modules[expose],
        }),
      },
    ],
  });
  return {
    name,
    instance,
    afterResolve,
    setVersion: (next: string) => {
      version = next;
    },
  };
}

describe('loaded remote provenance', () => {
  beforeEach(() => helpers.global.resetFederationGlobalInfo());

  it('preserves frozen namespaces and exact function/object export references', async () => {
    const Component = () => null;
    const Memo = Object.freeze({
      $$typeof: Symbol.for('react.memo'),
      type: Component,
    });
    const raw = Object.freeze({ default: Component, Memo });
    const { instance, afterResolve } = fixture({ './Card': raw });
    expect(await instance.loadRemote('shop/Card')).toBe(raw);
    expect(Object.getOwnPropertySymbols(raw)).toEqual([]);
    const source = getBridgeLoadedRemoteInfo(instance, raw)!;
    expect(source.isModule).toBe(true);
    expect(source.remoteMatchInfo?.remoteSnapshot?.version).toBe('v1');
    expect(getBridgeLoadedRemoteInfo(instance, Component)).toEqual({
      ...source,
      isModule: false,
    });
    expect(getBridgeLoadedRemoteInfo(instance, Memo)).toEqual({
      ...source,
      isModule: false,
    });
    expect(afterResolve).toHaveBeenCalledTimes(1);
  });

  it('records deferred bundler factories when they actually execute', async () => {
    const Component = () => null;
    const raw = { default: Component };
    const { instance, afterResolve } = fixture({
      './Card': Promise.resolve(raw),
    });
    const factory = await instance.loadRemote<() => Promise<typeof raw>>(
      'shop/Card',
      { loadFactory: false },
    );
    expect(getBridgeLoadedRemoteInfo(instance, Component)).toBeUndefined();
    expect(await factory!()).toBe(raw);
    expect(
      getBridgeLoadedRemoteInfo(instance, Component)?.remoteMatchInfo?.expose,
    ).toBe('./Card');
    expect(afterResolve).toHaveBeenCalledTimes(1);
  });

  it('isolates concurrent loads and runtime instances', async () => {
    const A = () => null;
    const B = () => null;
    const first = fixture({ './A': { default: A }, './B': { default: B } });
    const second = fixture({ './Other': { default: A } });
    await Promise.all([
      first.instance.loadRemote('shop/A'),
      first.instance.loadRemote('shop/B'),
      second.instance.loadRemote('shop/Other'),
    ]);
    expect(
      getBridgeLoadedRemoteInfo(first.instance, A)?.remoteMatchInfo?.expose,
    ).toBe('./A');
    expect(
      getBridgeLoadedRemoteInfo(first.instance, B)?.remoteMatchInfo?.expose,
    ).toBe('./B');
    expect(
      getBridgeLoadedRemoteInfo(second.instance, A)?.remoteMatchInfo?.expose,
    ).toBe('./Other');
    expect(getBridgeLoadedRemoteInfo(second.instance, B)).toBeUndefined();
  });

  it('allows duplicate export names for one source but rejects ambiguous exposes', async () => {
    const Component = () => null;
    const raw = { default: Component, Named: Component };
    const { instance } = fixture({
      './Card': raw,
      './Other': { default: Component },
    });
    await instance.loadRemote('shop/Card');
    expect(
      getBridgeLoadedRemoteInfo(instance, Component)?.remoteMatchInfo?.expose,
    ).toBe('./Card');
    await instance.loadRemote('shop/Other');
    expect(() => getBridgeLoadedRemoteInfo(instance, Component)).toThrow(
      'multiple expose or version identities',
    );
    expect(
      getBridgeLoadedRemoteInfo(instance, raw)?.remoteMatchInfo?.expose,
    ).toBe('./Card');
  });

  it('rejects one reference reused by different resolved versions unless old remote was removed', async () => {
    const Component = () => null;
    const { instance, name, setVersion } = fixture({
      './Card': { default: Component },
    });
    await instance.loadRemote('shop/Card');
    setVersion('v2');
    await instance.loadRemote('shop/Card');
    expect(() => getBridgeLoadedRemoteInfo(instance, Component)).toThrow(
      'multiple expose or version identities',
    );

    // Hot-updating via registerRemotes(..., { force: true }) emits removeRemote
    // and evicts stale version records so the same component reference resolves cleanly.
    instance.registerRemotes(
      [{ name, alias: 'shop', entry: `https://${name}.test/entry-v3.js` }],
      { force: true },
    );
    expect(getBridgeLoadedRemoteInfo(instance, Component)).toBeUndefined();
    setVersion('v3');
    await instance.loadRemote('shop/Card');
    expect(
      getBridgeLoadedRemoteInfo(instance, Component)?.remoteMatchInfo
        ?.remoteSnapshot?.version,
    ).toBe('v3');
  });

  it.each(['serviceBaseUrl', 'servicePath'])(
    'keeps Service provenance unambiguous when a platform changes %s',
    async (field) => {
      const service = { default: () => ({}) };
      let revision = 0;
      const instance = new ModuleFederation({
        name: 'service-identity',
        inBrowser: false,
        shareStrategy: 'loaded-first',
        remotes: [{ name: 'weather', entry: 'https://cdn.test/entry.js' }],
        plugins: [
          bridgeProvenancePlugin(),
          {
            name: 'selected-deployment',
            afterResolve: (args) => ({
              ...args,
              remoteSnapshot: {
                version: '1',
                buildVersion: '1',
                serviceBaseUrl:
                  field === 'serviceBaseUrl'
                    ? `https://service-${revision}.test/`
                    : 'https://service.test/',
                modules: [
                  {
                    moduleName: 'App',
                    modulePath: './App',
                    render: 'bridge',
                    servicePath:
                      field === 'servicePath' ? `render-${revision}` : 'render',
                  },
                ],
              } as ModuleInfo,
            }),
            beforeLoadRemote: () => ({ factory: () => service }),
          },
        ],
      });
      await instance.loadRemote('weather/App');
      expect(getBridgeLoadedRemoteInfo(instance, service)).toBeDefined();
      revision++;
      await instance.loadRemote('weather/App');
      expect(() => getBridgeLoadedRemoteInfo(instance, service)).toThrow(
        'multiple expose or version identities',
      );
    },
  );

  it('does not evaluate arbitrary getters or replace a module with a failing default getter', async () => {
    const named = jest.fn(() => {
      throw new Error('named getter');
    });
    const defaultGetter = jest.fn(() => {
      throw new Error('default getter');
    });
    const raw = Object.freeze(
      Object.defineProperties(
        {},
        {
          default: { get: defaultGetter, enumerable: true },
          Named: { get: named, enumerable: true },
        },
      ),
    );
    const { instance } = fixture({ './Card': raw });
    expect(await instance.loadRemote('shop/Card')).toBe(raw);
    expect(named).not.toHaveBeenCalled();
    expect(defaultGetter).toHaveBeenCalledTimes(1);
    expect(Object.getOwnPropertyDescriptor(raw, 'default')?.get).toBe(
      defaultGetter,
    );
  });

  it('keeps a successful Proxy result when export descriptor inspection throws', async () => {
    const Component = () => null;
    const raw = new Proxy(
      { default: Component },
      {
        ownKeys() {
          throw new Error('opaque export descriptors');
        },
      },
    );
    const { instance } = fixture({ './Card': raw });
    expect(await instance.loadRemote('shop/Card')).toBe(raw);
    expect(raw.default).toBe(Component);
    expect(
      getBridgeLoadedRemoteInfo(instance, raw)?.remoteMatchInfo?.expose,
    ).toBe('./Card');
    expect(getBridgeLoadedRemoteInfo(instance, Component)).toBeUndefined();
  });

  it.each(['sync', 'async', 'cross-realm'])(
    'records the final onLoad-decorated factory result (%s)',
    async (kind) => {
      const Original = () => null;
      const Decorated = () => null;
      const raw = { default: Original };
      const decorated = Object.freeze({ default: Decorated });
      const { instance, afterResolve } = fixture({ './Card': raw });
      const finalFactory = jest.fn(function (
        this: { tag: string },
        argument: string,
      ) {
        expect(this.tag).toBe('context');
        expect(argument).toBe('argument');
        if (kind === 'async') return Promise.resolve(decorated);
        if (kind === 'cross-realm')
          return runInNewContext('Promise.resolve(value)', {
            value: decorated,
          });
        return decorated;
      });
      instance.registerPlugins([
        { name: 'decorate-final-factory', onLoad: () => finalFactory },
      ]);
      const factory = await instance.loadRemote<
        (...args: unknown[]) => unknown
      >('shop/Card', { loadFactory: false });
      expect(getBridgeLoadedRemoteInfo(instance, Decorated)).toBeUndefined();
      const returned = factory!.call({ tag: 'context' }, 'argument');
      if (kind === 'sync') expect(returned).toBe(decorated);
      expect(await returned).toBe(decorated);
      expect(
        getBridgeLoadedRemoteInfo(instance, Decorated)?.remoteMatchInfo?.expose,
      ).toBe('./Card');
      expect(getBridgeLoadedRemoteInfo(instance, decorated)?.isModule).toBe(
        true,
      );
      expect(getBridgeLoadedRemoteInfo(instance, Original)).toBeUndefined();
      expect(finalFactory).toHaveBeenCalledTimes(1);
      expect(afterResolve).toHaveBeenCalledTimes(1);
    },
  );

  it('records runtime recoveries separately from successful expose metadata', async () => {
    const Fallback = () => null;
    const raw = Object.freeze({ default: Fallback });
    const { instance } = fixture({ './Card': {} });
    instance.registerPlugins([
      {
        name: 'recover-missing-remote',
        errorLoadRemote: ({ lifecycle }) =>
          lifecycle === 'onLoad' ? raw : undefined,
      },
    ]);
    expect(await instance.loadRemote('missing/Card')).toBe(raw);
    expect(getBridgeLoadedRemoteInfo(instance, Fallback)).toMatchObject({
      id: 'missing/Card',
      recovered: true,
      isModule: false,
    });
    expect(
      getBridgeLoadedRemoteInfo(instance, raw)?.remoteMatchInfo,
    ).toBeUndefined();
  });

  it.each([false, true])(
    'returns a synchronous namespace with a business then export unchanged (spoofed tag: %s)',
    async (spoofedTag) => {
      const Component = () => null;
      const then = jest.fn();
      const raw = Object.freeze({
        default: Component,
        then,
        ...(spoofedTag ? { [Symbol.toStringTag]: 'Promise' } : {}),
      });
      const { instance } = fixture({ './Card': raw });
      const factory = await instance.loadRemote<() => typeof raw>('shop/Card', {
        loadFactory: false,
      });
      const result = factory!();
      expect(result).toBe(raw);
      expect(result.then).toBe(then);
      expect(then).not.toHaveBeenCalled();
      expect(getBridgeLoadedRemoteInfo(instance, raw)?.isModule).toBe(true);
      expect(
        getBridgeLoadedRemoteInfo(instance, Component)?.remoteMatchInfo?.expose,
      ).toBe('./Card');
    },
  );

  it('shares provenance across distinct isolated module copies via public APIs and clears on dispose', async () => {
    let copyA!: typeof import('../src/remote/provenance');
    let copyB!: typeof import('../src/remote/provenance');
    let servicePluginCopyA!: typeof import('../src/service/runtime-plugin.node').default;
    jest.isolateModules(() => {
      copyA = require('../src/remote/provenance');
      servicePluginCopyA =
        require('../src/service/runtime-plugin.node').default;
    });
    jest.isolateModules(() => {
      copyB = require('../src/remote/provenance');
    });
    expect(copyA).not.toBe(copyB);
    expect(copyA.getBridgeLoadedRemoteInfo).not.toBe(
      copyB.getBridgeLoadedRemoteInfo,
    );

    const Component = () => null;
    const raw = Object.freeze({ default: Component });
    const name = `dual_copy_${++sequence}`;
    const instance = new ModuleFederation({
      name: `${name}_host`,
      inBrowser: false,
      shareStrategy: 'loaded-first',
      remotes: [
        { name, alias: 'shop', entry: `https://${name}.test/entry.js` },
      ],
      plugins: [
        servicePluginCopyA(),
        {
          name: 'dual-copy-fixture',
          afterResolve: (args) => ({
            ...args,
            remoteSnapshot: {
              version: 'v1',
              modules: [
                {
                  modulePath: './Card',
                  moduleName: 'Card',
                  render: 'component',
                },
              ],
            } as ModuleInfo,
          }),
          loadEntry: () => ({
            init() {},
            get: async () => () => raw,
          }),
        },
      ],
    });

    await instance.loadRemote('shop/Card');

    // Copy B (isolated consumer copy) resolves the exact remote/expose identity via public APIs.
    expect(copyB.hasBridgeProvenance(instance)).toBe(true);
    const resolvedByB = copyB.getBridgeLoadedRemoteInfo(instance, Component);
    expect(resolvedByB).toMatchObject({
      id: 'shop/Card',
      recovered: false,
      isModule: false,
    });
    expect(resolvedByB?.remoteMatchInfo?.expose).toBe('./Card');
    expect(resolvedByB?.remoteMatchInfo?.remote.name).toBe(name);

    // Instance disposal clears provenance for all module copies.
    await helpers.dispose.notifyDispose(instance);
    expect(
      copyB.getBridgeLoadedRemoteInfo(instance, Component),
    ).toBeUndefined();
    expect(
      copyA.getBridgeLoadedRemoteInfo(instance, Component),
    ).toBeUndefined();
  });
});
