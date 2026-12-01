import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from '@rstest/core';

const require = createRequire(import.meta.url);
const { transformSync } = require('@babel/core');
const federationPlugin = require('../../babel-plugin/index');
const patchRequire = require('../../babel-plugin/patch-require');

// Runs `code` as a module of the bundle `globalPrefix`, after the entry of
// the bundle `remote` has set the global
function run(
  code: string,
  globalPrefix?: string,
  {
    filename = '/project/module.js',
    plugins = [] as unknown[],
    ...globals
  } = {},
) {
  const result = transformSync(code, {
    babelrc: false,
    configFile: false,
    filename,
    plugins: [
      [
        federationPlugin,
        { blacklistedPaths: [], remotes: {}, shared: {}, globalPrefix },
      ],
      ...plugins,
    ],
  });
  const context: Record<string, unknown> = {
    __METRO_GLOBAL_PREFIX__: 'remote',
    ...globals,
  };
  context.global = context;
  return runInNewContext(result?.code ?? '', context);
}

describe('module federation babel plugin', () => {
  it("gives a read of __METRO_GLOBAL_PREFIX__ the bundle's own name", () => {
    expect(run("__METRO_GLOBAL_PREFIX__ + '__x'", 'host')).toBe('host__x');
    expect(run('`${__METRO_GLOBAL_PREFIX__}__loadBundleAsync`', 'host')).toBe(
      'host__loadBundleAsync',
    );
  });

  it('leaves global.__METRO_GLOBAL_PREFIX__ and a key of that name as they are', () => {
    expect(run("global.__METRO_GLOBAL_PREFIX__ + '__x'", 'host')).toBe(
      'remote__x',
    );
    expect(
      run(
        "const o = { __METRO_GLOBAL_PREFIX__: 'key' }; o.__METRO_GLOBAL_PREFIX__",
        'host',
      ),
    ).toBe('key');
  });

  it('reads the global when it is given no prefix', () => {
    expect(run("__METRO_GLOBAL_PREFIX__ + '__x'")).toBe('remote__x');
  });

  it("keeps patch-require's read of the global in Metro's require runtime", () => {
    const refresh = run(
      `
        var requireRefresh = function requireRefresh() {
          return global[__METRO_GLOBAL_PREFIX__ + '__ReactRefresh'] || metroRequire.Refresh;
        };
        requireRefresh();
      `,
      'host',
      {
        filename:
          '/project/node_modules/metro-runtime/src/polyfills/require.js',
        plugins: [patchRequire],
        metroRequire: {},
        host__ReactRefresh: 'the refresh of host',
        remote__ReactRefresh: 'the refresh of remote',
      },
    );

    expect(refresh).toBe('the refresh of remote');
  });
});
