/*
 * @rstest-environment node
 */
import ModuleFederationPlugin from '../../../src/lib/container/ModuleFederationPlugin';

type Options = ConstructorParameters<typeof ModuleFederationPlugin>[0];

function definesFor(options: Options) {
  const definitions: Record<string, unknown>[] = [];
  class DefinePlugin {
    constructor(value: Record<string, unknown>) {
      definitions.push(value);
    }
    apply() {}
  }
  const compiler = {
    options: { plugins: [] },
    webpack: { DefinePlugin },
  };
  (
    new ModuleFederationPlugin(options) as unknown as {
      _patchBundlerConfig(compiler: unknown): void;
    }
  )._patchBundlerConfig(compiler);
  return Object.assign({}, ...definitions);
}

describe('ModuleFederationPlugin defines', () => {
  it('defines only ENV_TARGET, from experiments.optimization.target', () => {
    expect(
      definesFor({
        name: 'host',
        exposes: { './Button': './Button' },
        experiments: {
          optimization: {
            target: 'web',
            disableRemote: true,
            disableShared: true,
            disableSnapshot: true,
          },
        },
      }),
    ).toEqual({ ENV_TARGET: '"web"' });
  });

  it('defines nothing without a target', () => {
    expect(definesFor({ name: 'host' })).toEqual({});
  });
});

describe('ModuleFederationPlugin experiment migration', () => {
  it.each(['legacy', null, 0])(
    'rejects an own composedRuntime option with value %p',
    (composedRuntime) => {
      const options = {
        name: 'host',
        experiments: { composedRuntime },
      } as unknown as Options;

      expect(() => new ModuleFederationPlugin(options)).toThrow(
        /composedRuntime/,
      );
    },
  );

  it.each([
    { name: 'host' },
    { name: 'host', experiments: {} },
    { name: 'host', experiments: { composedRuntime: false } },
    { name: 'host', experiments: { composedRuntime: true } },
    { name: 'host', experiments: { composedRuntime: undefined } },
    { name: 'host', experiments: { optimization: { target: 'web' } } },
    { name: 'host', experiments: { externalRuntime: true } },
    { name: 'host', experiments: { provideExternalRuntime: true } },
    { name: 'host', experiments: { futureExperiment: true } },
  ])(
    'accepts supported options and other experiment extensions: %j',
    (options) => {
      expect(
        () => new ModuleFederationPlugin(options as unknown as Options),
      ).not.toThrow();
    },
  );
});
