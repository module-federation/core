/** @jest-environment node */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Stats as RspackStats } from '@rspack/core';
import { StatsPlugin } from '../src/StatsPlugin';

// Load the ESM compiler with Node's loader instead of Jest's CommonJS loader.
const nativeRequire = process
  .getBuiltinModule('module')
  .createRequire(__filename);
const { rspack } = nativeRequire(
  '@rspack/core',
) as typeof import('@rspack/core');

const files: Record<string, string> = {
  'package.json': '{"name":"parity","version":"1.2.3"}',
  'src/index.js': 'import("./boot");',
  'src/boot.js':
    'import React from "react"; import u from "uuid-lib"; import i from "inferred"; import n from "unpinned"; import r from "rem/Thing"; console.log(React, u, i, n, r);',
  'src/A.js':
    'import React from "react"; import { x } from "./lazy"; export default () => React.createElement("a", null, x);',
  'src/B.js': 'import("./lazy2"); export default "b";',
  'src/lazy.js': 'export const x = 1;',
  'src/lazy2.js': 'export default 2;',
  'node_modules/react/package.json': '{"name":"react","version":"18.3.1"}',
  'node_modules/react/index.js': 'module.exports = { createElement() {} };',
  'node_modules/uuid-lib/package.json': '{"name":"uuid-lib","version":"9.0.0"}',
  'node_modules/uuid-lib/index.js': 'module.exports = {};',
  'node_modules/inferred/package.json': '{"name":"inferred","version":"4.0.0"}',
  'node_modules/inferred/index.js': 'module.exports = {};',
  'node_modules/unpinned/package.json': '{"name":"unpinned","version":"5.0.0"}',
  'node_modules/unpinned/index.js': 'module.exports = {};',
};

async function build(
  directory: string,
  mode: 'development' | 'production',
  native: boolean,
) {
  const options = {
    name: 'parity',
    filename: 'remoteEntry.js',
    exposes: {
      './A': { import: './src/A.js', name: 'A' },
      './B': { import: './src/B.js', name: 'B' },
    },
    remotes: { rem: 'rem@http://localhost:1/mf-manifest.json' },
    shared: {
      react: { singleton: true, requiredVersion: '^18' },
      'uuid-lib': { requiredVersion: '^9' },
      inferred: {},
      unpinned: { requiredVersion: false },
    },
    implementation: nativeRequire.resolve('@module-federation/runtime-tools', {
      paths: [path.dirname(nativeRequire.resolve('@rspack/core/package.json'))],
    }),
  };
  const output = path.join(directory, `${mode}-${native ? 'native' : 'js'}`);
  await new Promise<RspackStats>((resolve, reject) => {
    rspack(
      {
        context: directory,
        mode,
        devtool: false,
        entry: { main: './src/index.js' },
        output: { path: output, publicPath: 'http://localhost:3000/' },
        optimization: { splitChunks: { chunks: 'async' } },
        plugins: [
          new rspack.container.ModuleFederationPlugin({
            ...options,
            ...(native ? { manifest: true } : {}),
          }),
          // @ts-expect-error the plugin is typed against webpack's compiler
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
  const read = async (name: string) =>
    JSON.parse(await readFile(path.join(output, name), 'utf8'));
  return {
    stats: await read('mf-stats.json'),
    manifest: await read('mf-manifest.json'),
  };
}

describe('manifest from the native Rspack plugin', () => {
  let directory: string;
  beforeAll(async () => {
    directory = await mkdtemp(path.join(__dirname, 'native-parity-'));
    for (const [file, content] of Object.entries(files)) {
      await mkdir(path.dirname(path.join(directory, file)), {
        recursive: true,
      });
      await writeFile(path.join(directory, file), content);
    }
  });
  afterAll(() => rm(directory, { recursive: true, force: true }));

  it.each(['production', 'development'] as const)(
    'matches the stats and manifest of the JS collector in %s',
    async (mode) => {
      const js = await build(directory, mode, false);
      const native = await build(directory, mode, true);
      expect(js.stats.shared.length).toBeGreaterThan(0);
      expect(js.stats.exposes).toHaveLength(2);
      // Without a pinned version the JS collector writes `^undefined`; the
      // native plugin writes null, which says the same without the typo.
      const comparable = (value: { shared: { id: string }[] }) => {
        const copy = JSON.parse(
          JSON.stringify(value).replaceAll('"^undefined"', 'null'),
        );
        copy.shared.sort((a: { id: string }, b: { id: string }) =>
          a.id.localeCompare(b.id),
        );
        return copy;
      };
      expect(comparable(native.stats)).toEqual(comparable(js.stats));
      expect(comparable(native.manifest)).toEqual(comparable(js.manifest));
    },
    30000,
  );
});
