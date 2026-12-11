#!/usr/bin/env node
/**
 * Reproducible scriptc 0.5.2 preflight check for the SC1090 patterns fixed in
 * @module-federation/runtime-core (hook emit inheritance + setShared defaults).
 *
 * Usage (from repo root or this package):
 *   node packages/runtime-core/scripts/scriptc-preflight.mjs
 *   pnpm --filter @module-federation/runtime-core run test:scriptc-preflight
 *
 * Requires network on first run (npx scriptc@0.5.2). Node >= 24 preferred
 * (scriptc engine), but the harness still attempts to run on older Node.
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixturesDir = path.resolve(
  __dirname,
  '../__tests__/scriptc-preflight/fixtures',
);
const SCRIPTC_VERSION = '0.5.2';

const cases = [
  {
    name: 'hooks-compatible',
    file: 'hooks-compatible.js',
    expectSc1090: false,
  },
  {
    name: 'setShared-compatible',
    file: 'setShared-compatible.js',
    expectSc1090: false,
  },
  {
    name: 'hooks-incompatible',
    file: 'hooks-incompatible.js',
    expectSc1090: true,
    minSc1090: 2,
  },
  {
    name: 'setShared-incompatible',
    file: 'setShared-incompatible.js',
    expectSc1090: true,
    minSc1090: 2,
  },
];

function runScriptcCoverage(entry) {
  const result = spawnSync(
    'npx',
    [
      '--yes',
      `scriptc@${SCRIPTC_VERSION}`,
      'coverage',
      entry,
      '--print',
      'diagnostics',
    ],
    {
      encoding: 'utf8',
      maxBuffer: 10 * 1024 * 1024,
      env: process.env,
    },
  );

  const stdout = result.stdout || '';
  const stderr = result.stderr || '';
  const combined = `${stdout}\n${stderr}`;

  let diagnosticsJson = null;
  const jsonStart = stdout.indexOf('{');
  if (jsonStart !== -1) {
    try {
      diagnosticsJson = JSON.parse(stdout.slice(jsonStart));
    } catch {
      diagnosticsJson = null;
    }
  }

  return {
    status: result.status,
    error: result.error,
    stdout,
    stderr,
    combined,
    diagnosticsJson,
  };
}

function sc1090Count(diagnosticsJson) {
  if (!diagnosticsJson || !Array.isArray(diagnosticsJson.diagnostics)) {
    return 0;
  }
  return diagnosticsJson.diagnostics.filter((d) => d && d.code === 'SC1090')
    .length;
}

function main() {
  let failed = 0;

  console.log(`scriptc preflight harness (scriptc@${SCRIPTC_VERSION})`);
  console.log(`fixtures: ${fixturesDir}`);

  for (const testCase of cases) {
    const entry = path.join(fixturesDir, testCase.file);
    process.stdout.write(`- ${testCase.name} ... `);
    const run = runScriptcCoverage(entry);

    if (run.error) {
      console.log('ERROR');
      console.error(run.error);
      failed += 1;
      continue;
    }

    if (!run.diagnosticsJson) {
      console.log('ERROR (no diagnostics JSON)');
      console.error(run.combined.slice(0, 2000));
      failed += 1;
      continue;
    }

    const count = sc1090Count(run.diagnosticsJson);

    if (testCase.expectSc1090) {
      const min = testCase.minSc1090 ?? 1;
      if (count < min) {
        console.log(`FAIL (expected >= ${min} SC1090, got ${count})`);
        failed += 1;
        continue;
      }
      console.log(`ok (${count} SC1090 as expected)`);
      continue;
    }

    if (count > 0 || run.diagnosticsJson.success === false) {
      console.log(
        `FAIL (${count} SC1090, success=${run.diagnosticsJson.success})`,
      );
      console.error(JSON.stringify(run.diagnosticsJson.diagnostics, null, 2));
      failed += 1;
      continue;
    }

    console.log('ok (0 SC1090)');
  }

  if (failed > 0) {
    console.error(`\n${failed} scriptc preflight case(s) failed`);
    process.exit(1);
  }

  console.log('\nAll scriptc preflight cases passed');
}

main();
