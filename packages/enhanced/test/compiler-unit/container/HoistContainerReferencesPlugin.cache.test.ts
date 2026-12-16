import ModuleFederationPlugin from '../../../src/lib/container/ModuleFederationPlugin';
import { normalizeWebpackPath } from '@module-federation/sdk/normalize-webpack-path';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Stats } from 'webpack';

const webpack = require(
  normalizeWebpackPath('webpack'),
) as typeof import('webpack');

const REMOTE_ENTRY_IMPORT = /(?:from|import)\s*"([^"]*(?:remoteEntry)[^"]*)"/g;

function listFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? listFiles(full) : [full];
  });
}

/** Maps each emitted file to the remote entry specifiers it imports. */
function remoteEntryImportsByFile(dist: string): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  for (const file of listFiles(dist)) {
    if (!file.endsWith('.mjs')) continue;
    const source = fs.readFileSync(file, 'utf8');
    const specifiers = [...source.matchAll(REMOTE_ENTRY_IMPORT)].map(
      (match) => match[1],
    );
    result[path.relative(dist, file)] = [...new Set(specifiers)].sort();
  }
  return result;
}

describe(`HoistContainerReferencesPlugin with a persistent cache and Webpack ${webpack.version}`, () => {
  let context: string;

  beforeEach(() => {
    context = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-hoist-cache-'));
    fs.writeFileSync(
      path.join(context, 'package.json'),
      JSON.stringify({ name: 'hoist-cache-host', version: '1.0.0' }),
    );
    fs.writeFileSync(
      path.join(context, 'main.js'),
      "import('./bootstrap.js');",
    );
    fs.writeFileSync(
      path.join(context, 'bootstrap.js'),
      "import routes from 'remote/Routes'; import other from 'other/X'; console.log(routes, other);",
    );
  });

  afterEach(() => {
    fs.rmSync(context, { recursive: true, force: true });
  });

  async function build(remotes: Record<string, string | string[]>) {
    const compiler = webpack({
      mode: 'production',
      devtool: false,
      context,
      // 'web' cannot use module externals on webpack 5.64 (the minimum peer).
      target: 'es2022',
      entry: './main.js',
      experiments: { outputModule: true },
      cache: {
        type: 'filesystem',
        cacheDirectory: path.join(context, 'cache'),
      },
      output: {
        path: path.join(context, 'dist'),
        filename: '[name].mjs',
        chunkFilename: '[name].chunk.mjs',
        module: true,
        chunkFormat: 'module',
        chunkLoading: 'import',
        library: { type: 'module' },
        clean: true,
      },
      optimization: {
        minimize: false,
        runtimeChunk: 'single',
      },
      plugins: [
        new ModuleFederationPlugin({
          name: 'host',
          library: { type: 'module' },
          remotes,
          dts: false,
          manifest: false,
        }),
      ],
    });
    try {
      const stats = await new Promise<Stats | undefined>((resolve, reject) => {
        compiler.run((error, result) =>
          error ? reject(error) : resolve(result),
        );
      });
      if (!stats) throw new Error('Webpack did not return stats');
      expect(
        stats.hasErrors(),
        stats.toString({ all: false, errors: true }),
      ).toBe(false);
    } finally {
      await new Promise<void>((resolve, reject) => {
        compiler.close((error) => (error ? reject(error) : resolve()));
      });
    }
    return remoteEntryImportsByFile(path.join(context, 'dist'));
  }

  function expectHoistedToRuntime(
    imports: Record<string, string[]>,
    expected: string[],
  ) {
    expect(imports['runtime.mjs']).toEqual([...expected].sort());
    for (const [file, specifiers] of Object.entries(imports)) {
      if (file !== 'runtime.mjs') {
        expect(specifiers, `${file} should not import remote entries`).toEqual(
          [],
        );
      }
    }
  }

  it('keeps ESM remote externals in the runtime chunk after a cache restore', async () => {
    const remotes = {
      remote: 'remote@http://localhost:3001/remoteEntry.mjs',
      other: 'other@http://localhost:3002/remoteEntry.mjs',
    };
    const expected = [
      'remote@http://localhost:3001/remoteEntry.mjs',
      'other@http://localhost:3002/remoteEntry.mjs',
    ];

    expectHoistedToRuntime(await build(remotes), expected);
    // Second build restores the RemoteModules from the filesystem cache.
    expectHoistedToRuntime(await build(remotes), expected);
    // And again, now that the previous warm build wrote the cache.
    expectHoistedToRuntime(await build(remotes), expected);
  }, 60000);

  it('keeps fallback ESM remote externals in the runtime chunk after a cache restore', async () => {
    const remotes = {
      remote: [
        'remote@http://localhost:3001/remoteEntry.mjs',
        'remote@http://localhost:3003/remoteEntry.mjs',
      ],
      other: 'other@http://localhost:3002/remoteEntry.mjs',
    };
    const expected = [
      'remote@http://localhost:3001/remoteEntry.mjs',
      'remote@http://localhost:3003/remoteEntry.mjs',
      'other@http://localhost:3002/remoteEntry.mjs',
    ];

    expectHoistedToRuntime(await build(remotes), expected);
    expectHoistedToRuntime(await build(remotes), expected);
  }, 60000);
});
