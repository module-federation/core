import { ComposedRuntimePlugin } from '../src/ComposedRuntimePlugin';
import { resolveRspackRuntimeImplementation } from '../src/ModuleFederationPlugin';

const RUNTIME = '@module-federation/runtime';
const WBR = '@module-federation/webpack-bundler-runtime';
const implementation = resolveRspackRuntimeImplementation();
const options = { paths: [implementation] };
const rootRuntime = require.resolve(RUNTIME, options);
const publicRuntime = require.resolve(RUNTIME + '/bundler', options);
const rootBundler = require.resolve(WBR, options);
const publicBundler = require.resolve(WBR + '/bundler', options);

async function decide(
  runtime: string,
  observedNativeAlias: string | undefined,
  additions: Record<string, string> = {},
) {
  const taps: Record<string, (...args: any[]) => any> = {};
  const hook = (name: string) => ({
    tap: (_plugin: string, callback: (...args: any[]) => any) => {
      taps[name] = callback;
    },
    tapPromise: (_plugin: string, callback: (...args: any[]) => any) => {
      taps[name] = callback;
    },
  });
  const compiler = {
    context: __dirname,
    options: {
      resolve: {
        alias: {
          '@module-federation/runtime-tools': implementation,
          [RUNTIME]: runtime,
          ...additions,
        } as Record<string, string>,
      },
    },
    hooks: {
      environment: hook('environment'),
      beforeRun: hook('beforeRun'),
      watchRun: hook('watchRun'),
      thisCompilation: hook('thisCompilation'),
    },
    webpack: {
      WebpackError: Error,
      DefinePlugin: class {
        apply() {}
      },
      experiments: {
        VirtualModulesPlugin: class {
          apply() {}
        },
      },
    },
  };
  new ComposedRuntimePlugin(
    { name: 'native-entry-host', experiments: { composedRuntime: true } },
    {
      runtimeTools: implementation,
      bundlerRuntime: rootBundler,
      runtime: rootRuntime,
      runtimeAlias: observedNativeAlias,
    },
    'native-entry-host:1',
    {},
  ).apply(compiler as never);
  taps.environment();
  await taps.beforeRun();
  const compilation = {
    warnings: [] as Error[],
    errors: [] as Error[],
    hooks: { finishModules: { tap() {} } },
  };
  taps.thisCompilation(compilation);
  expect(compilation.errors).toEqual([]);
  return { alias: compiler.options.resolve.alias, ...compilation };
}

describe('native entry composition bridge', () => {
  it.each([rootRuntime, publicRuntime])(
    'composes a native-owned runtime alias at %s',
    async (runtime) => {
      const result = await decide(runtime, runtime);
      expect(result.warnings).toEqual([]);
      expect(result.alias[rootBundler]).toMatch(
        /native-entry-host\.[0-9a-f]{12}\.mjs$/,
      );
      expect(result.alias[publicBundler]).toBe(result.alias[rootBundler]);
      expect(result.alias[RUNTIME]).toBe(publicRuntime);
    },
  );

  it('does not exempt a user-owned public runtime alias', async () => {
    const result = await decide(publicRuntime, undefined);
    expect(result.alias[RUNTIME]).toBe(publicRuntime);
    expect(result.alias[rootBundler]).toBeUndefined();
    expect(result.alias[publicBundler]).toBeUndefined();
    expect(result.warnings.map((item) => item.message)).toEqual([
      expect.stringContaining('is aliased by resolve.alias'),
    ]);
  });

  it('does not exempt a runtime alias from another installation', async () => {
    const foreign = '/different-install/runtime/bundler.js';
    const result = await decide(foreign, foreign);
    expect(result.alias[RUNTIME]).toBe(foreign);
    expect(result.alias[rootBundler]).toBeUndefined();
    expect(result.warnings.map((item) => item.message)).toEqual([
      expect.stringContaining('is aliased by resolve.alias'),
    ]);
  });

  it.each([rootBundler, publicBundler])(
    'preserves a user bundler alias at %s',
    async (entry) => {
      const result = await decide(publicRuntime, publicRuntime, {
        [entry]: '/custom/bundler-runtime.js',
      });
      expect(result.alias[entry]).toBe('/custom/bundler-runtime.js');
      expect(result.warnings.map((item) => item.message)).toEqual([
        expect.stringContaining('resolve.alias already maps ' + entry),
      ]);
    },
  );
});
