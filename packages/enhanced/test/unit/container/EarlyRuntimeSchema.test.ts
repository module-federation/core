import ModuleFederationPlugin from '../../../src/lib/container/ModuleFederationPlugin';
import validateFederation from '../../../src/schemas/container/ModuleFederationPlugin.check';

describe('earlyRuntime schema validation', () => {
  it('accepts earlyRuntime with remotes, runtimePlugins, and implementation', () => {
    expect(
      validateFederation({
        name: 'host',
        earlyRuntime: {
          afterInit: './early.ts',
          filename: 'static/js/early.[contenthash:8].js',
          htmlInjectId: 'mf-early-runtime',
          runtimePackages: ['@custom/runtime'],
          remotes: {},
          runtimePlugins: [],
          implementation: './runtime-impl.js',
        },
      }),
    ).toBe(true);

    expect(
      validateFederation({
        name: 'host',
        earlyRuntime: {
          afterInit: './early.ts',
          remotes: {
            app1: 'app1@https://example.com/mf-manifest.json',
            app2: {
              external: 'app2@https://example.com/remoteEntry.js',
              shareScope: 'default',
            },
          },
          runtimePlugins: ['./plugin-a.js', ['./plugin-b.js', { debug: true }]],
          implementation: '/abs/path/to/runtime.js',
        },
      }),
    ).toBe(true);
  });

  it('rejects unknown properties and invalid types in earlyRuntime', () => {
    expect(
      validateFederation({
        name: 'host',
        earlyRuntime: {
          unknownProp: true,
        },
      }),
    ).toBe(false);

    expect(
      validateFederation({
        name: 'host',
        earlyRuntime: {
          runtimePlugins: 'not-an-array',
        },
      }),
    ).toBe(false);

    expect(
      validateFederation({
        name: 'host',
        earlyRuntime: {
          runtimePlugins: [['./plugin-without-options.js']],
        },
      }),
    ).toBe(false);

    expect(
      validateFederation({
        name: 'host',
        earlyRuntime: {
          remotes: 123,
        },
      }),
    ).toBe(false);

    expect(
      validateFederation({
        name: 'host',
        earlyRuntime: {
          implementation: 123,
        },
      }),
    ).toBe(false);
  });

  it('constructs webpack ModuleFederationPlugin with extended earlyRuntime options', () => {
    expect(
      () =>
        new ModuleFederationPlugin({
          name: 'host',
          earlyRuntime: {
            afterInit: './early.ts',
            runtimePlugins: [],
            remotes: {},
            implementation: './runtime-impl.js',
          },
        }),
    ).not.toThrow();

    expect(
      () =>
        new ModuleFederationPlugin({
          name: 'host',
          earlyRuntime: {
            afterInit: './early.ts',
            runtimePlugins: [
              './plugin-a.js',
              ['./plugin-b.js', { enabled: true }],
            ],
            remotes: {
              remote1: 'remote1@https://example.com/mf-manifest.json',
            },
            implementation: './runtime-impl.js',
          },
        }),
    ).not.toThrow();

    expect(
      () =>
        new ModuleFederationPlugin({
          name: 'host',
          earlyRuntime: {
            unknownProp: true,
          } as any,
        }),
    ).toThrow(/unknown property 'unknownProp'/);

    expect(
      () =>
        new ModuleFederationPlugin({
          name: 'host',
          earlyRuntime: {
            implementation: 123 as any,
          },
        }),
    ).toThrow();
  });
});
