import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from '@rstest/core';

const require = createRequire(import.meta.url);
const { transformSync } = require('@babel/core');
const federationPlugin = require('../../babel-plugin/index');
const patchRequire = require('../../babel-plugin/patch-require');
const transformTypescript = require(
  require.resolve('@babel/plugin-transform-typescript', {
    paths: [require.resolve('@babel/preset-typescript')],
  }),
).default;

// Runs `code` as a module of the bundle `globalPrefix`, after the entry of
// the bundle `remote` has set the global
function run(
  code: string,
  globalPrefix?: string,
  {
    filename = '/project/module.js',
    plugins = [] as unknown[],
    pluginsBefore = [] as unknown[],
    ...globals
  } = {},
) {
  const result = transformSync(code, {
    babelrc: false,
    configFile: false,
    filename,
    plugins: [
      ...pluginsBefore,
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

  it.each([
    'function read(__METRO_GLOBAL_PREFIX__) { return __METRO_GLOBAL_PREFIX__; } read("local")',
    'const __METRO_GLOBAL_PREFIX__ = "local"; __METRO_GLOBAL_PREFIX__',
    'let __METRO_GLOBAL_PREFIX__; __METRO_GLOBAL_PREFIX__ = "local"; __METRO_GLOBAL_PREFIX__',
    'const read = ({ __METRO_GLOBAL_PREFIX__ }) => __METRO_GLOBAL_PREFIX__; read({ __METRO_GLOBAL_PREFIX__: "local" })',
  ])('preserves a real local binding: %s', (source) => {
    expect(run(source, 'host')).toBe('local');
  });

  it('inlines the global outside a block that shadows its name', () => {
    expect(
      run(
        `
          let local;
          {
            const __METRO_GLOBAL_PREFIX__ = 'local';
            local = __METRO_GLOBAL_PREFIX__;
          }
          [local, __METRO_GLOBAL_PREFIX__];
        `,
        'host',
      ),
    ).toEqual(['local', 'host']);
  });

  it.each(['before', 'after'])(
    'inlines Expo ambient globals with the TypeScript plugin %s federation',
    (order) => {
      const options = {
        filename: '/project/asyncRequireModule.ts',
        [order === 'before' ? 'pluginsBefore' : 'plugins']: [
          transformTypescript,
        ],
      };

      for (const source of [
        'declare let __METRO_GLOBAL_PREFIX__: string; __METRO_GLOBAL_PREFIX__',
        'const read = () => __METRO_GLOBAL_PREFIX__; declare let __METRO_GLOBAL_PREFIX__: string; read()',
      ]) {
        expect(run(source, 'host', options)).toBe('host');
      }

      expect(
        run(
          'let __METRO_GLOBAL_PREFIX__: string = "local"; __METRO_GLOBAL_PREFIX__',
          'host',
          options,
        ),
      ).toBe('local');
    },
  );

  it("keeps the bundle's local Refresh adapter ahead of the global fallback", () => {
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

    expect(refresh).toBe('the refresh of host');
  });
});
