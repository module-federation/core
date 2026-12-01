import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const { readPackage } = require('../../.pnpmfile.cjs').hooks;

const previewCommit = 'de68d66cfdd4a4e2d473140ded9ab19bdce76fc6';
const lynxPreviewCommit = '44017e21f108fa7abec1c3631a3a7efc7a8f334b';
const previewBindings = {
  '@rspack/binding-darwin-arm64':
    'https://pkg.pr.new/web-infra-dev/rspack/@rspack/binding-darwin-arm64@de68d66cfdd4a4e2d473140ded9ab19bdce76fc6',
  '@rspack/binding-linux-x64-gnu':
    'https://pkg.pr.new/web-infra-dev/rspack/@rspack/binding-linux-x64-gnu@de68d66cfdd4a4e2d473140ded9ab19bdce76fc6',
  '@rspack/binding-win32-x64-msvc':
    'https://pkg.pr.new/web-infra-dev/rspack/@rspack/binding-win32-x64-msvc@de68d66cfdd4a4e2d473140ded9ab19bdce76fc6',
};

function bindingPackage(optionalDependencies) {
  return {
    name: '@rspack/binding',
    version: '2.3.3',
    optionalDependencies,
  };
}

function assertUnchanged(pkg) {
  const before = structuredClone(pkg);
  const optionalDependencies = pkg.optionalDependencies;
  assert.equal(readPackage(pkg), pkg);
  assert.deepEqual(pkg, before);
  assert.equal(pkg.optionalDependencies, optionalDependencies);
}

test('restores all published platforms for each exact preview URL spelling', async (t) => {
  for (const name of Object.keys(previewBindings)) {
    for (const prefix of [
      'https://pkg.pr.new/web-infra-dev/rspack/',
      'https://pkg.pr.new/',
    ]) {
      for (const commit of ['de68d66', previewCommit]) {
        const url = `${prefix}${name}@${commit}`;
        await t.test(url, () => {
          const pkg = bindingPackage({ [name]: url });
          assert.equal(readPackage(pkg), pkg);
          assert.deepEqual(pkg.optionalDependencies, previewBindings);
        });
      }
    }
  }
});

test('preserves unrelated metadata and is idempotent', () => {
  const pkg = {
    ...bindingPackage({
      '@rspack/binding-darwin-arm64':
        'https://pkg.pr.new/web-infra-dev/rspack/@rspack/binding-darwin-arm64@de68d66',
      'unrelated-optional': '^1.0.0',
    }),
    dependencies: { 'unrelated-dependency': '^2.0.0' },
    engines: { node: '>=20' },
  };
  const expected = {
    ...structuredClone(pkg),
    optionalDependencies: {
      ...previewBindings,
      'unrelated-optional': '^1.0.0',
    },
  };
  assert.equal(readPackage(pkg), pkg);
  assert.deepEqual(pkg, expected);
  assert.equal(readPackage(pkg), pkg);
  assert.deepEqual(pkg, expected);
});

test('leaves the released 2.3.3 binding unchanged', () => {
  assertUnchanged(
    bindingPackage({
      '@rspack/binding-darwin-arm64': '2.3.3',
      '@rspack/binding-linux-x64-gnu': '2.3.3',
      '@rspack/binding-win32-x64-msvc': '2.3.3',
    }),
  );
});

test('leaves the Lynx 44017 preview unchanged, regardless of package version', () => {
  const optionalDependencies = Object.fromEntries(
    Object.keys(previewBindings).map((name) => [
      name,
      `https://pkg.pr.new/web-infra-dev/rspack/${name}@${lynxPreviewCommit}`,
    ]),
  );
  for (const version of ['2.3.0-beta.1', '2.3.3']) {
    assertUnchanged({ ...bindingPackage(optionalDependencies), version });
  }
});

test('does not match another package or version with the preview dependencies', () => {
  assertUnchanged({
    ...bindingPackage({ ...previewBindings }),
    name: '@rspack/core',
  });
  assertUnchanged({
    ...bindingPackage({ ...previewBindings }),
    version: '2.3.4',
  });
});

test('does not infer preview identity from similar URLs', async (t) => {
  for (const url of [
    'http://pkg.pr.new/web-infra-dev/rspack/@rspack/binding-darwin-arm64@de68d66',
    'https://example.com/web-infra-dev/rspack/@rspack/binding-darwin-arm64@de68d66',
    'https://pkg.pr.new.example.com/web-infra-dev/rspack/@rspack/binding-darwin-arm64@de68d66',
    'https://pkg.pr.new/another-owner/rspack/@rspack/binding-darwin-arm64@de68d66',
    'https://pkg.pr.new/web-infra-dev/rspack/@rspack/binding-linux-x64-gnu@de68d66',
    'https://pkg.pr.new/web-infra-dev/rspack/@rspack/binding-darwin-arm64@de68d67',
    `https://pkg.pr.new/web-infra-dev/rspack/@rspack/binding-darwin-arm64@${previewCommit}0`,
    'https://pkg.pr.new/web-infra-dev/rspack/@rspack/binding-darwin-arm64@de68d66?other=1',
  ]) {
    await t.test(url, () => {
      assertUnchanged(bindingPackage({ '@rspack/binding-darwin-arm64': url }));
    });
  }
});

test('leaves packages without a supported platform marker unchanged', () => {
  assertUnchanged({ name: '@rspack/binding', version: '2.3.3' });
  assertUnchanged(bindingPackage({}));
  assertUnchanged(
    bindingPackage({
      'unrelated-optional':
        'https://pkg.pr.new/web-infra-dev/rspack/@rspack/binding-darwin-arm64@de68d66',
    }),
  );
});
