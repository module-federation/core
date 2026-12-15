import { checkFederationGraph } from '../../src/composition/checkFederationGraph';
import type { RuntimeFamily } from '../../src/composition/family';

const CORE = '@module-federation/runtime-core';
const REMOTE = '/nm/core/dist/remote/capability.js';
const REMOTES_ADAPTER = '/nm/bundler/dist/adapters/remotes.js';
const BOOTSTRAP_IMPORTS = {
  [`${CORE}/remote`]: REMOTE,
  '@module-federation/webpack-bundler-runtime/adapters/remotes':
    REMOTES_ADAPTER,
  '@module-federation/runtime/bundler-interop': '/nm/runtime/dist/interop.js',
};
const family: RuntimeFamily = {
  anchor: '/app',
  members: {
    [CORE]: {
      name: CORE,
      root: '/nm/core',
      exports: {},
    },
  },
};
const core = (file: string) => ({
  type: 'javascript/esm',
  resource: `/nm/core/dist/${file}`,
  package: { name: CORE, root: '/nm/core' },
});

describe('checkFederationGraph', () => {
  it('reports nothing for a composed graph with every adapter', () => {
    expect(
      checkFederationGraph({
        modules: [
          { type: 'remote-module' },
          { type: 'provide-module' },
          core('remote.js'),
        ],
        externalUserRequests: ['react'],
        family,
        composed: { adapters: ['remotes', 'share-scope'], bootstraps: 1 },
      }),
    ).toEqual({ errors: [], warnings: [] });
  });

  it.each([
    ['remote-module', 'remotes'],
    ['consume-shared-module', 'consumes'],
    ['provide-module', 'share-scope'],
    ['container-entry', 'container'],
  ])('errors on a %s without the %s adapter', (type, adapter) => {
    const { errors, warnings } = checkFederationGraph({
      modules: [{ type }, { type }],
      externalUserRequests: [],
      composed: { adapters: [], bootstraps: 1 },
    });
    expect(errors).toEqual([expect.stringContaining(`"${adapter}" adapter`)]);
    expect(warnings).toEqual([]);
  });

  it('does not check adapters in legacy mode', () => {
    expect(
      checkFederationGraph({
        modules: [{ type: 'remote-module' }],
        externalUserRequests: [CORE],
      }),
    ).toEqual({ errors: [], warnings: [] });
  });

  it('accepts the selected bootstrap targets with repeated import edges', () => {
    expect(
      checkFederationGraph({
        modules: [{ type: 'remote-module' }],
        externalUserRequests: [],
        composed: {
          adapters: ['remotes'],
          bootstraps: 1,
          imports: BOOTSTRAP_IMPORTS,
          bootstrapImports: [
            { request: REMOTE, resource: REMOTE },
            { request: REMOTES_ADAPTER, resource: REMOTES_ADAPTER },
            { request: REMOTES_ADAPTER, resource: REMOTES_ADAPTER },
          ],
        },
      }),
    ).toEqual({ errors: [], warnings: [] });
  });

  it.each([
    ['ignored', [{ request: REMOTES_ADAPTER }]],
    ['missing', []],
    [
      'redirected',
      [{ request: REMOTES_ADAPTER, resource: '/nm/bundler/dist/compose.js' }],
    ],
  ] as const)('rejects an %s bootstrap import', (_name, edges) => {
    const { errors } = checkFederationGraph({
      modules: [
        { type: 'remote-module' },
        { type: 'javascript/esm', resource: REMOTES_ADAPTER },
      ],
      externalUserRequests: [],
      composed: {
        adapters: ['remotes'],
        bootstraps: 1,
        imports: BOOTSTRAP_IMPORTS,
        bootstrapImports: [{ request: REMOTE, resource: REMOTE }, ...edges],
      },
    });
    expect(errors).toEqual([
      expect.stringContaining(
        'bootstrap import "@module-federation/webpack-bundler-runtime/adapters/remotes" did not resolve',
      ),
    ]);
  });

  it('errors on an external runtime package in composed mode', () => {
    const { errors } = checkFederationGraph({
      modules: [],
      externalUserRequests: ['@module-federation/runtime/compose', 'react'],
      composed: { adapters: [], bootstraps: 1 },
    });
    expect(errors).toEqual([
      expect.stringContaining(
        '"@module-federation/runtime/compose" is external',
      ),
    ]);
  });

  it('keeps the externalization diagnostic for an external bootstrap import', () => {
    const { errors } = checkFederationGraph({
      modules: [],
      externalUserRequests: [REMOTE],
      composed: {
        adapters: [],
        bootstraps: 1,
        imports: { [`${CORE}/remote`]: REMOTE },
        bootstrapImports: [{ request: REMOTE }],
      },
    });
    expect(errors).toEqual([
      expect.stringContaining(`"${REMOTE}" is external`),
    ]);
  });

  it('errors on an externalRuntime-shaped module by its import name', () => {
    // ExternalModule for externalRuntime: request '_FEDERATION_RUNTIME_CORE',
    // userRequest '@module-federation/runtime-core'.
    const { errors } = checkFederationGraph({
      modules: [],
      externalUserRequests: [CORE],
      composed: { adapters: [], bootstraps: 1 },
    });
    expect(errors).toEqual([expect.stringContaining(`"${CORE}" is external`)]);
  });

  it.each([
    '/nm/core/dist/shared.js',
    'loader!/nm/core/dist/shared.js?build=1',
    '\\nm\\core\\dist\\shared.js',
  ])('errors on an absolute runtime external request: %s', (request) => {
    const { errors, warnings } = checkFederationGraph({
      modules: [],
      externalUserRequests: [request, '/nm/core-other/dist/index.js'],
      family,
      composed: { adapters: [], bootstraps: 1 },
    });

    expect(errors).toEqual([
      expect.stringContaining(`"${request}" is external`),
    ]);
    expect(warnings).toEqual([]);
  });

  it('checks the exact selected paths when no package metadata is available', () => {
    const request = '/virtual/runtime-shared.mjs';
    const { errors } = checkFederationGraph({
      modules: [],
      externalUserRequests: [request],
      composed: {
        adapters: [],
        bootstraps: 1,
        imports: { [`${CORE}/shared`]: request },
      },
    });

    expect(errors).toEqual([
      expect.stringContaining(`"${request}" is external`),
    ]);
  });

  it.each([
    ['remote-module', 'remotes', 'remote', 'disableRemote'],
    ['consume-shared-module', 'consumes', 'shared', 'disableShared'],
    ['provide-module', 'share-scope', 'shared', 'disableShared'],
  ] as const)(
    'rejects a real %s operation whose required capability is disabled',
    (type, adapter, capability, option) => {
      const { errors, warnings } = checkFederationGraph({
        modules: [{ type }, { type }],
        externalUserRequests: [],
        composed: {
          adapters: [adapter, 'share-scope'],
          bootstraps: 1,
          plan: { remote: true, shared: true, [capability]: false },
        },
      });

      expect(errors).toEqual([
        expect.stringContaining(`experiments.optimization.${option}`),
      ]);
      expect(warnings).toEqual([]);
    },
  );

  it('allows disabled handlers behind container and share-scope stubs', () => {
    expect(
      checkFederationGraph({
        modules: [{ type: 'container-entry' }],
        externalUserRequests: [],
        composed: {
          // An adapter can be installed without any operation using it.
          adapters: ['container', 'share-scope', 'remotes', 'consumes'],
          bootstraps: 1,
          plan: { remote: false, shared: false },
        },
      }),
    ).toEqual({ errors: [], warnings: [] });
  });

  it('rejects a missing bootstrap even when no adapter is needed', () => {
    expect(
      checkFederationGraph({
        modules: [],
        externalUserRequests: [],
        composed: { adapters: [], bootstraps: 0 },
      }).errors,
    ).toEqual([expect.stringContaining('0 federation bootstraps')]);
  });

  it('rejects two bootstraps even when no adapter is missing', () => {
    expect(
      checkFederationGraph({
        modules: [],
        externalUserRequests: [],
        composed: { adapters: [], bootstraps: 2 },
      }),
    ).toEqual({
      errors: [expect.stringContaining('2 federation bootstraps')],
      warnings: [],
    });

    const { errors, warnings } = checkFederationGraph({
      modules: [{ type: 'remote-module' }],
      externalUserRequests: [],
      composed: { adapters: [], bootstraps: 2 },
    });
    expect(errors).toEqual([
      expect.stringContaining('"remotes" adapter'),
      expect.stringContaining('2 federation bootstraps'),
    ]);
    expect(warnings).toEqual([]);
  });

  it('warns once on a runtime package resolved outside the family', () => {
    const other = { name: CORE, root: '/nm/other-core' };
    const { warnings, errors } = checkFederationGraph({
      modules: [
        core('remote.js'),
        {
          type: 'javascript/esm',
          resource: '/nm/other-core/dist/a.js',
          package: other,
        },
        {
          type: 'javascript/esm',
          resource: '/nm/other-core/dist/b.js',
          package: other,
        },
        {
          type: 'javascript/esm',
          resource: '/x/react.js',
          package: { name: 'react', root: '/x' },
        },
      ],
      externalUserRequests: [],
      family,
    });
    expect(errors).toEqual([]);
    expect(warnings).toEqual([
      expect.stringContaining(
        `${CORE} resolved to /nm/other-core, outside the runtime family at /nm/core`,
      ),
    ]);
  });

  it('warns when one runtime package is resolved as both .cjs and .js', () => {
    const { warnings } = checkFederationGraph({
      modules: [core('remote.js'), core('index.cjs'), core('shared.js')],
      externalUserRequests: [],
      family,
    });
    expect(warnings).toEqual([
      expect.stringContaining(
        `${CORE} at /nm/core is in the graph as both .cjs and .js`,
      ),
    ]);
  });

  it('rejects a composed graph that contains another family or both formats', () => {
    const { errors, warnings } = checkFederationGraph({
      modules: [
        core('remote.js'),
        core('index.cjs'),
        {
          type: 'javascript/esm',
          resource: '/nm/other-core/dist/shared.js',
          package: { name: CORE, root: '/nm/other-core' },
        },
      ],
      externalUserRequests: [],
      family,
      composed: { adapters: [], bootstraps: 1 },
    });

    expect(errors).toEqual([
      expect.stringContaining('both .cjs and .js'),
      expect.stringContaining('outside the runtime family'),
    ]);
    expect(warnings).toEqual([]);
  });

  it.each([CORE, '/nm/core/dist/shared.js'])(
    'recognizes a renamed replacement from its original request: %s',
    (request) => {
      const { errors, warnings } = checkFederationGraph({
        modules: [
          {
            type: 'javascript/esm',
            request,
            resource: '/fork/dist/shared.js',
            package: { name: 'custom-core', root: '/fork' },
          },
        ],
        externalUserRequests: [],
        family,
        composed: {
          adapters: [],
          bootstraps: 1,
          imports: { [`${CORE}/shared`]: '/nm/core/dist/shared.js' },
        },
      });

      expect(errors).toEqual([
        expect.stringContaining('resolved to package "custom-core"'),
        expect.stringContaining('outside the runtime family'),
      ]);
      expect(warnings).toEqual([]);
    },
  );
});
