#!/usr/bin/env node
import assert from 'node:assert/strict';
import {
  copyFileSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  detectDefaultMode,
  downloadPublishedBaseline,
  installPackedConsumer,
  readPackedPackages,
  runChecked,
} from './packed-runtime-compat-utils.mjs';

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const FIXTURE = join(ROOT, 'tools/fixtures/plugin-runtime-compat');
const { values } = parseArgs({
  options: {
    artifacts: { type: 'string' },
    'default-mode': { type: 'string' },
    output: { type: 'string', default: 'artifacts/plugin-runtime-compat.json' },
  },
});
assert(
  values.artifacts,
  '--artifacts must name a directory of built package tarballs',
);
const defaultMode =
  values['default-mode'] ??
  detectDefaultMode(
    join(
      ROOT,
      'packages/enhanced/src/schemas/container/ModuleFederationPlugin.json',
    ),
  );
assert(
  ['legacy', 'composed'].includes(defaultMode),
  '--default-mode must be legacy or composed',
);
const output = resolve(values.output);
const currentPackages = readPackedPackages(resolve(values.artifacts));
const baseline = JSON.parse(
  readFileSync(join(FIXTURE, 'published-baseline.json'), 'utf8'),
);
for (const name of Object.keys(baseline.packages)) {
  assert(currentPackages.has(name), `Current artifacts are missing ${name}`);
}
const rootManifest = JSON.parse(
  readFileSync(join(ROOT, 'package.json'), 'utf8'),
);
const compilers = Object.fromEntries(
  ['webpack', '@rspack/core', 'typescript'].map((name) => {
    const version = rootManifest.devDependencies[name];
    assert.match(
      version,
      /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/,
      `${name} must be exactly pinned`,
    );
    return [name, version];
  }),
);
const temporary = mkdtempSync(join(tmpdir(), 'mf-plugin-runtime-compat-'));
const current = join(temporary, 'current');
const legacy = join(temporary, 'legacy');
const storeDir = join(temporary, 'store');
const report = {
  defaultMode,
  node: process.versions.node,
  compilers,
  baseline,
  artifacts: [...currentPackages].map(([name, { manifest, integrity }]) => ({
    name,
    version: manifest.version,
    integrity,
  })),
  rows: [],
  passed: false,
};

try {
  const published = await downloadPublishedBaseline(
    baseline,
    join(temporary, 'published'),
  );
  await installPackedConsumer(current, {
    packages: currentPackages,
    dependencies: compilers,
    storeDir,
  });
  await installPackedConsumer(legacy, {
    packages: published,
    dependencies: compilers,
    storeDir,
  });
  const sources = ['composed-owner.mts', 'composed-owner.cts'];
  for (const name of sources) {
    copyFileSync(join(FIXTURE, 'composed-owner.ts'), join(current, name));
  }
  await runChecked(
    process.execPath,
    [
      join(current, 'node_modules/typescript/bin/tsc'),
      '--strict',
      '--module',
      'NodeNext',
      '--target',
      'esnext',
      '--typeRoots',
      'node_modules/.pnpm/node_modules/@types',
      '--types',
      'node',
      ...sources,
    ],
    { cwd: current },
  );
  for (const name of ['composed-owner.mjs', 'composed-owner.cjs']) {
    await runChecked(process.execPath, [name], { cwd: current });
  }
  report.composedOwner = { esm: true, commonjs: true };
  const provider = await runChecked(
    process.execPath,
    [
      join(ROOT, 'tools/fixtures/vite-runtime-compat/legacy-provider.cjs'),
      current,
      legacy,
    ],
    { cwd: current },
  );
  report.legacyExternalProvider = JSON.parse(
    provider.stdout.trim().split('\n').at(-1),
  );
  assert.equal(report.legacyExternalProvider.passed, true);
  const rows = [];
  for (const compiler of ['webpack', 'rspack']) {
    const row = (id, options) =>
      rows.push({ compiler, id: `${compiler}-${id}`, ...options });
    row('current-control', {
      pluginDirectory: current,
      runtimeDirectory: current,
      expectedMode: 'composed',
      experiments: { composedRuntime: true },
    });
    row('older-plugin-current-runtime', {
      pluginDirectory: legacy,
      runtimeDirectory: current,
      expectedMode: 'legacy',
    });
    row('older-plugin-current-runtime-legacy-defines', {
      pluginDirectory: legacy,
      runtimeDirectory: current,
      expectedMode: 'legacy',
      expectedSnapshot: false,
      experiments: { optimization: { disableSnapshot: true } },
    });
    row('current-plugin-current-runtime-experiment-off', {
      pluginDirectory: current,
      runtimeDirectory: current,
      expectedMode: 'legacy',
      experiments: { composedRuntime: false },
    });
    row('current-plugin-older-runtime-experiment-off', {
      pluginDirectory: current,
      runtimeDirectory: legacy,
      expectedMode: 'legacy',
      experiments: { composedRuntime: false },
    });
    row('current-plugin-current-runtime-default', {
      pluginDirectory: current,
      runtimeDirectory: current,
      expectedMode: defaultMode,
    });
    row('current-host-older-remote', {
      pluginDirectory: current,
      runtimeDirectory: current,
      remoteDirectory: legacy,
      expectedMode: defaultMode,
      expectedRemoteMode: 'legacy',
    });
    row('older-host-current-remote', {
      pluginDirectory: legacy,
      runtimeDirectory: legacy,
      remoteDirectory: current,
      expectedMode: 'legacy',
      expectedRemoteMode: defaultMode,
    });
    for (const [mode, experiments] of Object.entries({
      default: {},
      enabled: { composedRuntime: true },
    })) {
      row(`current-plugin-older-runtime-${mode}`, {
        pluginDirectory: current,
        runtimeDirectory: legacy,
        expectedMode: 'legacy',
        expectFallbackWarning: defaultMode === 'composed' || mode === 'enabled',
        experiments,
      });
    }
  }
  for (const row of rows) {
    const spec = {
      ...row,
      resultFile: join(temporary, `${row.id}.result.json`),
    };
    const input = join(temporary, `${row.id}.input.json`);
    writeFileSync(input, JSON.stringify(spec));
    try {
      await runChecked(process.execPath, [join(FIXTURE, 'worker.mjs'), input], {
        cwd: row.pluginDirectory,
        timeout: 180_000,
        env: { ...process.env, NODE_ENV: 'production' },
      });
      report.rows.push({
        ...JSON.parse(readFileSync(spec.resultFile, 'utf8')),
        passed: true,
      });
    } catch (error) {
      report.rows.push({
        ...row,
        passed: false,
        error: error.stack,
        stdout: error.stdout,
        stderr: error.stderr,
      });
    }
  }
  assert.equal(
    report.rows.length,
    20,
    'Every compiler and version direction must execute',
  );
  const failures = report.rows.filter((row) => !row.passed);
  assert.deepEqual(
    failures.map((row) => row.id),
    [],
    'Packed plugin/runtime compatibility failures',
  );
  report.passed = true;
  console.log(
    `[plugin-runtime-compat] ${report.rows.length} rows passed (default mode ${defaultMode})`,
  );
} catch (error) {
  report.error = error.stack;
  throw error;
} finally {
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`);
  rmSync(temporary, { recursive: true, force: true });
}
