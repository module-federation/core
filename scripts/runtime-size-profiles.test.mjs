import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import test from 'node:test';
import {
  PROFILES,
  assertCompositionGraph,
  assetMetrics,
  compareRuntimeBudget,
  formatRuntimeBudget,
  formatRuntimeProfiles,
  supportsCompositionOption,
} from './runtime-size-profiles.mjs';

const bootstrap = '/fixture/node_modules/.federation/entry.0123456789ab.js';
const composition = '/packages/webpack-bundler-runtime/dist/compose.js';
const remote = '/packages/runtime-core/dist/remote/index.js';
const shared = '/packages/runtime-core/dist/shared/index.js';
const snapshot = '/packages/runtime-core/dist/plugins/snapshot/capability.js';
const nodePlatform = '/packages/runtime-core/dist/platform/node.js';

test('counts asynchronous JavaScript assets and their individual transfer sizes', () => {
  const main = Buffer.from('main();');
  const asynchronous = Buffer.from('export default 42;');
  const result = assetMetrics([
    { name: 'main.js', source: main },
    { name: 'shared.mjs', source: asynchronous },
    { name: 'main.js.map', source: 'not a download in this metric' },
    { name: 'styles.css', source: 'not JavaScript' },
  ]);
  assert.equal(result.files.length, 2);
  assert.equal(result.bytes, main.length + asynchronous.length);
  assert.equal(
    result.gzip,
    gzipSync(main, { level: 9 }).length +
      gzipSync(asynchronous, { level: 9 }).length,
  );
  assert.throws(() => assetMetrics([]), /no JavaScript/);
});

test('distinguishes the opt-in schema from the default-composition release', () => {
  assert.equal(
    supportsCompositionOption({
      properties: {
        experiments: { properties: { composedRuntime: { type: 'boolean' } } },
      },
    }),
    true,
  );
  assert.equal(
    supportsCompositionOption({
      properties: { experiments: { properties: { optimization: {} } } },
    }),
    false,
  );
});

test('graph checks fail if an excluded capability or full root leaks into all-off', () => {
  assertCompositionGraph([bootstrap, composition], PROFILES['all-off'], 'web');
  for (const unexpected of [
    remote,
    shared,
    snapshot,
    nodePlatform,
    '/packages/runtime/dist/index.js',
  ]) {
    assert.throws(() =>
      assertCompositionGraph(
        [bootstrap, composition, unexpected],
        PROFILES['all-off'],
        'web',
      ),
    );
  }
  assert.throws(
    () => assertCompositionGraph([], PROFILES['all-off'], 'web'),
    /bootstrap/,
  );
  assert.throws(
    () => assertCompositionGraph([bootstrap], PROFILES['all-off'], 'web'),
    /composed runtime/,
  );
});

test('requires selected implementations and permits the remote-owned snapshot service', () => {
  const service =
    '/packages/runtime-core/dist/plugins/snapshot/SnapshotHandler.js';
  assertCompositionGraph(
    [bootstrap, composition, remote, service],
    PROFILES['remotes-only'],
    'web',
  );
  assert.throws(
    () =>
      assertCompositionGraph(
        [bootstrap, composition, service],
        PROFILES['remotes-only'],
        'web',
      ),
    /remote/,
  );
  assert.throws(
    () =>
      assertCompositionGraph(
        [bootstrap, composition, remote, service, snapshot],
        PROFILES['remotes-only'],
        'web',
      ),
    /snapshot/,
  );
});

test('shared-only Node loading needs its evaluator without enabling remote handling', () => {
  assertCompositionGraph(
    [bootstrap, composition, shared, nodePlatform],
    PROFILES['shared-only'],
    'node',
  );
  assert.throws(
    () =>
      assertCompositionGraph(
        [bootstrap, composition, shared],
        PROFILES['shared-only'],
        'node',
      ),
    /Node evaluator/,
  );
  assert.throws(
    () =>
      assertCompositionGraph(
        [bootstrap, composition, shared, nodePlatform],
        PROFILES['shared-only'],
        'web',
      ),
    /Node evaluator/,
  );
});

test('report preserves a missing base profile instead of manufacturing a zero-byte baseline', () => {
  const row = {
    key: 'webpack/web/composed/all-off/production',
    bundler: 'webpack',
    target: 'web',
    mode: 'composed',
    preset: 'all-off',
    variant: 'production',
    bytes: 100,
    gzip: 80,
    modules: [],
  };
  const report = formatRuntimeProfiles(
    {
      revision: 'old',
      rows: [],
      unavailable: [{ bundler: 'webpack', reason: 'not implemented' }],
    },
    { revision: 'new', rows: [row] },
  ).join('\n');
  assert.match(report, /80 B \| new/);
  assert.match(
    report,
    /absent composition measurements are not treated as zero/,
  );
  assert.doesNotMatch(report, /Infinity|100%/);
});

const budgetFixture = () => ({
  revision: 'baseline',
  compilerVersions: { webpack: '5.104.1', rspack: '2.1.10' },
  rows: ['webpack', 'rspack'].flatMap((bundler) =>
    ['web', 'node', 'universal'].map((target) => ({
      key: `${bundler}/${target}/full/default/production`,
      bytes: 10000,
      gzip: 3000,
    })),
  ),
});

test('consumer budgets enforce the exact Webpack and Rspack limits', () => {
  const base = budgetFixture();
  const current = budgetFixture();
  for (const row of current.rows)
    row.bytes = row.key.startsWith('webpack') ? 10100 : 10300;
  assert.equal(compareRuntimeBudget(base, current).passed, true);
  current.rows[0].bytes++;
  const budget = compareRuntimeBudget(base, current);
  assert.equal(budget.passed, false);
  assert.equal(budget.rows.filter((row) => !row.passed).length, 1);
  assert.match(formatRuntimeBudget(budget).join('\n'), /exceeded \(1%\)/);
});

test('smaller compositions cannot conceal a full-runtime budget regression', () => {
  const base = budgetFixture();
  const current = budgetFixture();
  current.rows[0].bytes = 20000;
  current.rows[0].gzip = 2000;
  current.rows.push({
    key: 'webpack/web/composed/default/production',
    bytes: 100,
    gzip: 50,
  });
  const budget = compareRuntimeBudget(base, current);
  assert.equal(budget.passed, false);
  assert.equal(budget.rows[0].gzip, 2000);
  assert.equal(budget.rows.length, 6);
});

test('missing baselines and changed compiler versions cannot pass a budget', () => {
  const base = budgetFixture();
  const current = budgetFixture();
  current.compilerVersions.rspack = 'different';
  assert.throws(() => compareRuntimeBudget(base, current), /same compiler/);
  current.compilerVersions = base.compilerVersions;
  base.rows.pop();
  assert.throws(
    () => compareRuntimeBudget(base, current),
    /missing rspack\/universal/,
  );
});
