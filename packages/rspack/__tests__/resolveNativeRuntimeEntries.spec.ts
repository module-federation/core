import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { resolveNativeRuntimeEntries } from '../src/resolveNativeRuntimeEntries';

const name = '@module-federation/runtime';
let directory: string;
let resolve: typeof require.resolve;

beforeEach(() => {
  directory = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'mf-native-entry-')),
  );
  resolve = createRequire(path.join(directory, 'consumer.cjs')).resolve;
});
afterEach(() => fs.rmSync(directory, { recursive: true, force: true }));

function packageAt(
  base: string,
  exports: Record<string, unknown> | undefined,
  files: string[] = [],
) {
  const root = path.join(base, 'node_modules', name);
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify({ name, main: './index.cjs', exports }),
  );
  for (const file of ['index.cjs', ...files]) {
    const filename = path.join(root, file);
    fs.mkdirSync(path.dirname(filename), { recursive: true });
    fs.writeFileSync(filename, '');
  }
  return root;
}

const rootExports = {
  '.': './index.cjs',
  './package.json': './package.json',
};

function entries(from = directory) {
  return resolveNativeRuntimeEntries(
    name,
    resolve(name, { paths: [from] }),
    from,
    resolve,
  );
}

describe('native runtime bridge entries', () => {
  it('keeps the legacy root and the preferred public bundler entry', () => {
    const root = packageAt(
      directory,
      { ...rootExports, './bundler': './bundler.js', './*': './*' },
      ['bundler.js', 'dist/index.js'],
    );
    expect(entries()).toEqual([
      path.join(root, 'index.cjs'),
      path.join(root, 'bundler.js'),
    ]);
  });

  it('recognizes an exported older ESM entry without guessing extensions', () => {
    const root = packageAt(
      directory,
      { ...rootExports, './dist/index.js': './legacy.mjs' },
      ['legacy.mjs'],
    );
    expect(entries()).toEqual([
      path.join(root, 'index.cjs'),
      path.join(root, 'legacy.mjs'),
    ]);
  });

  it('uses the same require conditions as the native plugin', () => {
    const root = packageAt(
      directory,
      {
        ...rootExports,
        './bundler': { import: './bundler.js', require: './bundler.cjs' },
      },
      ['bundler.js', 'bundler.cjs'],
    );
    expect(entries()).toEqual([
      path.join(root, 'index.cjs'),
      path.join(root, 'bundler.cjs'),
    ]);
  });

  it('deduplicates a public entry that resolves to the legacy root', () => {
    const root = packageAt(directory, {
      ...rootExports,
      './bundler': './index.cjs',
    });
    expect(entries()).toEqual([path.join(root, 'index.cjs')]);
  });

  it('keeps roots with sealed metadata or no public alternatives', () => {
    const root = packageAt(
      directory,
      { '.': './index.cjs', './bundler': './bundler.js' },
      ['bundler.js'],
    );
    expect(entries()).toEqual([path.join(root, 'index.cjs')]);
    packageAt(directory, rootExports);
    expect(entries()).toEqual([path.join(root, 'index.cjs')]);
  });

  it('resolves from the exact explicit implementation anchor', () => {
    packageAt(
      directory,
      { ...rootExports, './bundler': './outer.js' },
      ['outer.js'],
    );
    const implementation = path.join(directory, 'custom', 'dist', 'entry.cjs');
    const root = packageAt(
      path.dirname(implementation),
      { ...rootExports, './bundler': './nested.mjs' },
      ['nested.mjs'],
    );
    expect(entries(implementation)).toEqual([
      path.join(root, 'index.cjs'),
      path.join(root, 'nested.mjs'),
    ]);
  });

  it('does not borrow optional entries from another installation', () => {
    packageAt(directory, undefined, ['bundler', 'dist/index.js']);
    const implementation = path.join(directory, 'custom', 'entry.cjs');
    const root = packageAt(path.dirname(implementation), undefined);
    expect(entries(implementation)).toEqual([path.join(root, 'index.cjs')]);
  });

  it('honors blocked public exports', () => {
    const root = packageAt(
      directory,
      { ...rootExports, './bundler': null, './dist/index.js': null },
      ['bundler', 'dist/index.js'],
    );
    expect(entries()).toEqual([path.join(root, 'index.cjs')]);
  });

  it('does not impose unused malformed exports on an older native root', () => {
    const root = packageAt(
      directory,
      {
        ...rootExports,
        './bundler': '../outside.js',
        './dist/index.js': './esm.js',
      },
      ['esm.js'],
    );
    expect(entries()).toEqual([path.join(root, 'index.cjs')]);
  });

  it('rejects public entries from a different metadata owner', () => {
    const root = packageAt(
      directory,
      { ...rootExports, './bundler': './bundler.js' },
      ['bundler.js'],
    );
    const foreign = path.join(directory, 'different-install', 'index.cjs');
    expect(
      resolveNativeRuntimeEntries(name, foreign, directory, resolve),
    ).toEqual([foreign]);
    expect(foreign.startsWith(root + path.sep)).toBe(false);
  });
});
