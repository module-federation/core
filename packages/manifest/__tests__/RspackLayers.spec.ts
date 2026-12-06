/** @jest-environment node */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Stats as RspackStats } from '@rspack/core';
import type { Manifest, Stats } from '@module-federation/sdk';
import { StatsPlugin } from '../src/StatsPlugin';

// Load the ESM compiler with Node's loader instead of Jest's CommonJS loader.
const nativeRequire = process
  .getBuiltinModule('module')
  .createRequire(__filename);
const { rspack } = nativeRequire(
  '@rspack/core',
) as typeof import('@rspack/core');

async function checkLayeredManifest(distinctKeys: boolean) {
  const shareKey = (layer: string) =>
    distinctKeys ? layer + '-value' : 'shared-value';
  const output = await mkdtemp(path.join(tmpdir(), 'mf-manifest-layers-'));
  const component = path.join(output, 'component.js');
  const shared = path.join(output, 'shared.js');
  const options = {
    name: 'layered',
    filename: 'remoteEntry.js',
    manifest: true,
    implementation: nativeRequire.resolve('@module-federation/runtime-tools', {
      paths: [path.dirname(nativeRequire.resolve('@rspack/core/package.json'))],
    }),
    exposes: {
      './Server': { import: component, name: 'server', layer: 'server' },
      './Client': { import: component, name: 'client', layer: 'client' },
    },
    shared: {
      'external-only': { import: false as const, requiredVersion: '=1.2.3' },
      ...Object.fromEntries(
        ['server', 'client'].map((layer) => [
          layer,
          {
            request: 'shared-value',
            import: shared,
            shareKey: shareKey(layer),
            layer,
            issuerLayer: layer,
            shareScope: [layer, 'default'],
            version: '1.0.0',
            requiredVersion: false as const,
          },
        ]),
      ),
    },
  };
  try {
    await writeFile(component, 'export { default } from "shared-value";');
    await writeFile(shared, 'export default "shared";');
    await writeFile(path.join(output, 'entry.js'), 'import "external-only";');
    await new Promise<RspackStats>((resolve, reject) => {
      rspack(
        {
          context: output,
          mode: 'development',
          devtool: false,
          entry: './entry.js',
          experiments: { layers: true },
          output: { path: output, publicPath: '/' },
          plugins: [
            new rspack.container.ModuleFederationPlugin(options),
            // @ts-expect-error StatsPlugin accepts Rspack's webpack-compatible compiler.
            new StatsPlugin(options, {
              pluginVersion: 'test',
              bundler: 'rspack',
            }),
          ],
        },
        (error, stats) => {
          if (error) reject(error);
          else if (!stats || stats.hasErrors())
            reject(new Error(stats?.toString()));
          else resolve(stats);
        },
      );
    });
    const stats: Stats = JSON.parse(
      await readFile(path.join(output, 'mf-stats.json'), 'utf8'),
    );
    const manifest: Manifest = JSON.parse(
      await readFile(path.join(output, 'mf-manifest.json'), 'utf8'),
    );
    expect(
      manifest.shared.find((share) => share.name === 'external-only')?.version,
    ).toBe('1.2.3');
    expect(manifest.exposes).toHaveLength(2);
    for (const layer of ['server', 'client']) {
      const expose = manifest.exposes.find((item) => item.layer === layer);
      expect(expose).toMatchObject({
        requiredShared: [
          { name: shareKey(layer), layer, shareScope: [layer, 'default'] },
        ],
      });
      expect(
        stats.shared.find((share) => share.layer === layer)?.usedIn,
      ).toEqual([expose?.path]);
      expect(expose?.assets.js.sync.length).toBeGreaterThan(0);
      expect(manifest.shared).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            name: shareKey(layer),
            layer,
            shareScope: [layer, 'default'],
          }),
        ]),
      );
    }
    expect(manifest.exposes[0].assets.js).not.toEqual(
      manifest.exposes[1].assets.js,
    );
    expect(
      new Set(
        manifest.shared
          .filter((item) => item.layer !== undefined)
          .map((item) =>
            JSON.stringify([item.name, item.shareScope, item.layer]),
          ),
      ).size,
    ).toBe(2);
  } finally {
    await rm(output, { recursive: true, force: true });
  }
}

it.each([false, true])(
  'preserves share usage for layered aliases (distinct share keys %s)',
  checkLayeredManifest,
);
