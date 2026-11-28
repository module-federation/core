import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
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

  async function build(options: Options) {
    const output = await mkdtemp(path.join(directory, 'dist-'));
    await new Promise<void>((resolve, reject) => {
      rspack(
        {
          context: directory,
          entry: {},
          mode: 'production',
          output: { path: output, publicPath: '/' },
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

  it('uses native stats for an ordinary expose and share', async () => {
    const serialize = jest.spyOn(RspackStats.prototype, 'toJson');
    try {
      const { manifest } = await build({
        shared: {
          lib: { import: './lib.js', version: '1.2.3' },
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
  });
});
