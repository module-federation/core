import { execFile } from 'child_process';
import fs from 'fs';
import http from 'http';
import { createRequire } from 'module';
import { memfs } from 'memfs';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import { resolveRuntimeFamily } from '@module-federation/managers';
import { normalizeWebpackPath } from '@module-federation/sdk/normalize-webpack-path';
import ModuleFederationPlugin from '../../../src/lib/container/ModuleFederationPlugin';
import ContainerReferencePlugin from '../../../src/lib/container/ContainerReferencePlugin';
import FederationCompositionPlugin, {
  COVERED_BY_OPTIONS,
} from '../../../src/lib/container/runtime/FederationCompositionPlugin';

const webpack = require(
  normalizeWebpackPath('webpack'),
) as typeof import('webpack');

const pnpmStore = path.resolve(__dirname, '../../../../../node_modules/.pnpm');
const olderRuntimeTools = () => {
  const [older] = fs
    .readdirSync(pnpmStore)
    .filter((dir) =>
      /^@module-federation\+runtime-tools@2\.\d+\.\d+$/.test(dir),
    );
  return path.join(
    pnpmStore,
    older,
    'node_modules/@module-federation/runtime-tools',
  );
};

const COMPOSE = /webpack-bundler-runtime[\\/]dist[\\/]compose\.js$/;
const REMOTES_ADAPTER =
  /webpack-bundler-runtime[\\/]dist[\\/]adapters[\\/]remotes\.js$/;

let dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
});

function fixture(files: Record<string, string>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-composition-'));
  dirs.push(dir);
  for (const [file, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), content);
  }
  return dir;
}

function customRuntime(
  context: string,
  composition: 'require-only' | 'missing',
) {
  const family = resolveRuntimeFamily(__dirname);
  for (const [name, member] of Object.entries(family.members)) {
    const target = path.join(context, 'node_modules', name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    if (
      name !== '@module-federation/runtime-tools' &&
      name !== '@module-federation/webpack-bundler-runtime'
    ) {
      fs.symlinkSync(member.root, target, 'junction');
      continue;
    }
    fs.mkdirSync(target, { recursive: true });
    fs.cpSync(path.join(member.root, 'dist'), path.join(target, 'dist'), {
      recursive: true,
    });
    const manifest = JSON.parse(
      fs.readFileSync(path.join(member.root, 'package.json'), 'utf8'),
    );
    if (name === '@module-federation/webpack-bundler-runtime') {
      // The copied package still needs its declared non-family dependency.
      const errorCodesEntry = createRequire(
        path.join(member.root, 'package.json'),
      ).resolve('@module-federation/error-codes');
      const errorCodesRoot = path.dirname(path.dirname(errorCodesEntry));
      expect(
        JSON.parse(
          fs.readFileSync(path.join(errorCodesRoot, 'package.json'), 'utf8'),
        ).name,
      ).toBe('@module-federation/error-codes');
      fs.symlinkSync(
        errorCodesRoot,
        path.join(context, 'node_modules/@module-federation/error-codes'),
        'junction',
      );
      manifest.exports['./compose'] =
        composition === 'require-only'
          ? { require: manifest.exports['./compose'].require }
          : { import: './dist/missing-compose.js' };
    }
    fs.writeFileSync(
      path.join(target, 'package.json'),
      JSON.stringify(manifest),
    );
  }
  return path.join(context, 'node_modules/@module-federation/runtime-tools');
}

function compile(context: string, config: Record<string, unknown>) {
  const outputPath =
    (config.output as { path?: string })?.path ??
    path.join(context, `dist-${dirs.length}-${Math.random()}`);
  return new Promise<{
    stats: any;
    output: Record<string, string>;
    outputPath: string;
  }>((resolve, reject) => {
    webpack(
      {
        context,
        mode: 'production',
        devtool: false,
        // Two builds of one checkout can otherwise concatenate around different roots.
        parallelism: 1,
        target: 'async-node',
        entry: './index.js',
        optimization: { minimize: false },
        ...config,
        output: {
          path: outputPath,
          uniqueName: 'composition-unit',
          ...(config.output as object),
        },
      },
      (err, stats) => {
        if (err) return reject(err);
        const output = {};
        const files = fs.existsSync(outputPath)
          ? fs.readdirSync(outputPath)
          : [];
        for (const file of files.sort()) {
          if (file.endsWith('.js'))
            output[file] = fs.readFileSync(path.join(outputPath, file), 'utf8');
        }
        resolve({
          stats: stats.toJson({
            all: false,
            errors: true,
            warnings: true,
            modules: true,
            nestedModules: true,
          }),
          output,
          outputPath,
        });
      },
    );
  });
}

const moduleNames = (stats) => {
  const names = [];
  const visit = (modules = []) => {
    for (const module of modules) {
      if (module.nameForCondition) names.push(module.nameForCondition);
      visit(module.modules);
    }
  };
  visit(stats.modules);
  return names;
};

const messages = (list) => list.map(({ message }) => message);

// The built package is a second copy of enhanced next to the source under test.
const loadSecondCopy = () =>
  createRequire(__filename)(
    '../../../dist/src/lib/container/ContainerReferencePlugin',
  ).default;
const loadSecondOwner = () =>
  createRequire(__filename)(
    '../../../dist/src/lib/container/ModuleFederationPlugin',
  ).default as typeof ModuleFederationPlugin;

describe('FederationCompositionPlugin', () => {
  const host = (
    experiments,
    extra = {},
    Constructor = ModuleFederationPlugin,
  ) =>
    new Constructor({
      name: 'composition_host',
      remotes: { remote: 'remote@http://localhost:3001/remoteEntry.js' },
      dts: false,
      manifest: false,
      experiments,
      ...extra,
    });

  it('resolves a fresh composed entry when dev middleware replaces the output filesystem', async () => {
    const context = fixture({ 'index.js': 'export default 1;' });
    const { fs: output } = memfs();
    const name = `dev_${path.basename(context)}`;
    const { stats, outputPath } = await compile(context, {
      mode: 'development',
      plugins: [
        host({}, { name }),
        {
          apply(compiler) {
            compiler.hooks.beforeRun.tap('in-memory output', () => {
              compiler.outputFileSystem = output;
            });
          },
        },
      ],
    });

    expect(messages(stats.errors)).toEqual([]);
    expect(moduleNames(stats).some((resource) => COMPOSE.test(resource))).toBe(
      true,
    );
    expect(
      output.readFileSync(path.join(outputPath, 'main.js'), 'utf8'),
    ).toContain(name);
  });

  it('rejects a provider without consumers when sharing is disabled', async () => {
    const context = fixture({
      'index.js': 'export default 1;',
      'value.js': 'export default 42;',
    });
    const { stats } = await compile(context, {
      plugins: [
        host(
          {
            optimization: { disableShared: true, disableRemote: true },
          },
          {
            remotes: {},
            exposes: { './Probe': './index.js' },
            shared: {
              './value.js': {
                shareKey: 'value',
                version: '1.0.0',
                eager: true,
                requiredVersion: false,
              },
            },
          },
        ),
      ],
    });

    expect(messages(stats.errors)).toEqual([
      expect.stringMatching(/provide-module.*disableShared/),
    ]);
  });

  it('restores a newly generated composed bootstrap from the next disk cache build', async () => {
    const context = fixture({ 'index.js': 'export default 1;' });
    // A unique name prevents a previous test run from pre-creating the entry.
    const name = `cold_cache_${path.basename(context)}`;
    const entries: { resource: string; built: boolean }[] = [];
    const recordEntries = {
      apply(compiler) {
        compiler.hooks.done.tap(
          'record composed entry cache',
          ({ compilation }) => {
            for (const module of compilation.modules) {
              if (
                module.resource?.includes(
                  `${path.sep}.federation${path.sep}entry.`,
                )
              ) {
                entries.push({
                  resource: module.resource,
                  built: compilation.builtModules.has(module),
                });
              }
            }
          },
        );
      },
    };
    const build = (disableShared = false) =>
      compile(context, {
        mode: 'development',
        cache: {
          type: 'filesystem',
          cacheDirectory: path.join(context, 'cache'),
        },
        output: { path: path.join(context, 'dist') },
        plugins: [
          host({ optimization: { disableShared } }, { name, remotes: {} }),
          recordEntries,
        ],
      });

    const cold = await build();
    const warm = await build();
    expect(messages(cold.stats.errors)).toEqual([]);
    expect(messages(warm.stats.errors)).toEqual([]);
    expect(cold.output['main.js']).toContain(name);
    expect(warm.output).toEqual(cold.output);
    expect(entries).toHaveLength(2);
    expect(entries).toEqual([
      { resource: expect.any(String), built: true },
      { resource: entries[0].resource, built: false },
    ]);

    const changed = await build(true);
    expect(messages(changed.stats.errors)).toEqual([]);
    expect(entries[2].built).toBe(true);
    expect(entries[2].resource).not.toBe(entries[0].resource);
  });

  it('falls back for an older runtime family and names the missing exports', async () => {
    const context = fixture({ 'index.js': 'export default 1;' });
    const { stats } = await compile(context, {
      optimization: { minimize: false, emitOnErrors: true },
      plugins: [host(undefined, { implementation: olderRuntimeTools() })],
    });

    expect(messages(stats.errors)).toEqual([]);
    expect(moduleNames(stats).some((name) => COMPOSE.test(name))).toBe(false);
    expect(messages(stats.warnings)).toEqual([
      expect.stringContaining(
        'does not export "./compose": the installed runtime family lacks the subpath exports this build needs; install aligned @module-federation runtime packages that provide the required composition exports',
      ),
    ]);
  });

  it('uses the full runtime when composition is explicitly disabled', async () => {
    const context = fixture({ 'index.js': 'export default 1;' });
    const { stats } = await compile(context, {
      plugins: [host({ composedRuntime: false })],
    });
    expect(messages(stats.errors)).toEqual([]);
    expect(messages(stats.warnings)).toEqual([]);
    expect(moduleNames(stats).some((name) => COMPOSE.test(name))).toBe(false);
    expect(
      moduleNames(stats).some((name) =>
        /webpack-bundler-runtime\/dist\/index\./.test(name),
      ),
    ).toBe(true);
  });

  it('keeps the full bootstrap without a warning for experiments.externalRuntime', async () => {
    const context = fixture({ 'index.js': 'export default 1;' });
    const { stats } = await compile(context, {
      plugins: [host({ externalRuntime: true })],
    });
    expect(messages(stats.errors)).toEqual([]);
    expect(
      moduleNames(stats).filter((name) =>
        /runtime-core\/dist\/kernel\./.test(name),
      ),
    ).toEqual([]);

    expect(messages(stats.warnings)).toEqual([]);
    expect(moduleNames(stats).some((name) => COMPOSE.test(name))).toBe(false);
  });

  it.each(['require-only', 'missing'] as const)(
    'fails the build for a %s composition target',
    async (composition) => {
      const context = fixture({ 'index.js': 'export default 1;' });
      const implementation = customRuntime(context, composition);
      const { stats } = await compile(context, {
        plugins: [host(undefined, { implementation })],
      });

      expect(messages(stats.errors)).toEqual([
        expect.stringMatching(
          /^The federation runtime cannot be composed: @module-federation\/webpack-bundler-runtime\/compose cannot be imported for composition/,
        ),
      ]);
      expect(messages(stats.warnings)).toEqual([]);
    },
  );

  it.each(['compose', 'instance'])(
    'uses the full bootstrap for a configured runtime/%s external',
    async (entry) => {
      const context = fixture({ 'index.js': 'export default 1;' });
      const request = '@module-federation/runtime/' + entry;
      const { stats } = await compile(context, {
        externals: { [request]: 'var {}' },
        plugins: [host()],
      });
      expect(messages(stats.errors)).toEqual([]);
      expect(messages(stats.warnings)).toEqual([
        expect.stringContaining(request + ' is externalized'),
      ]);
      expect(moduleNames(stats).some((name) => COMPOSE.test(name))).toBe(false);
    },
  );

  it('selects legacy when a function external names runtime-core', async () => {
    const context = fixture({ 'index.js': 'export default 1;' });
    const { stats } = await compile(context, {
      externals: [
        ({ request }, callback) =>
          request === '@module-federation/runtime-core'
            ? callback(null, 'var {}')
            : callback(),
      ],
      plugins: [host()],
    });

    expect(messages(stats.warnings)).toEqual([
      expect.stringMatching(
        /because @module-federation\/runtime-core is externalized/,
      ),
    ]);
    expect(moduleNames(stats).some((name) => COMPOSE.test(name))).toBe(false);
  });

  it.each(['externalRuntime', 'provideExternalRuntime'] as const)(
    'explains that disable options cannot prune the full runtime requested by %s',
    async (option) => {
      const context = fixture({ 'index.js': 'export default 1;' });
      const { stats } = await compile(context, {
        plugins: [
          host({
            [option]: true,
            optimization: { disableShared: true, disableSnapshot: true },
          }),
        ],
      });
      expect(messages(stats.errors)).toEqual([]);
      expect(messages(stats.warnings).join('\n')).toContain(
        'The disableShared, disableSnapshot options do not prune the full runtime selected for this build',
      );
    },
  );

  it('explains ineffective disable options when a user alias selects the full runtime', async () => {
    const context = fixture({ 'index.js': 'export default 1;' });
    const { stats } = await compile(context, {
      resolve: {
        alias: {
          '@module-federation/runtime$': path.join(
            path.dirname(require.resolve('@module-federation/runtime')),
            'index.js',
          ),
        },
      },
      plugins: [
        host({
          optimization: { disableShared: true, disableSnapshot: true },
        }),
      ],
    });

    expect(messages(stats.warnings)).toEqual([
      expect.stringMatching(
        /because @module-federation\/runtime is aliased by resolve\.alias\["@module-federation\/runtime\$"\]/,
      ),
    ]);
    expect(messages(stats.warnings).join('\n')).toContain(
      'The disableShared, disableSnapshot options do not prune the full runtime selected for this build',
    );
    expect(moduleNames(stats).some((name) => COMPOSE.test(name))).toBe(false);
  });

  it.each([
    ['the composed bootstrap', {}],
    [
      'the full bootstrap a user alias selects',
      {
        resolve: {
          alias: {
            '@module-federation/runtime$': path.join(
              path.dirname(require.resolve('@module-federation/runtime')),
              'index.js',
            ),
          },
        },
      },
    ],
  ])(
    'registers the share scope of %s under name:version',
    async (_, config) => {
      const previous = process.env['MF_BUILD_VERSION'];
      process.env['MF_BUILD_VERSION'] = '9.9.9';
      try {
        const context = fixture({ 'index.js': 'export default 1;' });
        const { stats, outputPath } = await compile(context, {
          ...config,
          plugins: [host()],
        });
        expect(messages(stats.errors)).toEqual([]);
        const { stdout } = await promisify(execFile)(process.execPath, [
          '-e',
          `require(${JSON.stringify(path.join(outputPath, 'main.js'))});
          console.log(JSON.stringify(Object.keys(globalThis.__FEDERATION__.__SHARE__)));`,
        ]);
        expect(JSON.parse(stdout)).toEqual(['composition_host:9.9.9']);
      } finally {
        if (previous === undefined) delete process.env['MF_BUILD_VERSION'];
        else process.env['MF_BUILD_VERSION'] = previous;
      }
    },
  );

  it('emits ENV_TARGET but no capability or build-id define', async () => {
    const context = fixture({
      'index.js':
        'export default [typeof FEDERATION_BUILD_IDENTIFIER, typeof FEDERATION_OPTIMIZE_NO_SHARED, ENV_TARGET];',
    });
    const { stats, output } = await compile(context, {
      plugins: [host({ optimization: { target: 'web' } })],
    });

    expect(messages(stats.errors)).toEqual([]);
    expect(output['main.js']).toContain(
      '[typeof FEDERATION_BUILD_IDENTIFIER, typeof FEDERATION_OPTIMIZE_NO_SHARED, "web"]',
    );
  });

  it('plans once across two copies of enhanced', async () => {
    const OtherContainerReferencePlugin = loadSecondCopy();
    const context = fixture({ 'index.js': 'export default 1;' });
    const { stats } = await compile(context, {
      plugins: [
        new ModuleFederationPlugin({
          name: 'composition_host',
          exposes: { './index': './index.js' },
          dts: false,
          manifest: false,
        }),
        new OtherContainerReferencePlugin({
          remoteType: 'script',
          remotes: { remote: 'remote@http://localhost:3001/remoteEntry.js' },
        }),
      ],
    });

    expect(OtherContainerReferencePlugin).not.toBe(ContainerReferencePlugin);
    expect(messages(stats.errors)).toEqual([]);
    expect(messages(stats.warnings)).toEqual([]);
    expect(moduleNames(stats).some((name) => REMOTES_ADAPTER.test(name))).toBe(
      true,
    );
  });

  it('accepts equivalent family entry and directory anchors from two owners', async () => {
    const context = fixture({ 'index.js': 'export default 1;' });
    const family = resolveRuntimeFamily(__dirname);
    const implementation =
      family.members['@module-federation/runtime-tools']!.root;
    const { stats } = await compile(context, {
      plugins: [
        host({}, { name: 'first', implementation }),
        host(
          {},
          {
            name: 'second',
            implementation: require.resolve(
              '@module-federation/runtime-tools',
              {
                paths: [implementation],
              },
            ),
          },
        ),
      ],
    });

    expect(messages(stats.errors)).toEqual([]);
    expect(
      moduleNames(stats).filter((name) => COMPOSE.test(name)),
    ).toHaveLength(1);
  });

  it.each([
    [
      'target',
      { optimization: { target: 'web' } },
      { optimization: { target: 'node' } },
    ],
    ['externalRuntime', {}, { externalRuntime: true }],
    ['provideExternalRuntime', {}, { provideExternalRuntime: true }],
  ])(
    'rejects conflicting %s owners in either application order',
    async (_, left, right) => {
      const context = fixture({ 'index.js': 'export default 1;' });
      const OtherOwner = loadSecondOwner();
      expect(OtherOwner).not.toBe(ModuleFederationPlugin);
      const failure = async (reverse: boolean) => {
        const owners = [
          host(left, { name: 'first' }),
          host(right, { name: 'second' }, OtherOwner),
        ];
        try {
          await compile(context, {
            plugins: reverse ? owners.reverse() : owners,
          });
          throw new Error('Conflicting owners compiled successfully');
        } catch (error) {
          return (error as Error).message;
        }
      };
      const forward = await failure(false);
      const reversed = await failure(true);
      expect(forward).toMatch(/Conflicting federation runtime owners/);
      expect(forward).toContain('"first"');
      expect(forward).toContain('"second"');
      expect(reversed).toBe(forward);
    },
  );

  it('rejects different resolved families in either application order', async () => {
    const context = fixture({ 'index.js': 'export default 1;' });
    const implementation = customRuntime(context, 'require-only');
    const failure = async (reverse: boolean) => {
      const owners = [
        host({}, { name: 'first' }),
        host({}, { name: 'second', implementation }),
      ];
      try {
        await compile(context, {
          plugins: reverse ? owners.reverse() : owners,
        });
        throw new Error('Different families compiled successfully');
      } catch (error) {
        return (error as Error).message;
      }
    };
    const forward = await failure(false);
    expect(forward).toMatch(/Conflicting federation runtime owners/);
    expect(await failure(true)).toBe(forward);
  });

  it('rejects an incompatible shared compiler slot', async () => {
    const context = fixture({ 'index.js': 'export default 1;' });
    await expect(
      compile(context, {
        plugins: [
          {
            apply(compiler) {
              compiler[Symbol.for('module-federation.composition/1')] = {
                participants: [],
                sealed: false,
              };
            },
          },
          host({}),
        ],
      }),
    ).rejects.toThrow(/Incompatible federation compiler composition contract/);
  });

  it('rejects options from an older copy that does not register ownership', async () => {
    const context = fixture({ 'index.js': 'export default 1;' });
    await expect(
      compile(context, {
        plugins: [
          host({}),
          {
            apply(compiler) {
              FederationCompositionPlugin.register(compiler, {
                kind: 'options',
                disable: {},
                needs: [],
              });
            },
          },
        ],
      }),
    ).rejects.toThrow(/did not register its runtime owner/);
  });

  it('rejects an explicit child owner before changing the parent options', async () => {
    const context = fixture({ 'index.js': 'export default 1;' });
    let childError: unknown;
    let aliasesBefore: unknown;
    let aliasesAfter: unknown;
    let child: import('webpack').Compiler | undefined;
    const { stats } = await compile(context, {
      plugins: [
        host({}),
        {
          apply(compiler) {
            compiler.hooks.thisCompilation.tap(
              'Create federation child',
              (compilation) => {
                aliasesBefore = { ...compiler.options.resolve.alias };
                child = compilation.createChildCompiler(
                  'federation-child',
                  {},
                  [],
                );
                try {
                  host({}, { name: 'child' }).apply(child);
                } catch (error) {
                  childError = error;
                }
                aliasesAfter = { ...compiler.options.resolve.alias };
              },
            );
          },
        },
      ],
    });
    expect(messages(stats.errors)).toEqual([]);
    expect(child?.parentCompilation).toBeDefined();
    expect((childError as Error)?.message).toMatch(/child compiler/);
    expect(aliasesAfter).toEqual(aliasesBefore);
  });

  it('errors when a plugin externalizes a runtime package in a composed build', async () => {
    const context = fixture({
      'index.js':
        'import("@module-federation/runtime-core"); export default 1;',
    });
    const { stats } = await compile(context, {
      plugins: [
        host(),
        {
          apply(compiler) {
            new compiler.webpack.ExternalsPlugin('global', {
              '@module-federation/runtime-core': 'RC',
            }).apply(compiler);
          },
        },
      ],
    });

    expect(messages(stats.errors)).toEqual([
      expect.stringMatching(
        /^"@module-federation\/runtime-core" is external, but the composed federation bootstrap imports the runtime/,
      ),
    ]);
  });

  it('rejects a rule alias that changes a composed capability to a renamed package', async () => {
    const context = fixture({
      'index.js': 'export default 1;',
      'replacement/package.json': JSON.stringify({
        name: 'unrelated-runtime-core',
        type: 'module',
      }),
      'replacement/shared.js':
        'export const shared = { create() { throw new Error("wrong runtime family"); } };',
    });
    const family = resolveRuntimeFamily(__dirname);
    const sharedEntry = path.join(
      family.members['@module-federation/runtime-core']!.root,
      'dist/shared/capability.js',
    );
    const { stats } = await compile(context, {
      module: {
        rules: [
          {
            test: /\.m?js$/,
            resolve: {
              alias: {
                [sharedEntry]: path.join(context, 'replacement/shared.js'),
              },
            },
          },
        ],
      },
      plugins: [host({})],
    });
    expect(messages(stats.errors).join('\n')).toContain(
      'unrelated-runtime-core',
    );
    expect(messages(stats.errors).join('\n')).toMatch(/runtime family/);
  });

  it('errors when a remote module is built without the remotes adapter', async () => {
    const context = fixture({
      'index.js': 'import("remote/Button"); export default 1;',
    });
    const { stats } = await compile(context, {
      plugins: [
        new ModuleFederationPlugin({
          name: 'composition_host',
          exposes: { './index': './index.js' },
          dts: false,
          manifest: false,
        }),
        // COVERED_BY_OPTIONS skips the remotes request even though
        // ModuleFederationPlugin has no remotes configured.
        new ContainerReferencePlugin(
          {
            remoteType: 'script',
            remotes: { remote: 'remote@http://localhost:3001/remoteEntry.js' },
          },
          COVERED_BY_OPTIONS,
        ),
      ],
    });

    expect(messages(stats.errors)).toEqual([
      expect.stringMatching(
        /^A remote-module is in the graph but the federation bootstrap has no "remotes" adapter/,
      ),
    ]);
  });

  it('warns when the plan never ran', async () => {
    const context = fixture({ 'index.js': 'export default 1;' });
    const { stats } = await compile(context, {
      plugins: [
        {
          apply(compiler) {
            compiler.hooks.afterResolvers.tap('Late', () =>
              host().apply(compiler),
            );
          },
        },
      ],
    });

    expect(messages(stats.warnings)).toEqual([
      expect.stringMatching(
        /^This build uses the full federation runtime because the federation plan never ran/,
      ),
    ]);
  });

  it('refuses a participant registered after the plan is sealed', async () => {
    const context = fixture({ 'index.js': 'export default 1;' });
    let error;
    const late = {
      apply(compiler) {
        compiler.hooks.thisCompilation.tap('Late', () => {
          try {
            new ContainerReferencePlugin({
              remoteType: 'script',
              remotes: { late: 'late@http://localhost:3002/remoteEntry.js' },
            }).apply(compiler);
          } catch (thrown) {
            error = thrown;
          }
        });
      },
    };

    await compile(context, {
      plugins: [host(), late],
    });

    expect(error?.message).toMatch(
      /after the federation runtime plan was sealed/,
    );
  });

  it('builds the shared tree-shaking compiler alongside a composed host', async () => {
    const context = fixture({
      'index.js': 'import("./app");',
      'app.js': 'import { a } from "ui-lib"; export default a;',
      'node_modules/ui-lib/package.json': JSON.stringify({
        name: 'ui-lib',
        version: '1.0.0',
        main: 'index.js',
      }),
      'node_modules/ui-lib/index.js': 'export const a = 1; export const b = 2;',
    });
    const { stats } = await compile(context, {
      plugins: [
        host(undefined, {
          library: { type: 'commonjs-module', name: 'composition_host' },
          shared: {
            'ui-lib': {
              requiredVersion: '*',
              treeShaking: { mode: 'runtime-infer' },
            },
          },
        }),
      ],
    });

    expect(messages(stats.errors)).toEqual([]);
    expect(moduleNames(stats).some((name) => COMPOSE.test(name))).toBe(true);
  });

  function runtimeFixture(entry: string) {
    const context = fixture({ 'index.js': entry });
    const runtime =
      resolveRuntimeFamily(__dirname).members['@module-federation/runtime']!;
    const directory = path.join(context, 'node_modules/@module-federation');
    fs.mkdirSync(directory, { recursive: true });
    fs.symlinkSync(runtime.root, path.join(directory, 'runtime'), 'junction');
    return context;
  }

  it.each(['standalone', 'object alias', 'array alias'])(
    'shares the CommonJS instance with the runtime root (%s)',
    async (mode) => {
      const context = runtimeFixture(`
        const runtime = require('@module-federation/runtime');
        const api = require('@module-federation/runtime/instance');
        const instance = runtime.init({ name: 'app', remotes: [] });
        console.log(JSON.stringify(api.getInstance() === instance));
      `);
      const name = '@module-federation/runtime';
      const entry = createRequire(path.join(context, 'index.js')).resolve(name);
      const alias =
        mode === 'object alias'
          ? { [name + '$']: entry }
          : [{ name, alias: entry, onlyModule: true }];
      const { stats, outputPath } = await compile(
        context,
        mode === 'standalone'
          ? {}
          : { plugins: [host({})], resolve: { alias } },
      );
      expect(messages(stats.errors)).toEqual([]);
      const { stdout } = await promisify(execFile)(process.execPath, [
        path.join(outputPath, 'main.js'),
      ]);
      expect(JSON.parse(stdout)).toBe(true);
    },
  );

  it.each([true, false])(
    'shares the public instance across import and require with composedRuntime=%s',
    async (composedRuntime) => {
      const context = runtimeFixture(
        `import { getInstance } from '@module-federation/runtime/instance';
        const api = require('@module-federation/runtime/instance');
        if (!getInstance() || getInstance() !== __webpack_require__.federation.instance || api.getInstance() !== getInstance()) throw Error('Split instance');
        console.log(getInstance().name);`,
      );
      const { stats, outputPath } = await compile(context, {
        plugins: [host({ composedRuntime })],
      });
      expect(messages(stats.errors)).toEqual([]);
      const { stdout } = await promisify(execFile)(process.execPath, [
        path.join(outputPath, 'main.js'),
      ]);
      expect(stdout.trim()).toBe('composition_host');
    },
  );

  it('loads an independent shared fallback with remote loading disabled', async () => {
    let outputPath: string;
    const requests: string[] = [];
    const server = http.createServer((request, response) => {
      requests.push(request.url!);
      const file = path.join(
        outputPath,
        new URL(request.url!, 'http://host').pathname,
      );
      if (!fs.existsSync(file)) {
        response.writeHead(404).end();
        return;
      }
      response.writeHead(200, { 'content-type': 'text/javascript' });
      response.end(fs.readFileSync(file));
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );

    try {
      const { port } = server.address() as { port: number };
      const context = fixture({
        'index.js': `module.exports = import('./app').then(async () => {
          const federation = __webpack_require__.federation;
          const getter = federation.bundlerRuntime.getSharedFallbackGetter({
            shareKey: 'ui-lib',
            version: '1.0.0',
            factory: () => { throw new Error('No independent shared fallback'); },
            webpackRequire: __webpack_require__,
            libraryType: 'commonjs-module',
          });
          return (await getter())().a;
        });`,
        'app.js': 'import { a } from "ui-lib"; export default a;',
        'node_modules/ui-lib/package.json': JSON.stringify({
          name: 'ui-lib',
          version: '1.0.0',
          main: 'index.js',
        }),
        'node_modules/ui-lib/index.js':
          'export const a = "shared-fallback-loaded";',
      });
      const result = await compile(context, {
        output: {
          library: { type: 'commonjs2' },
          publicPath: `http://127.0.0.1:${port}/`,
        },
        plugins: [
          host(
            {
              optimization: { disableRemote: true, target: 'node' },
            },
            {
              remotes: {},
              library: { type: 'commonjs-module', name: 'composition_host' },
              shared: {
                'ui-lib': {
                  requiredVersion: '*',
                  treeShaking: { mode: 'runtime-infer' },
                },
              },
            },
          ),
        ],
      });
      outputPath = result.outputPath;
      expect(messages(result.stats.errors)).toEqual([]);
      const { stdout } = await promisify(execFile)(process.execPath, [
        '-e',
        `require(${JSON.stringify(path.join(outputPath, 'main.js'))})
          .then(value => console.log(JSON.stringify(value)));`,
      ]);
      expect(JSON.parse(stdout)).toBe('shared-fallback-loaded');
      expect(requests).toEqual([
        expect.stringMatching(/^\/independent-packages\/.*\/share-entry\.js$/),
      ]);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
