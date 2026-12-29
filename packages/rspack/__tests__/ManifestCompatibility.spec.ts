import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { withBrowserFixture } from '../../../tools/testing/browser-fixture';
import type { Configuration } from '@rspack/core-release';
import type { Manifest, Stats } from '@module-federation/sdk';
import { ModuleFederationPlugin } from '../src/ModuleFederationPlugin';

const nativeRequire = process
  .getBuiltinModule('module')
  .createRequire(__filename);
const { rspack, Stats: RspackStats } = nativeRequire(
  '@rspack/core-release',
) as typeof import('@rspack/core-release');

type Options = ConstructorParameters<typeof ModuleFederationPlugin>[0];

describe('default manifest on released Rspack', () => {
  let directory: string;

  beforeAll(async () => {
    directory = await mkdtemp(path.join(__dirname, 'manifest-'));
    await writeFile(
      path.join(directory, 'package.json'),
      '{"name":"fixture","version":"1.0.0"}',
    );
    await writeFile(
      path.join(directory, 'component.js'),
      'export { default } from "lib";',
    );
    await writeFile(path.join(directory, 'lib.js'), 'export default 42;');
  });

  afterAll(() => rm(directory, { recursive: true, force: true }));

  async function compile(options: Options, config: Configuration = {}) {
    const output =
      config.output?.path ?? (await mkdtemp(path.join(directory, 'dist-')));
    await new Promise<void>((resolve, reject) => {
      rspack(
        {
          context: directory,
          entry: {},
          mode: 'production',
          ...config,
          output: { path: output, publicPath: '/', ...config.output },
          plugins: [
            new ModuleFederationPlugin({
              name: 'remote',
              dts: false,
              exposes: { './A': './component.js' },
              shared: { lib: { import: './lib.js', version: '1.2.3' } },
              ...options,
            }),
          ],
        },
        (error, stats) => {
          if (error || !stats || stats.hasErrors())
            reject(error ?? new Error(stats?.toString()));
          else resolve();
        },
      );
    });
    return output;
  }

  async function build(options: Options, config?: Configuration) {
    const output = await compile(options, config);
    const read = async (name: string) =>
      JSON.parse(await readFile(path.join(output, name), 'utf8'));
    return {
      manifest: (await read('mf-manifest.json')) as Manifest,
      stats: (await read('mf-stats.json')) as Stats,
    };
  }

  it('keeps both public aliases, their assets and their share usage', async () => {
    const { manifest, stats } = await build({
      exposes: { './A': './component.js', './B': './component.js' },
    });
    for (const { exposes } of [manifest, stats]) {
      expect(exposes.map((expose) => expose.path).sort()).toEqual([
        './A',
        './B',
      ]);
      expect(exposes[0].assets.js.sync.length).toBeGreaterThan(0);
      expect(exposes[1].assets).toEqual(exposes[0].assets);
    }
    expect(stats.shared[0].usedIn.sort()).toEqual(['./A', './B']);
  });

  it.each(['inherited', 'explicit'])(
    'keeps an %s custom scope and its options',
    async (source) => {
      const { manifest, stats } = await build({
        ...(source === 'inherited' ? { shareScope: 'team' } : {}),
        shared: {
          lib: {
            import: './lib.js',
            version: '1.2.3',
            requiredVersion: false,
            eager: true,
            ...(source === 'explicit' ? { shareScope: 'team' } : {}),
          },
        },
      });
      for (const { shared } of [manifest, stats]) {
        expect(shared).toMatchObject([
          { name: 'lib', shareScope: 'team', requiredVersion: false },
        ]);
      }
      expect(stats.shared[0]).toHaveProperty('eager', true);
    },
  );

  it.each([
    ['=1.2.3', '1.2.3'],
    ['*', '*'],
  ])(
    'keeps a consume-only version for %s',
    async (requiredVersion, version) => {
      const { manifest, stats } = await build({
        shared: { lib: { import: false, requiredVersion } },
      });
      for (const { shared } of [manifest, stats])
        expect(shared).toMatchObject([
          { name: 'lib', version, requiredVersion },
        ]);
      expect(stats.shared[0]).toHaveProperty('import', false);
    },
  );

  it('keeps a consumer entry out of remoteEntry', async () => {
    const { manifest } = await build(
      { name: 'main', exposes: {} },
      { entry: { main: './lib.js' } },
    );
    expect(manifest.metaData.remoteEntry.name).toBe('');
  });

  it('skips both artifacts for a function-valued publicPath', async () => {
    const output = await compile(
      {},
      { output: { publicPath: () => '/assets/' } },
    );
    const files = await readdir(output);
    expect(files).not.toContain('mf-manifest.json');
    expect(files).not.toContain('mf-stats.json');
  });

  it.each(['development', 'production'] as const)(
    'loads the global container and its ordered styles in %s',
    async (mode) => {
      await withBrowserFixture(async ({ directory: served, origin, load }) => {
        await writeFile(
          path.join(directory, 'styles.js'),
          'import "./base.css"; import "./component.css"; export default "component";',
        );
        await writeFile(
          path.join(directory, 'base.css'),
          '.button { color: blue }',
        );
        await writeFile(
          path.join(directory, 'component.css'),
          '.button { color: red }',
        );
        const { manifest } = await build(
          {
            exposes: { './A': { import: './styles.js', name: 'a-component' } },
            shared: {},
          },
          {
            mode,
            experiments: { outputModule: true },
            output: {
              path: path.join(served, 'remote'),
              publicPath: origin + 'remote/',
              module: true,
              library: { type: 'module' },
              chunkFormat: 'array-push',
              chunkLoading: 'jsonp',
            },
            module: {
              rules: [
                { test: (file: string) => file.endsWith('.css'), type: 'css' },
              ],
            },
            optimization: {
              splitChunks: {
                cacheGroups: {
                  base: {
                    test: path.join(directory, 'base.css'),
                    chunks: 'all',
                    name: 'z-base',
                    enforce: true,
                  },
                },
              },
            },
          },
        );
        expect(manifest.metaData.remoteEntry.type).toBe('global');
        expect(manifest.exposes[0].assets.css.sync).toEqual([
          'z-base.css',
          'a-component.css',
        ]);

        await writeFile(
          path.join(directory, 'host.js'),
          `
        import("remote/A").then(async ({ default: value }) => {
          const button = document.createElement("button");
          button.className = "button";
          document.body.appendChild(button);
          await Promise.all([...document.querySelectorAll('link[rel="stylesheet"]')].map(link =>
            link.sheet || new Promise((resolve, reject) => {
              link.addEventListener("load", resolve, { once: true });
              link.addEventListener("error", reject, { once: true });
            })
          ));
          window.complete({ value, color: getComputedStyle(button).color });
        }).catch(window.fail);
      `,
        );
        await compile(
          {
            name: 'host',
            manifest: false,
            exposes: {},
            shared: {},
            remotes: { remote: 'remote@' + origin + 'remote/mf-manifest.json' },
          },
          {
            mode,
            entry: { main: './host.js' },
            output: {
              path: path.join(served, 'host'),
              publicPath: origin + 'host/',
            },
          },
        );
        expect(await load('host/main.js')).toEqual({
          value: 'component',
          color: 'red',
        });
      });
    },
    30000,
  );

  it('excludes the styles and scripts of another async route', async () => {
    await writeFile(path.join(directory, 'entry.js'), 'import("./other.js");');
    await writeFile(
      path.join(directory, 'other.js'),
      'import value from "./lib.js"; import "./route.css"; console.log(value);',
    );
    await writeFile(
      path.join(directory, 'route.css'),
      'body { display: none }',
    );
    const { manifest } = await build(
      {
        exposes: { './A': { import: './lib.js', name: 'exposed' } },
        shared: {},
      },
      {
        mode: 'development',
        entry: './entry.js',
        module: {
          rules: [
            { test: (file: string) => file.endsWith('.css'), type: 'css' },
          ],
        },
        optimization: { splitChunks: { chunks: 'all', minSize: 0 } },
      },
    );
    expect(manifest.exposes[0].assets).toEqual({
      js: { sync: ['exposed.js'], async: [] },
      css: { sync: [], async: [] },
    });
  });

  it('collects share usage from every import of an expose', async () => {
    const { stats } = await build({
      exposes: { './A': { import: ['./lib.js', './component.js'] } },
    });
    expect(stats.exposes[0].requires).toEqual(['lib']);
    expect(stats.shared[0].usedIn).toEqual(['./A']);
  });

  it('records each exposed importer when the application also imports the share', async () => {
    await writeFile(
      path.join(directory, 'second.js'),
      'import value from "lib"; export default value + 1;',
    );
    await writeFile(
      path.join(directory, 'consumer.js'),
      'import value from "lib"; console.log(value);',
    );
    const { stats } = await build(
      {
        exposes: { './A': './component.js', './B': './second.js' },
      },
      { entry: { app: './consumer.js' } },
    );
    for (const expose of stats.exposes)
      expect(expose.requires).toEqual(['lib']);
    expect(stats.shared[0].usedIn.slice().sort()).toEqual(['./A', './B']);
  });

  it('preserves inferred versions and configured share fields', async () => {
    const sharedImport = path.join(directory, 'lib.js');
    const { manifest, stats } = await build({
      shared: {
        lib: {
          import: sharedImport,
          shareKey: 'lib-alias',
          packageName: 'lib',
          strictVersion: true,
        },
      },
    });
    expect(manifest.shared[0].requiredVersion).toBe('^1.0.0');
    expect(stats.shared[0]).toMatchObject({
      import: sharedImport,
      shareKey: 'lib-alias',
      packageName: 'lib',
      strictVersion: true,
    });
  });

  it('uses the longest matching prefix for share configuration', async () => {
    const pkg = path.join(directory, 'node_modules/ds');
    await mkdir(path.join(pkg, 'nested'), { recursive: true });
    await writeFile(
      path.join(pkg, 'package.json'),
      '{"name":"ds","version":"1.0.0"}',
    );
    await writeFile(path.join(pkg, 'nested/Child.js'), 'export default 42');
    await writeFile(
      path.join(directory, 'nested.js'),
      'export {default} from "ds/nested/Child";',
    );
    const range = '^1.0.0 || ^2.0.0';
    const { manifest } = await build({
      exposes: { './A': './nested.js' },
      shared: {
        'ds/': { singleton: false },
        'ds/nested/': { singleton: true, requiredVersion: range },
      },
    });
    expect(manifest.shared).toMatchObject([
      { name: 'ds/nested/Child', singleton: true, requiredVersion: range },
    ]);
  });

  it.each(['default', 'team'])(
    'uses native stats for a share in the %s scope',
    async (shareScope) => {
      const serialize = jest.spyOn(RspackStats.prototype, 'toJson');
      try {
        const { manifest } = await build({
          shared: {
            lib: { import: './lib.js', version: '1.2.3', shareScope },
            unused: { import: false, shareScope: 'another-scope' },
          },
        });
        expect(manifest.exposes.map((expose) => expose.path)).toEqual(['./A']);
        expect(serialize).not.toHaveBeenCalledWith(
          expect.objectContaining({ modules: true, reasons: true }),
        );
      } finally {
        serialize.mockRestore();
      }
    },
  );
});
