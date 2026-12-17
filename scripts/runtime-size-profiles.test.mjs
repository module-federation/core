import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import test from 'node:test';
import {
  PROFILES,
  assertCompositionGraph,
  assetMetrics,
  compareRuntimeBudget,
  formatRuntimeBudget,
  formatRuntimeModuleAttribution,
  formatRuntimeProfiles,
  moduleAttribution,
  supportsCompositionOption,
} from './runtime-size-profiles.mjs';

const bootstrap = '/fixture/node_modules/.federation/entry.0123456789ab.js';
const composition = '/packages/webpack-bundler-runtime/dist/compose.js';
const adapter = (name) =>
  `/packages/webpack-bundler-runtime/dist/adapters/${name}.js`;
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

test('attributes concatenated leaves to emitted assets without counting the parent twice', () => {
  const details = moduleAttribution(
    {
      chunks: [{ id: 1, files: ['main.js', 'styles.css'] }],
      modules: [
        {
          identifier: '/checkout/combined',
          size: 100,
          chunks: [1],
          reasons: [{ moduleIdentifier: null, type: 'entry', active: true }],
          modules: [
            {
              identifier: '/checkout/entry.js',
              size: 40,
              chunks: [],
              usedExports: ['run'],
              providedExports: ['run', 'unused'],
              reasons: [
                { moduleIdentifier: null, type: 'entry', active: true },
              ],
            },
            {
              identifier: '/checkout/dependency.js',
              size: 60,
              chunks: [],
              reasons: [
                {
                  moduleIdentifier: '/checkout/entry.js',
                  userRequest: './dependency.js',
                  type: 'harmony import specifier',
                  active: true,
                },
              ],
            },
          ],
        },
        {
          identifier: '/checkout/unused.js',
          size: 500,
          chunks: [],
          usedExports: false,
        },
        // Webpack also lists concatenated children as standalone orphans.
        { identifier: '/checkout/dependency.js', size: 60, chunks: [] },
      ],
    },
    [['/checkout', '<workspace>']],
  );
  assert.equal(details.length, 3);
  assert.equal(
    details.some(({ identifier }) => identifier.endsWith('combined')),
    false,
  );
  const emitted = details.filter(({ assets }) => assets.length);
  assert.equal(
    emitted.reduce((sum, module) => sum + module.sourceBytes, 0),
    100,
  );
  assert.deepEqual(
    emitted.map(({ assets }) => assets),
    [['main.js'], ['main.js']],
  );
  assert.equal(emitted[0].reasons[0].module, '<workspace>/entry.js');
  assert.equal(emitted[0].containers[0].reasons[0].type, 'entry');
  assert.deepEqual(emitted[1].usedExports, ['run']);
  assert.deepEqual(emitted[1].providedExports, ['run', 'unused']);
  assert.deepEqual(details[2].assets, []);
  assert.equal(details[2].usedExports, false);
});

test('attribution distinguishes removed output from missing baseline estimates', () => {
  const row = {
    key: 'webpack/web/full/default/production',
    bundler: 'webpack',
    target: 'web',
    mode: 'full',
    variant: 'production',
    moduleDetails: [
      {
        identifier: 'retained',
        sourceBytes: 100,
        assets: ['main.js'],
        reasons: [],
      },
      { identifier: 'orphan', sourceBytes: 9000, assets: [], reasons: [] },
    ],
  };
  const current = { revision: 'new', rows: [row] };
  const missing = formatRuntimeModuleAttribution(
    { revision: 'old', rows: [] },
    current,
  ).join('\n');
  assert.match(missing, /100 B \| unavailable/);
  assert.doesNotMatch(missing, /9000|orphan/);
  const base = {
    revision: 'old',
    rows: [
      {
        ...row,
        moduleDetails: [
          {
            identifier: 'retained',
            sourceBytes: 200,
            assets: ['main.js'],
            reasons: [],
          },
          {
            identifier: 'removed',
            sourceBytes: 300,
            assets: ['main.js'],
            reasons: [],
          },
        ],
      },
    ],
  };
  const report = formatRuntimeModuleAttribution(base, current).join('\n');
  assert.match(report, /`removed` \(removed\) \| 0 B \| -300 B \| none/);
  assert.match(report, /`retained` \| 100 B \| -100 B/);
  assert.match(
    report,
    /cannot be added up to attribute production or gzip bytes/,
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

test('only Rspack needs the native share-scope adapter in all-off builds', () => {
  const profile = PROFILES['all-off'];
  const modules = [bootstrap, composition, adapter('share-scope')];
  assertCompositionGraph(modules, profile, 'web', 'rspack');
  assert.throws(
    () =>
      assertCompositionGraph(
        [bootstrap, composition],
        profile,
        'web',
        'rspack',
      ),
    /share-scope adapter/,
  );
  assert.throws(
    () => assertCompositionGraph(modules, profile, 'web', 'webpack'),
    /share-scope adapter/,
  );
  assert.throws(
    () =>
      assertCompositionGraph([...modules, shared], profile, 'web', 'rspack'),
    /shared capability/,
  );
});

test('requires selected implementations and permits the remote-owned snapshot service', () => {
  assert.throws(
    () =>
      assertCompositionGraph(
        [bootstrap, composition, remote],
        PROFILES['remotes-only'],
        'web',
      ),
    /remotes adapter/,
  );
  assert.throws(
    () =>
      assertCompositionGraph(
        [bootstrap, composition, remote, adapter('remotes')],
        PROFILES['remotes-only'],
        'web',
      ),
    /share-scope adapter/,
  );
  const service =
    '/packages/runtime-core/dist/plugins/snapshot/SnapshotHandler.js';
  assertCompositionGraph(
    [
      bootstrap,
      composition,
      remote,
      service,
      adapter('remotes'),
      adapter('share-scope'),
    ],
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
    [
      bootstrap,
      composition,
      shared,
      nodePlatform,
      adapter('consumes'),
      adapter('share-scope'),
    ],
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
  assert.deepEqual(budget.composed, [
    {
      bundler: 'webpack',
      target: 'web',
      baseBytes: 10000,
      bytes: 100,
      baseGzip: 3000,
      gzip: 50,
    },
  ]);
  assert.match(formatRuntimeBudget(budget).join('\n'), /-99.00%/);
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
