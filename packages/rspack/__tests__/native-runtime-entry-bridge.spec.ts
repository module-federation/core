import { ComposedRuntimePlugin } from '../src/ComposedRuntimePlugin';
import { resolveRspackRuntimeImplementation } from '../src/ModuleFederationPlugin';

const RUNTIME = '@module-federation/runtime';
const WBR = '@module-federation/webpack-bundler-runtime';
const implementation = resolveRspackRuntimeImplementation();
const options = { paths: [implementation] };
const rootRuntime = require.resolve(RUNTIME, options);
const publicRuntime = require.resolve(RUNTIME + '/bundler-interop', options);
const rootBundler = require.resolve(WBR, options);
const publicBundler = require.resolve(WBR + '/bundler', options);

async function decide(
  runtime: string,
  observedNativeAlias: string | undefined,
  additions: Record<string, string> = {},
  runtimeAliasKey = RUNTIME,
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
          [runtimeAliasKey]: runtime,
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
      runtimeAliasKey:
        observedNativeAlias === undefined ? undefined : runtimeAliasKey,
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
      expect(result.alias[RUNTIME]).toBeUndefined();
      expect(result.alias[`${RUNTIME}$`]).toBe(publicRuntime);
    },
  );

  it('composes an exact-root alias added by the native plugin', async () => {
    const result = await decide(
      publicRuntime,
      publicRuntime,
      {},
      `${RUNTIME}$`,
    );
    expect(result.warnings).toEqual([]);
    expect(result.alias[RUNTIME]).toBeUndefined();
    expect(result.alias[`${RUNTIME}$`]).toBe(publicRuntime);
    expect(result.alias[rootBundler]).toBe(result.alias[publicBundler]);
    expect(result.alias[rootBundler]).toMatch(
      /native-entry-host\.[0-9a-f]{12}\.mjs$/,
    );
  });

  it.each([rootRuntime, publicRuntime])(
    'does not exempt a user-owned runtime alias at %s',
    async (runtime) => {
      const result = await decide(runtime, undefined);
      expect(result.alias[RUNTIME]).toBe(runtime);
      expect(result.alias[rootBundler]).toBeUndefined();
      expect(result.alias[publicBundler]).toBeUndefined();
      expect(result.warnings.map((item) => item.message)).toEqual([
        expect.stringContaining('is aliased by resolve.alias'),
      ]);
    },
  );

  it.each([RUNTIME, `${RUNTIME}$`])(
    'preserves a later reassignment of the native alias %s',
    async (runtimeAliasKey) => {
      const result = await decide(
        rootRuntime,
        publicRuntime,
        {},
        runtimeAliasKey,
      );
      expect(result.alias[runtimeAliasKey]).toBe(rootRuntime);
      expect(result.alias[rootBundler]).toBeUndefined();
      expect(result.alias[publicBundler]).toBeUndefined();
      expect(result.warnings.map((item) => item.message)).toEqual([
        expect.stringContaining('is aliased by resolve.alias'),
      ]);
    },
  );

  it('does not exempt a user-owned exact public runtime alias', async () => {
    const result = await decide(publicRuntime, undefined, {}, `${RUNTIME}$`);
    expect(result.alias[`${RUNTIME}$`]).toBe(publicRuntime);
    expect(result.alias[RUNTIME]).toBeUndefined();
    expect(result.alias[rootBundler]).toBeUndefined();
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

  it('preserves a user exact-root alias even when it names a known entry', async () => {
    const result = await decide(rootRuntime, rootRuntime, {
      [`${RUNTIME}$`]: rootRuntime,
    });
    expect(result.alias[`${RUNTIME}$`]).toBe(rootRuntime);
    expect(result.alias[RUNTIME]).toBe(rootRuntime);
    expect(result.alias[rootBundler]).toBeUndefined();
    expect(result.warnings.map((item) => item.message)).toEqual([
      expect.stringContaining('resolve.alias already maps ' + RUNTIME + '$'),
    ]);
  });

  it('preserves a later user prefix alias beside the native exact-root alias', async () => {
    const result = await decide(
      publicRuntime,
      publicRuntime,
      { [RUNTIME]: publicRuntime },
      `${RUNTIME}$`,
    );
    expect(result.alias[RUNTIME]).toBe(publicRuntime);
    expect(result.alias[`${RUNTIME}$`]).toBe(publicRuntime);
    expect(result.alias[rootBundler]).toBeUndefined();
    expect(result.alias[publicBundler]).toBeUndefined();
    expect(result.warnings.map((item) => item.message)).toEqual([
      expect.stringContaining('resolve.alias already maps ' + RUNTIME),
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
