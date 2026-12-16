/**
 * @jest-environment node
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  RUNTIME_FAMILY,
  resolveRuntimeFamily,
} from '../../src/composition/family';
import { selectMode, type ModeInputs } from '../../src/composition/selectMode';
import { planComposition } from '../../src/composition/plan';
import { resolveImports } from '../../src/composition/resolveImports';
import { composableFamily, dualExports, packageDir, tempDir } from './fixtures';

const RUNTIME = '@module-federation/runtime';
const WBR = '@module-federation/webpack-bundler-runtime';
const composable = () => resolveRuntimeFamily(composableFamily(tempDir()));
const legacyReason = async (inputs: ModeInputs, family = composable()) => {
  const mode = await selectMode(family, inputs);
  return mode.mode === 'legacy' ? mode.reason : undefined;
};
const unsupportedReason = async (family: ReturnType<typeof composable>) => {
  const mode = await selectMode(family, {});
  return mode.mode === 'unsupported' ? mode.reason : undefined;
};

describe('selectMode', () => {
  it('can opt out even if composition exports are missing', async () => {
    const root = composableFamily(tempDir(), {
      [RUNTIME]: { exports: dualExports(['.']) },
    });
    expect(
      await selectMode(resolveRuntimeFamily(root), {
        experiments: { composedRuntime: false },
      }),
    ).toMatchObject({ mode: 'legacy', requested: true });
  });

  it('composes a family that exports every required subpath', async () => {
    expect(await selectMode(composable(), {})).toEqual({ mode: 'composed' });
  });

  it.each([
    [WBR, './compose'],
    [RUNTIME, './instance'],
  ] as const)('rejects a partial upgrade of %s', async (pkg, missing) => {
    const root = composableFamily(tempDir(), {
      [pkg]: {
        exports: dualExports(
          RUNTIME_FAMILY[pkg].filter((key) => key !== missing),
        ),
      },
    });
    expect(await unsupportedReason(resolveRuntimeFamily(root))).toContain(
      `does not export "${missing}"`,
    );
  });

  it('rejects a custom runtime that lacks its ESM root', async () => {
    const root = composableFamily(tempDir(), {
      [RUNTIME]: { exports: dualExports(['./compose']) },
    });
    expect(await unsupportedReason(resolveRuntimeFamily(root))).toContain(
      'does not export "./bundler-interop"',
    );
  });

  it('rejects a runtime root that only supports require', async () => {
    const root = composableFamily(tempDir(), {
      [RUNTIME]: {
        exports: {
          ...dualExports(RUNTIME_FAMILY[RUNTIME]),
          './bundler-interop': { require: './dist/bundler-interop.cjs' },
        },
      },
    });
    expect(await unsupportedReason(resolveRuntimeFamily(root))).toMatch(
      /runtime\/bundler-interop.*cannot be imported for composition/,
    );
  });

  it.each([
    ['require-only', { require: './dist/compose.cjs' }],
    ['node-only', { node: './dist/compose.js' }],
    ['disabled', false],
    ['null', null],
  ])('rejects a %s composition export', async (_, target) => {
    const root = composableFamily(tempDir(), {
      [WBR]: {
        exports: { ...dualExports(RUNTIME_FAMILY[WBR]), './compose': target },
      },
    });

    expect(require.resolve(WBR, { paths: [root] })).toMatch(/index\.cjs$/);
    expect(await unsupportedReason(resolveRuntimeFamily(root))).toMatch(
      /webpack-bundler-runtime\/compose.*cannot be imported for composition/,
    );
  });

  it('rejects a composition export that points to a missing file', async () => {
    const root = composableFamily(tempDir());
    fs.unlinkSync(path.join(packageDir(root, WBR), 'dist/compose.js'));

    expect(await unsupportedReason(resolveRuntimeFamily(root))).toMatch(
      /webpack-bundler-runtime\/compose.*cannot be imported for composition/,
    );
  });

  it('checks capabilities outside the selected platform as part of the whole family', async () => {
    const root = composableFamily(tempDir());
    fs.unlinkSync(
      path.join(
        packageDir(root, '@module-federation/runtime-core'),
        'dist/platform/node.js',
      ),
    );

    expect(await unsupportedReason(resolveRuntimeFamily(root))).toMatch(
      /runtime-core\/platform\/node.*cannot be imported for composition/,
    );
  });

  it('uses the full runtime for older runtime-tools with an actionable diagnostic', async () => {
    const store = path.resolve(__dirname, '../../../../node_modules/.pnpm');
    const [older] = fs
      .readdirSync(store)
      .filter((dir) =>
        /^@module-federation\+runtime-tools@2\.\d+\.\d+$/.test(dir),
      );
    expect(older).toBeDefined();

    const reason = await legacyReason(
      {},
      resolveRuntimeFamily(
        path.join(
          store,
          older,
          'node_modules/@module-federation/runtime-tools',
        ),
      ),
    );

    expect(reason).toMatch(
      /@module-federation\/webpack-bundler-runtime at .* does not export "\.\/compose"/,
    );
    expect(reason).toContain(
      'install aligned @module-federation runtime packages that provide the required composition exports',
    );
    expect(reason).not.toMatch(
      /\d+\.\d+\.\d+.*or newer|release that added them/,
    );
  });

  it('does not count a "./*" pattern as the required key', async () => {
    const root = composableFamily(tempDir(), {
      '@module-federation/runtime-core': {
        exports: { '.': './dist/index.js', './*': './dist/*.js' },
      },
    });
    expect(await unsupportedReason(resolveRuntimeFamily(root))).toMatch(
      /runtime-core at .* does not export "\.\/kernel"/,
    );
  });

  it('rejects a member with another name', async () => {
    const root = composableFamily(tempDir(), {
      '@module-federation/runtime-core': { name: 'runtime-core-fork' },
    });
    const reason = await unsupportedReason(resolveRuntimeFamily(root));
    expect(reason).toMatch(/is named "runtime-core-fork"/);
    expect(reason).not.toContain('install aligned');
  });

  it('rejects a member that does not resolve', async () => {
    const root = composableFamily(tempDir());
    fs.rmSync(packageDir(root, '@module-federation/sdk'), { recursive: true });
    const reason = await unsupportedReason(resolveRuntimeFamily(root));
    expect(reason).toMatch(
      /@module-federation\/sdk could not be resolved from/,
    );
    expect(reason).not.toContain('install aligned');
  });

  it('rejects an exports string with no subpath keys', async () => {
    const root = composableFamily(tempDir(), {
      '@module-federation/runtime': { exports: './dist/index.js' as never },
    });
    expect(await unsupportedReason(resolveRuntimeFamily(root))).toMatch(
      /runtime at .* does not export "\.\/compose"/,
    );
  });

  it.each([
    ['externalRuntime', { externalRuntime: true }],
    ['provideExternalRuntime', { provideExternalRuntime: true }],
  ])('selects legacy on experiments.%s', async (_, experiments) => {
    expect(await selectMode(composable(), { experiments })).toEqual({
      mode: 'legacy',
      reason: expect.stringMatching(/experiments\./),
      requested: true,
    });
  });

  describe('externals', () => {
    it.each(['named', 'absolute'])(
      'checks the %s request of a selected capability',
      async (form) => {
        const family = composable();
        const plan = planComposition([], 'web');
        const name = '@module-federation/runtime-core/shared';
        const request =
          form === 'named' ? name : resolveImports(plan, family)[name];

        expect(
          await legacyReason(
            {
              plan,
              externals: async (data: { request: string }) =>
                data.request === request ? 'mfShared' : undefined,
            },
            family,
          ),
        ).toBe(`${request} is externalized`);
      },
    );

    it.each(['compose', 'instance'])(
      'checks named and resolved runtime/%s imports made by the bootstrap',
      async (entry) => {
        const family = composable();
        const plan = planComposition([], 'web');
        const root = family.members[RUNTIME]!.root;
        for (const request of [
          RUNTIME + '/' + entry,
          path.join(root, 'dist', entry + '.js'),
        ]) {
          expect(await legacyReason({ plan, externals: request }, family)).toBe(
            `${request} is externalized`,
          );
        }
      },
    );

    it('does not probe an unused platform as though it were imported', async () => {
      expect(
        await legacyReason({
          plan: planComposition([], 'web'),
          externals: /^@module-federation\/runtime-core\/platform\/node$/,
        }),
      ).toBeUndefined();
    });

    it('does not consume or retain the state of a global external regexp', async () => {
      const externals = /^@module-federation\/runtime-tools$/g;
      externals.lastIndex = 7;

      expect(await legacyReason({ externals })).toContain('is externalized');
      expect(await legacyReason({ externals })).toContain('is externalized');
      expect(externals.lastIndex).toBe(7);
    });

    const cases: [string, ModeInputs['externals']][] = [
      ['a string', RUNTIME],
      ['an object key', { [RUNTIME]: 'mf' }],
      ['a RegExp', /^@module-federation\/runtime-core$/],
      ['an array item', ['react', { '@module-federation/sdk': 'sdk' }]],
      [
        'a promise-returning function',
        ({ request }: { request: string }) =>
          request === RUNTIME
            ? Promise.resolve('mf')
            : Promise.resolve(undefined),
      ],
      [
        'a callback function',
        (
          { request }: { request: string },
          callback: (err?: Error | null, value?: string) => void,
        ) => callback(null, request === RUNTIME ? 'mf' : undefined),
      ],
      [
        'a callback function with a defaulted callback',
        (
          { request }: { request: string },
          callback: (err?: Error | null, value?: string) => void = () => {},
        ) => {
          setTimeout(() =>
            callback(null, request === RUNTIME ? 'mf' : undefined),
          );
        },
      ],
      [
        'an async function',
        async ({ request }: { request: string }) =>
          request === RUNTIME ? 'mf' : undefined,
      ],
      [
        'a deprecated three-argument function',
        (
          _context: string,
          request: string,
          callback: (err?: Error | null, value?: string) => void,
        ) => callback(null, request === RUNTIME ? 'mf' : undefined),
      ],
    ];

    it.each(cases)(
      'selects legacy when %s externalizes a family package',
      async (_, externals) => {
        expect(await legacyReason({ externals })).toMatch(/is externalized/);
      },
    );

    it('passes the request and context to function externals', async () => {
      const seen: unknown[] = [];
      await selectMode(composable(), {
        context: '/app',
        externals: async (data: unknown) => {
          seen.push(data);
          return undefined;
        },
      });
      expect(seen).toContainEqual(
        expect.objectContaining({
          request: RUNTIME,
          context: '/app',
          contextInfo: { issuer: '', issuerLayer: null, compiler: undefined },
        }),
      );
    });

    it.each([
      [
        'unrelated externals',
        ['react', /^lodash/, { vue: 'Vue' }, async () => undefined],
      ],
      ['a false object value', { [RUNTIME]: false }],
      ['a subpath-only regexp', /^@module-federation\/runtime\/helpers$/],
    ])('composes with %s', async (_, externals) => {
      expect(
        await legacyReason({ externals: externals as ModeInputs['externals'] }),
      ).toBeUndefined();
    });

    it.each([
      ['a named layer', { byLayer: { ssr: { [RUNTIME]: 'mf' } } }],
      [
        'the default layer',
        { vue: 'Vue', byLayer: { default: { [RUNTIME]: 'mf' } } },
      ],
    ])(
      'selects legacy when byLayer externalizes a family package in %s',
      async (_, externals) => {
        expect(await legacyReason({ externals })).toMatch(/is externalized/);
      },
    );

    it('composes when no byLayer layer externalizes a family package', async () => {
      expect(
        await legacyReason({
          externals: { byLayer: { ssr: { react: 'React', [RUNTIME]: false } } },
        }),
      ).toBeUndefined();
    });

    it('selects legacy when byLayer is a function, whose layers cannot be listed', async () => {
      expect(
        await legacyReason({ externals: { byLayer: () => ({}) } }),
      ).toMatch(/byLayer/);
    });

    it('composes with a function external that reads contextInfo.issuerLayer', async () => {
      expect(
        await legacyReason({
          externals: (
            { contextInfo }: { contextInfo: { issuerLayer: string | null } },
            callback: (err?: Error | null, value?: string) => void,
          ) =>
            callback(null, contextInfo.issuerLayer === 'rsc' ? 'x' : undefined),
        }),
      ).toBeUndefined();
    });

    it('selects legacy when a function external needs to resolve', async () => {
      expect(
        await legacyReason({
          externals: async ({
            getResolve,
            request,
          }: {
            getResolve: () => (
              context: string,
              request: string,
            ) => Promise<string>;
            request: string;
          }) => getResolve()('/app', request),
        }),
      ).toMatch(/cannot resolve/);
    });

    it('selects legacy when a function external throws', async () => {
      expect(
        await legacyReason({
          externals: () => {
            throw new Error('boom');
          },
        }),
      ).toMatch(/boom/);
    });
  });

  describe('alias', () => {
    it.each([
      ['an exact key', { [RUNTIME]: '/fork/runtime' }],
      ['an exact-match key', { [`${RUNTIME}$`]: '/fork/runtime' }],
      [
        'a subpath key',
        { '@module-federation/runtime-core/remote': '/fork/remote' },
      ],
      ['a scope key', { '@module-federation': '/fork' }],
      ['a false value', { '@module-federation/sdk': false }],
      ['the array form', [{ name: RUNTIME, alias: '/fork/runtime' }]],
    ] as [string, ModeInputs['alias']][])(
      'selects legacy on %s',
      async (_, alias) => {
        expect(await legacyReason({ alias })).toMatch(/is aliased/);
      },
    );

    it('ignores aliases whose value is exempt', async () => {
      expect(
        await legacyReason({
          alias: {
            [RUNTIME]: '/computed/runtime.js',
            '@module-federation/webpack-bundler-runtime': ['/virtual/plan.mjs'],
            react: '/x/react',
            '@module-federation/runtime-toolsx': '/x',
          },
          aliasExemptions: ['/computed/runtime.js', '/virtual/plan.mjs'],
        }),
      ).toBeUndefined();
    });
  });

  it('selects legacy when the caller reports VirtualModulesPlugin missing', async () => {
    expect(await legacyReason({ virtualModulesPlugin: false })).toMatch(
      /VirtualModulesPlugin/,
    );
    expect(await legacyReason({ virtualModulesPlugin: true })).toBeUndefined();
  });
});
