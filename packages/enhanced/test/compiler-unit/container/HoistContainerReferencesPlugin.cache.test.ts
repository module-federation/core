import ModuleFederationPlugin from '../../../src/lib/container/ModuleFederationPlugin';
import { execFileSync } from 'node:child_process';
import { normalizeWebpackPath } from '@module-federation/sdk/normalize-webpack-path';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Stats } from 'webpack';

const webpack = require(
  normalizeWebpackPath('webpack'),
) as typeof import('webpack');

const REMOTE_VALUES: Record<string, string> = {
  'remote1.mjs': 'routes-from-remote1',
  'remote2.mjs': 'x-from-remote2',
  'remote3.mjs': 'routes-from-remote3',
};

const REMOTE_ENTRY_IMPORT = /(?:from|import)\s*"([^"]*@file:[^"]*)"/g;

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

type BuildResult = {
  imports: Record<string, string[]>;
  exposes: unknown[];
};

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
      "import routes from 'remote/Routes'; import other from 'other/X'; console.log('RESULT', JSON.stringify([routes, other]));",
    );
    // Loadable ESM remote containers. The remote entry is imported as
    // `<name>@<file url>`, which Node cannot resolve, so the host runs with a
    // loader that maps it to the file.
    for (const [file, value] of Object.entries(REMOTE_VALUES)) {
      fs.writeFileSync(
        path.join(context, file),
        [
          'export function init() {}',
          `export function get(key) { return () => ({ default: ${JSON.stringify(value)} + key }); }`,
          '',
        ].join('\n'),
      );
    }
    fs.writeFileSync(
      path.join(context, 'remote-loader.mjs'),
      [
        'export async function resolve(specifier, context, next) {',
        '  const match = /^[^@/]+@(file:.*)$/.exec(specifier);',
        '  if (match) return { url: match[1], shortCircuit: true };',
        '  return next(specifier, context);',
        '}',
        '',
      ].join('\n'),
    );
    fs.writeFileSync(
      path.join(context, 'register-remote-loader.mjs'),
      "import { register } from 'node:module';\nregister('./remote-loader.mjs', import.meta.url);\n",
    );
  });

  afterEach(() => {
    fs.rmSync(context, { recursive: true, force: true });
  });

  function remoteEntry(name: string, file: string) {
    return `${name}@${pathToFileURL(path.join(context, file)).href}`;
  }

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
    const dist = path.join(context, 'dist');
    // Run the emitted host and read the values of the loaded exposes.
    const stdout = execFileSync(
      process.execPath,
      [
        '--import',
        pathToFileURL(path.join(context, 'register-remote-loader.mjs')).href,
        path.join(dist, 'main.mjs'),
      ],
      { encoding: 'utf8', cwd: context, stdio: 'pipe' },
    );
    const line = stdout.split('\n').find((l) => l.startsWith('RESULT '));
    if (!line) throw new Error(`Host did not print expose values:\n${stdout}`);
    return {
      imports: remoteEntryImportsByFile(dist),
      exposes: JSON.parse(line.slice('RESULT '.length)) as unknown[],
    };
  }

  function expectHoistedToRuntime(
    { imports, exposes }: BuildResult,
    expected: string[],
    expectedExposes: unknown[],
  ) {
    expect(exposes).toEqual(expectedExposes);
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
      remote: remoteEntry('remote', 'remote1.mjs'),
      other: remoteEntry('other', 'remote2.mjs'),
    };
    const expected = Object.values(remotes) as string[];
    const expectedExposes = [
      { default: 'routes-from-remote1./Routes' },
      { default: 'x-from-remote2./X' },
    ];

    expectHoistedToRuntime(await build(remotes), expected, expectedExposes);
    // Second build restores the RemoteModules from the filesystem cache.
    expectHoistedToRuntime(await build(remotes), expected, expectedExposes);
    // And again, now that the previous warm build wrote the cache.
    expectHoistedToRuntime(await build(remotes), expected, expectedExposes);
  }, 60000);

  it('keeps fallback ESM remote externals in the runtime chunk after a cache restore', async () => {
    const remotes = {
      remote: [
        remoteEntry('remote', 'remote1.mjs'),
        remoteEntry('remote', 'remote3.mjs'),
      ],
      other: remoteEntry('other', 'remote2.mjs'),
    };
    const expected = [...remotes.remote, remotes.other] as string[];
    const expectedExposes = [
      { default: 'routes-from-remote1./Routes' },
      { default: 'x-from-remote2./X' },
    ];

    expectHoistedToRuntime(await build(remotes), expected, expectedExposes);
    expectHoistedToRuntime(await build(remotes), expected, expectedExposes);
    expectHoistedToRuntime(await build(remotes), expected, expectedExposes);
  }, 60000);
});
