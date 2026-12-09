import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';

// Rspeedy resolves the demo's compiler via its alias. Check the installed
// packages after the frozen install, not a synthetic binding manifest.
for (const [importer, name] of [
  ['packages/lynx', '@rspack/core'],
  ['apps/lynx-module-federation-demo', '@rspack/core'],
  ['apps/lynx-module-federation-demo', '@rspack-canary/core'],
]) {
  test(`${importer} loads ${name} with the matching native binding`, () => {
    const require = createRequire(
      new URL(`../../${importer}/package.json`, import.meta.url),
    );
    const preview = require('./package.json').devDependencies[name];
    const match =
      /^https:\/\/pkg\.pr\.new\/web-infra-dev\/rspack\/@rspack\/core@([0-9a-f]{40})$/.exec(
        preview,
      );
    assert.ok(match, `Expected a commit-pinned Rspack preview, got ${preview}`);
    const url = (pkg) =>
      `https://pkg.pr.new/web-infra-dev/rspack/${pkg}@${match[1]}`;
    const core = createRequire(require.resolve(`${name}/package.json`));
    const manifest = core('./package.json');
    assert.equal(
      manifest.dependencies['@rspack/binding'],
      url('@rspack/binding'),
    );
    const binding = createRequire(core.resolve('@rspack/binding/package.json'));
    const wrapper = binding('./package.json');
    assert.equal(wrapper.version, manifest.version);
    for (const platform of [
      'darwin-arm64',
      'linux-x64-gnu',
      'win32-x64-msvc',
    ]) {
      const pkg = `@rspack/binding-${platform}`;
      assert.equal(wrapper.optionalDependencies[pkg], url(pkg));
    }
    assert.equal(require(name).rspack.rspackVersion, manifest.version);
  });
}
