import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, rs } from '@rstest/core';

const require = createRequire(import.meta.url);
const { transformSync } = require('@babel/core');
const patchRequire = require('../../babel-plugin/patch-require');

function transform(filename: string) {
  const result = transformSync(
    `
      global.__r = metroRequire;
      global.__c = clear;
      global.__registerSegment = registerSegment;
      global.__accept = metroHotUpdateModule;
      global.$RefreshReg$ = () => {};
      RefreshRuntime.register(type, moduleId + ' ' + id);
      var requireRefresh = function requireRefresh() {
        return global[__METRO_GLOBAL_PREFIX__ + '__ReactRefresh'] || metroRequire.Refresh;
      };
    `,
    {
      babelrc: false,
      configFile: false,
      filename,
      plugins: [patchRequire],
    },
  );

  return result?.code ?? '';
}

// These are the already-prefixed operations in Expo CLI's require runtime.
// Execute the transformed contract to catch double-prefixing and global
// replacement, rather than depending on the formatting of Babel's output.
function installExpoRuntime(
  global: Record<string, unknown>,
  prefix: string,
  filename: string,
  refresh: { register: ReturnType<typeof rs.fn> } | undefined,
) {
  const metroRequire = Object.assign(() => prefix, { Refresh: refresh });
  const runtime = {
    global,
    __METRO_GLOBAL_PREFIX__: prefix,
    metroRequire,
    define: () => prefix,
    clear: () => prefix,
    registerSegment: () => prefix,
    metroHotUpdateModule: () => prefix,
    RefreshRuntime: refresh,
  };
  const { code } = transformSync(
    `
      global.__r = metroRequire;
      global[\`\${__METRO_GLOBAL_PREFIX__}__d\`] = define;
      global.__c = clear;
      global.__registerSegment = registerSegment;
      global.__accept = metroHotUpdateModule;
      global.$RefreshReg$ = global.$RefreshReg$ ?? (() => {});
      global.$RefreshSig$ = global.$RefreshSig$ ?? (() => type => type);
      var requireRefresh = function requireRefresh() {
        return global[__METRO_GLOBAL_PREFIX__ + '__ReactRefresh'] ||
          global[global.__METRO_GLOBAL_PREFIX__ + '__ReactRefresh'] ||
          metroRequire.Refresh;
      };
      function registerFamily(type, moduleId, id) {
        const prefixedModuleId = __METRO_GLOBAL_PREFIX__ + ' ' + moduleId + ' ' + id;
        RefreshRuntime.register(type, prefixedModuleId);
      }
    `,
    { babelrc: false, configFile: false, filename, plugins: [patchRequire] },
  );
  return {
    ...runtime,
    ...runInNewContext(
      code + '\n({ requireRefresh, registerFamily });',
      runtime,
    ),
  };
}

// What each patch other than the global names leaves in the output
const otherPatches = {
  defaultRefreshSymbols: 'global.$RefreshReg$ = global.$RefreshReg$ ??',
  prefixModuleIDs: 'RefreshRuntime.register(type, __METRO_GLOBAL_PREFIX__ +',
};

describe('patch-require babel plugin', () => {
  it('registers component and export families under one bundle prefix', () => {
    const filename = require.resolve('metro-runtime/src/polyfills/require.js', {
      paths: [require.resolve('metro')],
    });
    const { code } = transformSync(readFileSync(filename, 'utf8'), {
      babelrc: false,
      configFile: false,
      filename,
      plugins: [patchRequire],
    });
    const register = rs.fn();
    runInNewContext(
      `const global = globalThis; ${code}
      host__d(function (global) { global.$RefreshReg$(() => null, 'Card'); }, 7, []);
      host__r(7);`,
      {
        __DEV__: true,
        __METRO_GLOBAL_PREFIX__: 'host',
        host__ReactRefresh: { register },
      },
    );
    expect(register.mock.calls.map(([, id]) => id)).toEqual([
      'host 7 Card',
      'host 7 %exports%',
    ]);
  });

  it.each(
    [
      {
        runtime: 'Metro 0.82.1–0.82.4',
        componentRegistration:
          "RefreshRuntime.register(type, moduleId + ' ' + id);",
        exportRegistration:
          'registerExportsForReactRefresh(Refresh, moduleObject.exports, moduleId);',
      },
      {
        runtime: 'Metro 0.82.5 / 0.87.1',
        componentRegistration: `
          const prefixedModuleId = __METRO_GLOBAL_PREFIX__ + ' ' + moduleId + ' ' + id;
          RefreshRuntime.register(type, prefixedModuleId);
        `,
        exportRegistration: `
          const prefixedModuleId = __METRO_GLOBAL_PREFIX__ + ' ' + moduleId;
          registerExportsForReactRefresh(Refresh, moduleObject.exports, prefixedModuleId);
        `,
      },
    ].flatMap((runtime) => [1, 2].map((passes) => ({ ...runtime, passes }))),
  )(
    'isolates $runtime family IDs after $passes transformations',
    ({ componentRegistration, exportRegistration, passes }) => {
      // Keep the two call sites from the published polyfills. The export
      // helper appends its suffix after the module ID has been prefixed.
      let code = `
        const Refresh = RefreshRuntime;
        function registerComponent(type, moduleId, id) {
          ${componentRegistration}
        }
        function registerModule(moduleId, moduleObject) {
          ${exportRegistration}
        }
        function registerExportsForReactRefresh(Refresh, moduleExports, moduleID) {
          Refresh.register(moduleExports, moduleID + ' %exports%');
        }
        registerComponent(component, 7, 'Card');
        registerModule(7, { exports: component });
      `;
      for (let pass = 0; pass < passes; pass++) {
        code = transformSync(code, {
          babelrc: false,
          configFile: false,
          filename: '/repo/node_modules/metro-runtime/src/polyfills/require.js',
          plugins: [patchRequire],
        }).code;
      }

      const component = () => null;
      const register = rs.fn();
      for (const prefix of ['host', 'remote']) {
        runInNewContext(code, {
          component,
          RefreshRuntime: { register },
          __METRO_GLOBAL_PREFIX__: prefix,
        });
      }
      expect(register.mock.calls).toEqual([
        [component, 'host 7 Card'],
        [component, 'host 7 %exports%'],
        [component, 'remote 7 Card'],
        [component, 'remote 7 %exports%'],
      ]);
    },
  );

  it('patches Metro require globals with POSIX paths', () => {
    const code = transform(
      '/repo/node_modules/metro-runtime/src/polyfills/require.js',
    );

    expect(code).toContain('global[`${__METRO_GLOBAL_PREFIX__}__r`]');
    expect(code).toContain('global[`${__METRO_GLOBAL_PREFIX__}__c`]');
    expect(code).toContain(
      'global[`${__METRO_GLOBAL_PREFIX__}__registerSegment`]',
    );
    for (const patched of Object.values(otherPatches)) {
      expect(code).toContain(patched);
    }
  });

  it('patches Metro require globals with Windows paths', () => {
    const code = transform(
      'C:\\repo\\node_modules\\metro-runtime\\src\\polyfills\\require.js',
    );

    expect(code).toContain('global[`${__METRO_GLOBAL_PREFIX__}__r`]');
    expect(code).toContain('global[`${__METRO_GLOBAL_PREFIX__}__c`]');
    expect(code).toContain(
      'global[`${__METRO_GLOBAL_PREFIX__}__registerSegment`]',
    );
  });

  it("prefixes only the require globals in Expo CLI's require runtime", () => {
    const code = transform(
      '/repo/node_modules/@expo/cli/build/metro-require/require.js',
    );

    for (const name of ['__r', '__c', '__registerSegment', '__accept']) {
      expect(code).toContain(`global[\`\${__METRO_GLOBAL_PREFIX__}${name}\`]`);
    }
    // Expo already defaults the refresh symbols and prefixes module IDs.
    for (const patched of Object.values(otherPatches)) {
      expect(code).not.toContain(patched);
    }
  });

  it.each([
    '/repo/node_modules/@expo/cli/build/metro-require/require.js',
    'C:\\repo\\node_modules\\@expo\\cli\\build\\metro-require\\require.js',
  ])(
    'isolates Expo runtimes without replacing Refresh hooks: %s',
    (filename) => {
      const refreshReg = rs.fn();
      const refreshSig = rs.fn();
      const refresh = { register: rs.fn() };
      const unprefixedRequire = rs.fn();
      const global: Record<string, unknown> = {
        __METRO_GLOBAL_PREFIX__: 'host',
        __r: unprefixedRequire,
        $RefreshReg$: refreshReg,
        $RefreshSig$: refreshSig,
      };
      const runtimes = ['host', 'remoteA', 'remoteB'].map((prefix) =>
        installExpoRuntime(global, prefix, filename, refresh),
      );

      for (const runtime of runtimes) {
        const prefix = runtime.__METRO_GLOBAL_PREFIX__;
        expect(global[prefix + '__r']).toBe(runtime.metroRequire);
        expect(global[prefix + '__d']).toBe(runtime.define);
        expect(global[prefix + '__c']).toBe(runtime.clear);
        expect(global[prefix + '__registerSegment']).toBe(
          runtime.registerSegment,
        );
        expect(global[prefix + '__accept']).toBe(runtime.metroHotUpdateModule);
        runtime.registerFamily(() => null, 7, 'Card');
      }
      expect(global.__r).toBe(unprefixedRequire);
      expect(global.$RefreshReg$).toBe(refreshReg);
      expect(global.$RefreshSig$).toBe(refreshSig);
      expect(refresh.register.mock.calls.map(([, id]) => id)).toEqual([
        'host 7 Card',
        'remoteA 7 Card',
        'remoteB 7 Card',
      ]);
    },
  );

  it("preserves Expo's local, host, and require Refresh lookup order", () => {
    const localRefresh = { register: rs.fn() };
    const hostRefresh = { register: rs.fn() };
    const fallbackRefresh = { register: rs.fn() };
    const global: Record<string, unknown> = {
      __METRO_GLOBAL_PREFIX__: 'host',
      remote__ReactRefresh: localRefresh,
      host__ReactRefresh: hostRefresh,
    };
    const runtime = installExpoRuntime(
      global,
      'remote',
      '/repo/node_modules/@expo/cli/build/metro-require/require.js',
      fallbackRefresh,
    );

    expect(runtime.requireRefresh()).toBe(localRefresh);
    delete global.remote__ReactRefresh;
    expect(runtime.requireRefresh()).toBe(hostRefresh);
    delete global.host__ReactRefresh;
    expect(runtime.requireRefresh()).toBe(fallbackRefresh);
  });

  it.each([
    '/repo/node_modules/metro-runtime/src/polyfills/require.js',
    '/repo/node_modules/@expo/cli/build/metro-require/require.js',
  ])(
    'keeps the renderer owner after another remote changes the global: %s',
    (filename) => {
      const hostRefresh = { register: rs.fn() };
      const otherRefresh = { register: rs.fn() };
      const global: Record<string, any> = {
        __METRO_GLOBAL_PREFIX__: 'otherRemote',
        __FEDERATION__: {
          __NATIVE__: {
            remote: { refreshProvider: 'host' },
            nestedRemote: { refreshProvider: 'host' },
          },
        },
        otherRemote__ReactRefresh: otherRefresh,
      };
      const runtimes = ['remote', 'nestedRemote'].map((prefix) =>
        installExpoRuntime(global, prefix, filename, undefined),
      );

      // The host can finish installing its adapter after entry loading begins.
      for (const runtime of runtimes) {
        expect(runtime.requireRefresh()).toBeUndefined();
      }
      global.host__ReactRefresh = hostRefresh;
      for (const runtime of runtimes) {
        expect(runtime.requireRefresh()).toBe(hostRefresh);
      }

      // A real local adapter remains the first choice.
      global.remote__ReactRefresh = otherRefresh;
      expect(runtimes[0].requireRefresh()).toBe(otherRefresh);
      expect(runtimes[1].requireRefresh()).toBe(hostRefresh);
    },
  );

  it('leaves unrelated require modules unchanged', () => {
    const code = transform('/repo/src/require.js');
    expect(code).toContain('global.__r = metroRequire');
    expect(code).toContain('global.__accept = metroHotUpdateModule');
    for (const patched of Object.values(otherPatches)) {
      expect(code).not.toContain(patched);
    }
  });
});
