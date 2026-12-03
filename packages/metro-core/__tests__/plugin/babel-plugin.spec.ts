import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { createContext, runInContext, runInNewContext } from 'node:vm';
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

// by directory, as Metro 0.83+ only exports these files under `private/`
const packageDir = (name: string, paths?: string[]) =>
  path.dirname(require.resolve(`${name}/package.json`, { paths }));
const metroDir = packageDir('metro');
const getPreludeCode = require(`${metroDir}/src/lib/getPreludeCode.js`);
const metroRuntime = (file: string) =>
  `${packageDir('metro-runtime', [metroDir])}/src/${file}`;

// A production entry bundle as Metro serializes it for a federated app named
// `name`: the prelude, the require runtime, and the modules behind `import()`
function bundle(name: string) {
  const transform = (filename: string, plugins: unknown[] = []) =>
    transformSync(readFileSync(filename, 'utf8'), {
      babelrc: false,
      configFile: false,
      filename,
      plugins: [
        transformTypescript,
        [
          federationPlugin,
          { blacklistedPaths: [], remotes: {}, shared: {}, globalPrefix: name },
        ],
        ...plugins,
      ],
    })?.code;
  const define = (id: string, filename: string) => {
    const literalId = JSON.stringify(id)
      .replace(/</g, '\\u003c')
      .replace(/>/g, '\\u003e')
      .replace(/\u2028/g, '\\u2028')
      .replace(/\u2029/g, '\\u2029');
    return `${name}__d(function (global, require, _i, _a, module, exports) {${transform(
      filename,
    )}\n}, ${literalId}, []);`;
  };

  return [
    getPreludeCode({ isDev: false, globalPrefix: name }),
    `(function (global) {${transform(metroRuntime('polyfills/require.js'), [
      patchRequire,
    ])}\n})(globalThis);`,
    `${name}__d(function (global, require, _i, _a, module) { module.exports = {}; }, 'mf:remote-module-registry', []);`,
    define(
      'metro-runtime/asyncRequire',
      metroRuntime('modules/asyncRequire.js'),
    ),
    define('mf:async-require', path.resolve('src/modules/asyncRequire.ts')),
    `${name}__r('mf:async-require');`,
  ].join('\n');
}

describe('module federation babel plugin', () => {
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

  it.each([
    ['global.__METRO_GLOBAL_PREFIX__ = 1; __METRO_GLOBAL_PREFIX__++', 2],
    ['for (__METRO_GLOBAL_PREFIX__ of ["value"]) {}', 'value'],
    ['for (__METRO_GLOBAL_PREFIX__ in { key: 1 }) {}', 'key'],
  ])('preserves the write in %s', (source, value) => {
    expect(
      run(
        `${source}; [global.__METRO_GLOBAL_PREFIX__, __METRO_GLOBAL_PREFIX__]`,
        'host',
      ),
    ).toEqual([value, 'host']);
  });

  it('preserves a write through a TypeScript assertion', () => {
    expect(
      run(
        '(__METRO_GLOBAL_PREFIX__ as any) = "updated"; global.__METRO_GLOBAL_PREFIX__',
        'host',
        {
          filename: '/project/module.ts',
          plugins: [transformTypescript],
        },
      ),
    ).toBe('updated');
  });

  it('leaves a TypeScript type query for the type stripper', () => {
    const { code } = transformSync(
      'type Prefix = typeof __METRO_GLOBAL_PREFIX__; __METRO_GLOBAL_PREFIX__',
      {
        babelrc: false,
        configFile: false,
        parserOpts: { plugins: ['typescript'] },
        plugins: [[federationPlugin, { globalPrefix: 'host' }]],
      },
    );
    const stripped = transformSync(code, {
      babelrc: false,
      configFile: false,
      plugins: [transformTypescript],
    });
    expect(runInNewContext(stripped.code)).toBe('host');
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

  it("loads a host's split bundle with the host's loader after a remote's entry ran", async () => {
    const realm: Record<string, any> = { process: { env: { EXPO_OS: 'ios' } } };
    realm.globalThis = realm;
    createContext(realm);

    const requested: string[] = [];
    // Expo's loader for each bundle; the host's one defines the split module
    realm.host__loadBundleAsync = async (bundlePath: string) => {
      requested.push(`host loader: ${bundlePath}`);
      realm.host__d(
        (_g: unknown, _r: unknown, _d: unknown, _a: unknown, module: any) => {
          module.exports = { from: 'host' };
        },
        'split',
        [],
      );
    };
    realm.remote__loadBundleAsync = async (bundlePath: string) => {
      requested.push(`remote loader: ${bundlePath}`);
    };
    realm.__FEDERATION__ = {
      __NATIVE__: {
        host: { origin: 'https://host.example/index.bundle' },
        remote: { origin: 'https://remote.example/remote.bundle' },
      },
    };
    for (const name of ['host', 'remote']) {
      realm.__FEDERATION__.__NATIVE__[name].deps = { shared: {}, remotes: {} };
    }

    // the host's entry bundle, then the remote's entry bundle
    runInContext(bundle('host'), realm);
    runInContext(bundle('remote'), realm);

    // what `import('./split')` compiles to in a module of the host
    const asyncRequire = realm.host__r('metro-runtime/asyncRequire');
    const split = asyncRequire('split', { split: '/split.bundle' });
    await split.catch(() => {});

    expect(requested).toEqual([
      'host loader: https://host.example/split.bundle',
    ]);
    expect((await split).from).toBe('host');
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
