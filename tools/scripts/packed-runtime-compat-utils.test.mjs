import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  detectReleasePolicy,
  readPackedPackages,
} from './packed-runtime-compat-utils.mjs';

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'packed-compat-utils-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

test('detects opt-in and major policies from actual option declarations', (t) => {
  const file = join(fixture(t), 'schema.json');
  for (const enabled of [true, false]) {
    const composedRuntime = { type: 'boolean', default: enabled };
    const experiments = { properties: { composedRuntime } };
    writeFileSync(file, JSON.stringify({ properties: { experiments } }));
    assert.equal(detectReleasePolicy(file), enabled ? 'major' : 'minor');
  }
  for (const [schema, expected] of [
    [
      {
        properties: {
          experiments: { properties: { composedRuntime: { type: 'boolean' } } },
        },
      },
      'minor',
    ],
    [
      { properties: { experiments: { properties: { optimization: {} } } } },
      'major',
    ],
    [
      {
        properties: { experiments: { $ref: '#/definitions/Experiments' } },
        definitions: { Experiments: { properties: { composedRuntime: {} } } },
      },
      'minor',
    ],
    [
      {
        properties: { experiments: { properties: {} } },
        definitions: { composedRuntime: { type: 'boolean' } },
      },
      'minor',
    ],
  ]) {
    writeFileSync(file, JSON.stringify(schema));
    assert.equal(detectReleasePolicy(file), expected);
  }
});

test('does not silently classify missing or invalid schemas as the major policy', (t) => {
  const file = join(fixture(t), 'schema.json');
  assert.throws(() => detectReleasePolicy(file), /ENOENT/);
  for (const schema of [
    {},
    { properties: { experiments: { $ref: '#/definitions/Missing' } } },
    { properties: { experiments: {} } },
  ]) {
    writeFileSync(file, JSON.stringify(schema));
    assert.throws(() => detectReleasePolicy(file), /Missing experiments/);
  }
});

test('rejects an empty artifact directory and duplicate package archives', (t) => {
  const directory = fixture(t);
  assert.throws(() => readPackedPackages(directory), /No package tarballs/);
  const source = join(directory, 'source');
  mkdirSync(join(source, 'package'), { recursive: true });
  writeFileSync(
    join(source, 'package/package.json'),
    JSON.stringify({ name: 'packed-fixture', version: '1.0.0' }),
  );
  execFileSync('tar', [
    '-czf',
    join(directory, 'first.tgz'),
    '-C',
    source,
    'package',
  ]);
  const packed = readPackedPackages(directory).get('packed-fixture');
  assert.equal(packed.manifest.version, '1.0.0');
  assert.match(packed.integrity, /^sha512-/);
  execFileSync('tar', [
    '-czf',
    join(directory, 'second.tgz'),
    '-C',
    source,
    'package',
  ]);
  assert.throws(() => readPackedPackages(directory), /Duplicate package/);
});
