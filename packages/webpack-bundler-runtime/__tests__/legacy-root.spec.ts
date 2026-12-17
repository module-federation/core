import * as publicRuntime from '@module-federation/runtime';
import { getInstance } from '@module-federation/runtime/instance';
import * as legacyRoot from '../src/index';
import type { WebpackRequire } from '../src/types';

describe('legacy root keeps the keys rspack copies onto federation', () => {
  test('keeps the default export keys', () => {
    expect(Object.keys(legacyRoot.default)).toEqual([
      'instance',
      'initOptions',
      'bundlerRuntime',
      'attachShareScopeMap',
      'bundlerRuntimeOptions',
      'runtime',
    ]);
  });

  test('exposes every adapter without capability defines', () => {
    expect(Object.keys(legacyRoot.default.bundlerRuntime!).sort()).toEqual(
      [
        'I',
        'S',
        'consumes',
        'getSharedFallbackGetter',
        'init',
        'initContainerEntry',
        'installInitialConsumes',
        'remotes',
        'supportsDeclaredShareScopes',
        'supportsSharedIdentity',
      ].sort(),
    );
  });

  test('honors legacy adapter defines without narrowing the public namespace', () => {
    const globals = globalThis as Record<string, unknown>;
    globals['FEDERATION_OPTIMIZE_NO_REMOTE'] = true;
    globals['FEDERATION_OPTIMIZE_NO_SHARED'] = true;
    globals['FEDERATION_HAS_EXPOSES'] = false;
    try {
      jest.isolateModules(() => {
        const root = require('../src/index') as typeof legacyRoot;
        const { bundlerRuntime, runtime } = root.default;
        for (const key of [
          'remotes',
          'consumes',
          'I',
          'installInitialConsumes',
          'getSharedFallbackGetter',
          'initContainerEntry',
        ]) {
          expect(bundlerRuntime).toHaveProperty(key, undefined);
        }
        const initOptions = { name: 'legacy-disabled', remotes: [] };
        const init = jest.fn();
        bundlerRuntime!.init({
          webpackRequire: {
            federation: { ...root.default, initOptions, runtime: { init } },
          } as unknown as WebpackRequire,
        });
        expect(init).toHaveBeenCalledWith(initOptions);
        expect(initOptions).not.toHaveProperty('plugins');
        expect(runtime).toBe(root.runtime);
        expect(typeof runtime!.loadRemote).toBe('function');
      });
    } finally {
      delete globals['FEDERATION_OPTIMIZE_NO_REMOTE'];
      delete globals['FEDERATION_OPTIMIZE_NO_SHARED'];
      delete globals['FEDERATION_HAS_EXPOSES'];
    }
  });

  test('keeps the named exports', () => {
    expect(Object.keys(legacyRoot).sort()).toEqual(
      [
        'attachShareScopeMap',
        'bundlerRuntime',
        'bundlerRuntimeOptions',
        'default',
        'initOptions',
        'instance',
        'runtime',
      ].sort(),
    );
  });

  test('keeps the full public namespace on the default and named exports', () => {
    expect(legacyRoot.runtime).toBe(legacyRoot.default.runtime);
    expect(Object.keys(legacyRoot.runtime).sort()).toEqual(
      Object.keys(publicRuntime).sort(),
    );
    expect(legacyRoot.runtime.loadRemote).toBe(publicRuntime.loadRemote);
    expect(legacyRoot.runtime.loadScriptNode).toBe(
      publicRuntime.loadScriptNode,
    );
  });

  test('rspack 1.x initializes through runtime.init on the copied keys', () => {
    // @rspack/core 1.7.9 moduleFederationDefaultRuntime: copy the keys, then call runtime.init.
    const federation: any = {};
    for (const key in legacyRoot.default) {
      federation[key] = (legacyRoot.default as any)[key];
    }
    federation.initOptions = { name: 'legacy-root-rspack1', remotes: [] };
    federation.instance = federation.runtime.init(federation.initOptions);
    expect(federation.instance.name).toBe('legacy-root-rspack1');
    expect(legacyRoot.runtime.getInstance()).toBe(federation.instance);
    expect(getInstance()).toBe(federation.instance);
  });

  test('initializes through the runtime installed on the owning federation', () => {
    const instance = { name: 'external-owner' };
    const ownerRuntime = {
      init: jest.fn(function (this: unknown, options: any) {
        expect(this).toBe(ownerRuntime);
        expect(options.plugins.map((plugin: any) => plugin.name)).toContain(
          'tree-shake-plugin',
        );
        return instance;
      }),
    };
    const federation = {
      ...legacyRoot.default,
      runtime: ownerRuntime,
      initOptions: { name: 'external-owner', remotes: [] },
    };
    const result = federation.bundlerRuntime!.init({
      webpackRequire: { federation } as unknown as WebpackRequire,
    });
    expect(result).toBe(instance);
    expect(ownerRuntime.init).toHaveBeenCalledWith(federation.initOptions);
  });

  test('modern initialization keeps the compatibility namespace on the same instance', () => {
    const federation = {
      ...legacyRoot.default,
      initOptions: { name: 'legacy-root-modern', remotes: [] },
    };
    const webpackRequire = { federation } as WebpackRequire;
    federation.bundlerRuntime!.init({ webpackRequire, libraryType: 'var' });
    const instance = legacyRoot.runtime.getInstance()!;
    expect(instance.name).toBe('legacy-root-modern');
    expect(federation.runtime!.getInstance()).toBe(instance);
    expect(getInstance()).toBe(instance);
    expect(instance.options.plugins.map((plugin) => plugin.name)).toContain(
      'tree-shake-plugin',
    );
  });
});
