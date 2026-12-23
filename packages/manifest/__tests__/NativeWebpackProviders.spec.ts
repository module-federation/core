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
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    });
  },
);

// Identifiers cannot represent these shares without ambiguity.
it.each(
  compilers.flatMap(([version, webpack]) =>
    [
      ['shared (custom)', 'default'],
      ['a) b@c', 'team | = (beta)'],
      ['pkg [identity:7:s1:an3:pkg]', 'my scope'],
    ].map(([shareKey, shareScope]) => ({
      version,
      webpack,
      shareKey,
      shareScope,
    })),
  ),
)(
  'native webpack $version emits share $shareKey in scope $shareScope',
  async ({ webpack, shareKey, shareScope }) => {
    const directory = await mkdtemp(path.join(__dirname, 'mf-provider-'));
    try {
      const request = path.join(directory, '(x) y@9.9.9', 'index.js');
      await mkdir(path.dirname(request), { recursive: true });
      await writeFile(request, 'module.exports = "shared";');
      await writeFile(
        path.join(directory, 'entry.js'),
        `require(${JSON.stringify(request)});`,
      );
      const share = { shareKey, shareScope, version: '2.0.0' };
      // The provided version wins over the version the consumer asks for.
      const shared = { [request]: { ...share, requiredVersion: '=1.0.0' } };
      const compiler = webpack({
        context: directory,
        mode: 'development',
        entry: './entry.js',
        output: { path: path.join(directory, 'dist'), publicPath: '/' },
        plugins: [new webpack.sharing.SharePlugin({ shareScope, shared })],
      });
      new StatsPlugin(
        { name: 'host', dts: false, shared },
        { pluginVersion: 'test', bundler: 'webpack' },
      ).apply(compiler);
      await new Promise<void>((resolve, reject) => {
        compiler.run((error, stats) => {
          compiler.close((closeError) => {
            if (error || closeError || !stats || stats.hasErrors())
              reject(error ?? closeError ?? new Error(stats?.toString()));
            else resolve();
          });
        });
      });
      for (const filename of ['mf-stats.json', 'mf-manifest.json']) {
        const artifact = JSON.parse(
          await readFile(path.join(directory, 'dist', filename), 'utf8'),
        );
        expect(artifact.shared).toEqual([
          expect.objectContaining({
            id: `host:${shareKey}`,
            name: shareKey,
            version: '2.0.0',
            requiredVersion: '=1.0.0',
            ...(shareScope !== 'default' ? { shareScope } : {}),
          }),
        ]);
        expect(artifact.shared[0].assets.js.sync).not.toHaveLength(0);
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
);

// Webpack reads the range from package.json, so the plugin options do not have
// it. Without a fallback, an exact range is the only source of a version.
it.each(
  compilers.flatMap(([version, webpack]) =>
    [
      ['1.2.3', ['1.2.3']],
      ['=1.2.3', ['1.2.3']],
      ['^1.2.3', []],
    ].map(([range, versions]) => ({ version, webpack, range, versions })),
  ),
)(
  'native webpack $version emits a share without a fallback for $range',
  async ({ webpack, range, versions }) => {
    const directory = await mkdtemp(path.join(__dirname, 'mf-consumer-'));
    try {
      await writeFile(
        path.join(directory, 'package.json'),
        JSON.stringify({ name: 'app', dependencies: { missing: range } }),
      );
      await writeFile(path.join(directory, 'entry.js'), 'require("missing");');
      const shared = { missing: { import: false as const } };
      const compiler = webpack({
        context: directory,
        mode: 'development',
        entry: './entry.js',
        output: { path: path.join(directory, 'dist'), publicPath: '/' },
        plugins: [new webpack.sharing.SharePlugin({ shared })],
      });
      new StatsPlugin(
        { name: 'host', dts: false, shared },
        { pluginVersion: 'test', bundler: 'webpack' },
      ).apply(compiler);
      await new Promise<void>((resolve, reject) => {
        compiler.run((error, stats) => {
          compiler.close((closeError) => {
            if (error || closeError || !stats || stats.hasErrors())
              reject(error ?? closeError ?? new Error(stats?.toString()));
            else resolve();
          });
        });
      });
      const { shared: rows } = JSON.parse(
        await readFile(path.join(directory, 'dist/mf-stats.json'), 'utf8'),
      );
      expect(rows.map((row: { version: string }) => row.version)).toEqual(
        versions,
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
);

// `pkg/` cannot be resolved, so only the `pkg` options know the version.
it.each(compilers)(
  'native webpack %s versions a prefix share without a fallback from its package',
  async (_version, webpack) => {
    const directory = await mkdtemp(path.join(__dirname, 'mf-prefix-'));
    try {
      await writeFile(
        path.join(directory, 'entry.js'),
        'require("@scope/pkg/a"); require("@scope/pkg/nested/b"); require("other/c");',
      );
      const packageEntry = path.join(directory, 'pkg/index.js');
      await mkdir(path.dirname(packageEntry));
      await writeFile(packageEntry, '');
      await writeFile(
        path.join(directory, 'pkg/package.json'),
        JSON.stringify({ name: '@scope/pkg', version: '1.4.0' }),
      );
      const range = { import: false as const, requiredVersion: '^1.0.0' };
      const shared = {
        '@scope/pkg': { ...range, packageName: packageEntry },
        '@scope/pkg/': { ...range, singleton: true },
        'other/': range,
      };
      const compiler = webpack({
        context: directory,
        mode: 'development',
        entry: './entry.js',
        output: { path: path.join(directory, 'dist'), publicPath: '/' },
        plugins: [new webpack.sharing.SharePlugin({ shared })],
      });
      new StatsPlugin(
        { name: 'host', dts: false, shared },
        { pluginVersion: 'test', bundler: 'webpack' },
      ).apply(compiler);
      await new Promise<void>((resolve, reject) => {
        compiler.run((error, stats) => {
          compiler.close((closeError) => {
            if (error || closeError || !stats || stats.hasErrors())
              reject(error ?? closeError ?? new Error(stats?.toString()));
            else resolve();
          });
        });
      });
      const { shared: rows } = JSON.parse(
        await readFile(path.join(directory, 'dist/mf-stats.json'), 'utf8'),
      );
      expect(rows).toEqual(
        ['@scope/pkg/a', '@scope/pkg/nested/b'].map((name) =>
          expect.objectContaining({ name, version: '1.4.0', singleton: true }),
        ),
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
);

it.each(compilers)(
  'fails when native webpack %s changes its shared module fields',
  async (version, webpack) => {
    const directory = await mkdtemp(path.join(__dirname, 'mf-provider-'));
    try {
      const request = path.join(directory, 'index.js');
      await writeFile(request, 'module.exports = "shared";');
      const compiler = webpack({
        context: directory,
        mode: 'development',
        entry: request,
        output: { path: path.join(directory, 'dist'), publicPath: '/' },
        plugins: [
          new webpack.sharing.ProvideSharedPlugin({
            provides: { [request]: { shareKey: 'pkg', version: '1.0.0' } },
          }),
        ],
      });
      compiler.hooks.compilation.tap('test', (compilation) => {
        compilation.hooks.afterCodeGeneration.tap('test', () => {
          for (const module of compilation.modules)
            if (module.type === 'provide-module')
              Reflect.deleteProperty(module, '_name');
        });
      });
      new StatsPlugin(
        { name: 'host', dts: false },
        { pluginVersion: 'test', bundler: 'webpack' },
      ).apply(compiler);
      await expect(
        new Promise<void>((resolve, reject) => {
          compiler.run((error) => {
            compiler.close(() => (error ? reject(error) : resolve()));
          });
        }),
      ).rejects.toThrow(
        `Cannot read shared module metadata from webpack ${version}: provide module (default)`,
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
);

it.each([
  {
    name: 'a provider',
    identifier: 'provide shared module (custom scope) pkg@2.0.0 = /shared.js',
    expected: { name: 'pkg', version: '2.0.0', shareScope: 'custom scope' },
  },
  {
    name: 'a provider with a layer',
    identifier:
      'provide shared module (custom scope) (server) pkg@2.0.0 = /shared.js',
    expected: {
      name: 'pkg',
      version: '2.0.0',
      shareScope: 'custom scope',
      layer: 'server',
    },
  },
])(
  'parses $name when the Rspack share scope contains spaces',
  ({ identifier, expected }) => {
    const { sharedMap } = new ModuleHandler({ name: 'host' }, [
      { moduleType: 'provide-module', identifier },
    ]).collect();
    expect(Object.values(sharedMap)).toEqual([
      expect.objectContaining(expected),
    ]);
  },
);

it('keeps Rspack structural identities when readable stats names are present', () => {
  const key = '10:s7:defaultl9:服务端4:b) c';
  const { sharedMap } = new ModuleHandler({ name: 'host' }, [
    {
      moduleType: 'provide-module',
      identifier: `provide shared module (default) (服务端) b) c@1.0.0 = /shared.js [identity:${key}]`,
      name: 'provide shared module (default) (服务端) b) c@1.0.0 = ./shared.js',
    },
  ]).collect();
  expect(sharedMap[key]).toMatchObject({
    id: `host:shared:${key}`,
    name: 'b) c',
    version: '1.0.0',
    layer: '服务端',
  });
});

it('records the Rspack provider version when a consumer requires a different one', () => {
  const provider = {
    moduleType: 'provide-module',
    identifier: 'provide shared module (default) pkg@2.0.0 = ./shared.js',
  };
  const consumer = {
    moduleType: 'consume-shared-module',
    identifier:
      'consume shared module (default) pkg@=1.0.0 (strict) (fallback: ./shared.js)',
  };
  for (const modules of [
    [provider, consumer],
    [consumer, provider],
  ]) {
    const { sharedMap } = new ModuleHandler(
      { name: 'host' },
      modules,
    ).collect();
    expect(Object.values(sharedMap)).toEqual([
      expect.objectContaining({ name: 'pkg', version: '2.0.0' }),
    ]);
  }
});

it('keeps the Rspack structural name when the scope contains an equals sign', () => {
  const key = '15:s11:team = betal6:server4:b) c';
  const { sharedMap } = new ModuleHandler({ name: 'host' }, [
    {
      moduleType: 'provide-module',
      identifier: `provide shared module (team = beta) (server) b) c@2.0.0 = /pkg.js [identity:${key}]`,
    },
  ]).collect();
  expect(sharedMap[key]).toMatchObject({
    name: 'b) c',
    version: '2.0.0',
    shareScope: 'team = beta',
    layer: 'server',
  });
});
