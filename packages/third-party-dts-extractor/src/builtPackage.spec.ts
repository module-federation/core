import { execFileSync } from 'child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'fs';
import { tmpdir } from 'os';
import { dirname, join } from 'path';
import { afterAll, beforeAll, describe, expect, it } from '@rstest/core';

const packageRoot = join(__dirname, '..');
const packageName = '@module-federation/third-party-dts-extractor';

const consumer = `
const [context, destDir] = process.argv.slice(-2);
const extractor = new ThirdPartyExtractor({ context, destDir });
const inferred = Object.fromEntries(
  ['typed-pkg', 'untyped-pkg', 'path', 'node:path', 'missing-pkg'].map(
    (name) => [name, extractor.inferPkgDir(name) ?? null],
  ),
);
extractor.copyDts().then(() => {
  console.log(JSON.stringify({ inferred, pkgs: extractor.pkgs }));
});
`;

describe.each([
  {
    format: 'ESM',
    inputType: 'module',
    load: `import { ThirdPartyExtractor } from '${packageName}';`,
  },
  {
    format: 'CJS',
    inputType: 'commonjs',
    load: `const { ThirdPartyExtractor } = require('${packageName}');`,
  },
])('built $format package', ({ inputType, load }) => {
  let root: string;

  const write = (file: string, content: string | object) => {
    const target = join(root, file);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(
      target,
      typeof content === 'string' ? content : JSON.stringify(content),
    );
  };

  beforeAll(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'mf-dts-extractor-')));
    write('app/node_modules/typed-pkg/package.json', {
      name: 'typed-pkg',
      main: './lib/index.js',
      types: './types/index.d.ts',
    });
    write('app/node_modules/typed-pkg/lib/index.js', '');
    write('app/node_modules/typed-pkg/types/index.d.ts', 'export type A = 1;');
    write('app/node_modules/untyped-pkg/package.json', { name: 'untyped-pkg' });
    write('app/node_modules/untyped-pkg/index.js', '');
    write('store/untyped-pkg-types/package.json', {
      name: '@types/untyped-pkg',
    });
    write('store/untyped-pkg-types/index.d.ts', 'export type B = 2;');
    mkdirSync(join(root, 'app/node_modules/@types'));
    symlinkSync(
      join(root, 'store/untyped-pkg-types'),
      join(root, 'app/node_modules/@types/untyped-pkg'),
      'junction',
    );
  });

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('resolves installed types from the context and copies them', () => {
    const destDir = join(root, 'dest');
    const output = execFileSync(
      process.execPath,
      [
        `--input-type=${inputType}`,
        '-e',
        load + consumer,
        '--',
        join(root, 'app'),
        destDir,
      ],
      { cwd: packageRoot, encoding: 'utf-8' },
    );

    const typedDir = join(root, 'app/node_modules/typed-pkg/types');
    const untypedDir = join(root, 'store/untyped-pkg-types');
    expect(JSON.parse(output)).toEqual({
      inferred: {
        'typed-pkg': typedDir,
        'untyped-pkg': untypedDir,
        path: null,
        'node:path': null,
        'missing-pkg': null,
      },
      pkgs: { 'typed-pkg': typedDir, '@types/untyped-pkg': untypedDir },
    });
    expect(readFileSync(join(destDir, 'typed-pkg/index.d.ts'), 'utf8')).toBe(
      'export type A = 1;',
    );
    expect(
      readFileSync(join(destDir, '@types/untyped-pkg/index.d.ts'), 'utf8'),
    ).toBe('export type B = 2;');
  });
});
