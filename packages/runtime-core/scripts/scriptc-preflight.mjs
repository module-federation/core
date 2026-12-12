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
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixturesDir = path.resolve(
  __dirname,
  '../__tests__/scriptc-preflight/fixtures',
);
const SCRIPTC_VERSION = '0.5.2';

const builtEntry = path.resolve(__dirname, '../dist/index.cjs');
const fixture = (file) => path.join(fixturesDir, file);

// `compatible` fixtures must pass preflight; `incompatible` fixtures must be
// rejected with SC1090. The built entry is the shipped runtime: it must have no
// SC1090, although other, unrelated diagnostics can still reject it.
const cases = [
  {
    name: 'hooks-compatible',
    entry: fixture('hooks-compatible.js'),
    expect: 'pass',
  },
  {
    name: 'setShared-compatible',
    entry: fixture('setShared-compatible.js'),
    expect: 'pass',
  },
  {
    name: 'hooks-incompatible',
    entry: fixture('hooks-incompatible.js'),
    expect: 'reject',
    minSc1090: 2,
  },
  {
    name: 'setShared-incompatible',
    entry: fixture('setShared-incompatible.js'),
    expect: 'reject',
    minSc1090: 2,
  },
  { name: 'built runtime-core', entry: builtEntry, expect: 'no-sc1090' },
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
    signal: result.signal,
    error: result.error,
    stdout,
    stderr,
    combined,
    diagnosticsJson,
  };
}

function sc1090Count(diagnosticsJson) {
  return diagnosticsJson.diagnostics.filter((d) => d && d.code === 'SC1090')
    .length;
}

// scriptc exits 0 when preflight passes and 1 when it rejects the input with
// diagnostics. Anything else is a compiler failure, not a preflight result.
function preflightOutcome(run) {
  if (run.error) return { error: String(run.error) };
  if (run.signal) return { error: `scriptc was killed by ${run.signal}` };
  const json = run.diagnosticsJson;
  if (!json || !Array.isArray(json.diagnostics)) {
    return { error: 'scriptc printed no diagnostics array' };
  }
  if (run.status === 0 && json.success === true) return { passed: true, json };
  if (
    run.status === 1 &&
    json.success === false &&
    json.phase === 'preflight'
  ) {
    return { passed: false, json };
  }
  return {
    error: `unexpected scriptc result: exit ${run.status}, success=${json.success}, phase=${json.phase}`,
  };
}

function main() {
  let failed = 0;

  console.log(`scriptc preflight harness (scriptc@${SCRIPTC_VERSION})`);
  console.log(`fixtures: ${fixturesDir}`);

  for (const testCase of cases) {
    process.stdout.write(`- ${testCase.name} ... `);
    if (!existsSync(testCase.entry)) {
      console.log(
        `ERROR (${testCase.entry} is missing; build runtime-core first)`,
      );
      failed += 1;
      continue;
    }
    const run = runScriptcCoverage(testCase.entry);
    const outcome = preflightOutcome(run);

    if (outcome.error) {
      console.log(`ERROR (${outcome.error})`);
      console.error(run.combined.slice(0, 2000));
      failed += 1;
      continue;
    }

    const count = sc1090Count(outcome.json);
    const ok =
      testCase.expect === 'pass'
        ? outcome.passed && count === 0
        : testCase.expect === 'reject'
          ? !outcome.passed && count >= testCase.minSc1090
          : count === 0;

    if (!ok) {
      console.log(
        `FAIL (${count} SC1090, preflight ${outcome.passed ? 'passed' : 'rejected'})`,
      );
      console.error(JSON.stringify(outcome.json.diagnostics, null, 2));
      failed += 1;
      continue;
    }

    console.log(
      `ok (${count} SC1090, preflight ${outcome.passed ? 'passed' : 'rejected'})`,
    );
  }

  if (failed > 0) {
    console.error(`\n${failed} scriptc preflight case(s) failed`);
    process.exit(1);
  }

  console.log('\nAll scriptc preflight cases passed');
}

main();
