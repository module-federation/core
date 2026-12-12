/** @jest-environment node */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Stats, StatsModule } from 'webpack';
import { StatsPlugin } from '../src/StatsPlugin';
import { ModuleHandler } from '../src/ModuleHandler';

const createRequire = process.getBuiltinModule('module').createRequire;
const manifestRequire = createRequire(__filename);
const enhancedRequire = createRequire(
  path.resolve(__dirname, '../../enhanced/package.json'),
);
const compilers: [string, typeof import('webpack')][] = [
  ['5.104.1', manifestRequire('webpack')],
  ['5.112.2', enhancedRequire('webpack')],
];

describe.each(compilers)(
  'native webpack %s provider metadata',
  (version, webpack) => {
    it.each([
      ['shared-value', 'default'],
      ['@scope/shared-value', 'custom'],
    ])('emits the version of %s in scope %s', async (shareKey, shareScope) => {
      expect(webpack.version).toBe(version);
      const directory = await mkdtemp(path.join(__dirname, 'mf-provider-'));
      try {
        const request = path.join(
          directory,
          'node_modules/.pnpm/shared-value@1.0.0/node_modules',
          shareKey,
          'index.js',
        );
        await mkdir(path.dirname(request), { recursive: true });
        await writeFile(request, 'module.exports = "shared";');
        await writeFile(
          path.join(directory, 'package.json'),
          JSON.stringify({ name: 'provider-fixture', version: '1.0.0' }),
        );
        const compiler = webpack({
          context: directory,
          mode: 'development',
          entry: request,
          output: {
            path: path.join(directory, 'dist'),
            publicPath: '/',
            filename: 'main.js',
          },
          plugins: [
            new webpack.sharing.ProvideSharedPlugin({
              provides: {
                [request]: { shareKey, shareScope, version: '1.0.0' },
              },
            }),
          ],
        });
        new StatsPlugin(
          { name: 'host', dts: false },
          { pluginVersion: 'test', bundler: 'webpack' },
        ).apply(compiler);
        const result = await new Promise<Stats>((resolve, reject) => {
          compiler.run((error, stats) => {
            compiler.close((closeError) => {
              if (error || closeError || !stats || stats.hasErrors()) {
                reject(error ?? closeError ?? new Error(stats?.toString()));
              } else {
                resolve(stats);
              }
            });
          });
        });
        const providers = result
          .toJson({ all: false, modules: true })
          .modules!.filter((module) => module.moduleType === 'provide-module');
        expect(providers).toHaveLength(1);
        const expected = {
          id: `host:${shareKey}`,
          name: shareKey,
          version: '1.0.0',
          requiredVersion: '^1.0.0',
          ...(shareScope !== 'default' ? { shareScope } : {}),
        };
        for (const filename of ['mf-stats.json', 'mf-manifest.json']) {
          const artifact = JSON.parse(
            await readFile(path.join(directory, 'dist', filename), 'utf8'),
          );
          expect(artifact.shared).toEqual([expect.objectContaining(expected)]);
          expect(artifact.shared[0]).not.toHaveProperty('layer');
        }

        // A provider's metadata must remain correct when a consumer for the
        // same share is collected before or after it.
        const consumer: StatsModule = {
          moduleType: 'consume-shared-module',
          identifier: `consume-shared-module|${shareScope}|${shareKey}|=1.0.0|false|undefined|false|false`,
          layer: null,
        };
        for (const modules of [
          [...providers, consumer],
          [consumer, ...providers],
        ]) {
          const { sharedMap } = new ModuleHandler({ name: 'host' }, modules, {
            bundler: 'webpack',
          }).collect();
          expect(Object.values(sharedMap)).toEqual([
            expect.objectContaining(expected),
          ]);
        }
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    });
  },
);

it('keeps legacy webpack provider identifiers without readable stats names', () => {
  const { sharedMap } = new ModuleHandler(
    { name: 'host' },
    [
      {
        moduleType: 'provide-module',
        identifier:
          'provide module (default) @scope/shared-value@1.0.0 = /node_modules/.pnpm/shared-value@1.0.0/node_modules/@scope/shared-value/index.js',
      },
    ],
    { bundler: 'webpack' },
  ).collect();
  expect(sharedMap['@scope/shared-value']).toMatchObject({
    id: 'host:@scope/shared-value',
    name: '@scope/shared-value',
    version: '1.0.0',
  });
});

it.each([
  {
    name: 'a readable 5.112-style provider name',
    module: {
      moduleType: 'provide-module',
      identifier:
        'provide shared module (custom scope) pkg@2.0.0 = /abs/shared.js',
      name: 'provide shared module (custom scope) pkg@2.0.0 = ./shared.js',
    },
    expected: {
      name: 'pkg',
      version: '2.0.0',
      shareScope: 'custom scope',
    },
  },
  {
    name: 'a legacy provider identifier',
    module: {
      moduleType: 'provide-module',
      identifier: 'provide module (custom scope) pkg@2.0.0 = /abs/shared.js',
    },
    expected: {
      name: 'pkg',
      version: '2.0.0',
      shareScope: 'custom scope',
    },
  },
  {
    name: 'a custom scope with a layer',
    module: {
      moduleType: 'provide-module',
      identifier:
        'provide shared module (custom scope) (server) pkg@2.0.0 = /abs/shared.js',
      name: 'provide shared module (custom scope) (server) pkg@2.0.0 = ./shared.js',
      layer: 'server',
    },
    expected: {
      name: 'pkg',
      version: '2.0.0',
      shareScope: 'custom scope',
      layer: 'server',
    },
  },
])(
  'parses $name when the share scope contains spaces',
  ({ module, expected }) => {
    const { sharedMap } = new ModuleHandler({ name: 'host' }, [module], {
      bundler: 'webpack',
    }).collect();

    expect(Object.values(sharedMap)).toHaveLength(1);
    expect(Object.values(sharedMap)[0]).toMatchObject(expected);
  },
);

it('keeps enhanced provider layers from readable stats names', () => {
  const { sharedMap } = new ModuleHandler(
    { name: 'host' },
    [
      {
        moduleType: 'provide-module',
        identifier:
          'provide module (default) (server) shared-value@1.0.0 = /shared.js',
        name: 'provide shared module (default) (server) shared-value@1.0.0 = ./shared.js',
        layer: 'server',
      },
    ],
    { bundler: 'webpack' },
  ).collect();
  expect(Object.values(sharedMap)).toEqual([
    expect.objectContaining({
      name: 'shared-value',
      version: '1.0.0',
      layer: 'server',
    }),
  ]);
});

it('keeps Rspack structural identities when readable stats names are present', () => {
  const key = '10:s7:defaultl9:服务端4:b) c';
  const { sharedMap } = new ModuleHandler(
    { name: 'host' },
    [
      {
        moduleType: 'provide-module',
        identifier: `provide shared module (default) (服务端) b) c@1.0.0 = /shared.js [identity:${key}]`,
        name: 'provide shared module (default) (服务端) b) c@1.0.0 = ./shared.js',
      },
    ],
    { bundler: 'rspack' },
  ).collect();
  expect(sharedMap[key]).toMatchObject({
    id: `host:shared:${key}`,
    name: 'b) c',
    version: '1.0.0',
    layer: '服务端',
  });
});

it('records the provided version when a consumer requires a different one', () => {
  const provider = {
    moduleType: 'provide-module',
    identifier: 'provide module (default) pkg@2.0.0|./shared.js',
    name: 'provide shared module (default) pkg@2.0.0 = ./shared.js',
    layer: null,
  };
  const consumer = {
    moduleType: 'consume-shared-module',
    identifier:
      'consume-shared-module|default|pkg|=1.0.0|true|/virtual/shared.js|false|false',
    name: 'consume shared module (default) pkg@=1.0.0 (strict) (fallback: ./shared.js)',
    layer: null,
  };
  for (const modules of [
    [provider, consumer],
    [consumer, provider],
  ]) {
    const { sharedMap } = new ModuleHandler({ name: 'host' }, modules, {
      bundler: 'webpack',
    }).collect();
    expect(Object.values(sharedMap)).toEqual([
      expect.objectContaining({ name: 'pkg', version: '2.0.0' }),
    ]);
  }
});

it('keeps the Rspack structural name when the scope contains an equals sign', () => {
  const key = '15:s11:team = betal6:server4:b) c';
  const { sharedMap } = new ModuleHandler(
    { name: 'host' },
    [
      {
        moduleType: 'provide-module',
        identifier: `provide shared module (team = beta) (server) b) c@2.0.0 = /pkg.js [identity:${key}]`,
      },
    ],
    { bundler: 'rspack' },
  ).collect();
  expect(sharedMap[key]).toMatchObject({
    name: 'b) c',
    version: '2.0.0',
    shareScope: 'team = beta',
    layer: 'server',
  });
});
