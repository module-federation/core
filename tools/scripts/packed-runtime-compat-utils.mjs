import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFile, execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { promisify } from 'node:util';

const execute = promisify(execFile);

/** Read the checkout's option contract; package versions do not identify a stack layer. */
export function detectReleasePolicy(schemaFile) {
  const schema = JSON.parse(readFileSync(schemaFile, 'utf8'));
  const experiments = schema.properties?.experiments;
  assert(
    experiments && typeof experiments === 'object',
    `Missing experiments schema: ${schemaFile}`,
  );
  let definition;
  if (experiments.$ref) {
    assert.match(experiments.$ref, /^#\/definitions\/[^/]+$/);
    definition = schema.definitions?.[experiments.$ref.split('/').at(-1)];
    assert(definition, `Missing experiments definition: ${experiments.$ref}`);
  }
  const properties = experiments.properties || definition?.properties;
  assert(
    properties && typeof properties === 'object',
    `Missing experiments properties: ${schemaFile}`,
  );
  const option =
    properties.composedRuntime ?? schema.definitions?.composedRuntime;
  // Both releases expose the flag. The major keeps it as an opt-out.
  return option === undefined || option.default === true ? 'major' : 'minor';
}

/** Read actual packed manifests, rather than assuming archive filenames. */
export function readPackedPackages(directory) {
  const packages = new Map();
  for (const filename of readdirSync(directory).sort()) {
    if (!filename.endsWith('.tgz')) continue;
    const path = resolve(directory, filename);
    const manifest = JSON.parse(
      execFileSync('tar', ['-xOf', path, 'package/package.json'], {
        encoding: 'utf8',
        maxBuffer: 4 * 1024 * 1024,
      }),
    );
    assert.equal(typeof manifest.name, 'string', `Unnamed tarball: ${path}`);
    assert.equal(
      typeof manifest.version,
      'string',
      `Unversioned tarball: ${path}`,
    );
    assert(!packages.has(manifest.name), `Duplicate package: ${manifest.name}`);
    packages.set(manifest.name, {
      path,
      manifest,
      integrity: integrity(readFileSync(path)),
    });
  }
  assert(packages.size > 0, `No package tarballs found in ${directory}`);
  return packages;
}

/** Install outside the workspace; every supplied tarball also overrides nested copies. */
export async function installPackedConsumer(
  directory,
  { packages, dependencies = {}, overrides = {}, storeDir },
) {
  mkdirSync(directory, { recursive: true });
  const packed = Object.fromEntries(
    [...packages].map(([name, entry]) => [name, `file:${entry.path}`]),
  );
  writeFileSync(
    resolve(directory, 'package.json'),
    `${JSON.stringify(
      {
        name: 'packed-runtime-compat-consumer',
        version: '0.0.0',
        private: true,
        type: 'module',
        dependencies: { ...dependencies, ...packed },
        pnpm: { overrides: { ...overrides, ...packed } },
      },
      null,
      2,
    )}\n`,
  );
  await runChecked(
    'pnpm',
    [
      'install',
      '--ignore-workspace',
      '--no-frozen-lockfile',
      '--ignore-scripts',
      '--reporter=append-only',
      ...(storeDir ? ['--store-dir', storeDir] : []),
    ],
    { cwd: directory },
  );
}

export async function runChecked(command, args, options = {}) {
  const { printOutput = true, ...executionOptions } = options;
  try {
    const result = await execute(command, args, {
      encoding: 'utf8',
      timeout: 10 * 60 * 1000,
      maxBuffer: 64 * 1024 * 1024,
      ...executionOptions,
    });
    if (printOutput) {
      process.stdout.write(result.stdout || '');
      process.stderr.write(result.stderr || '');
    }
    return result;
  } catch (error) {
    process.stderr.write(error.stdout || '');
    process.stderr.write(error.stderr || '');
    throw error;
  }
}

export function integrity(bytes) {
  return `sha512-${createHash('sha512').update(bytes).digest('base64')}`;
}

/** The recorded digest makes the published baseline immutable across CI runs. */
export async function downloadPublishedBaseline(baseline, directory) {
  mkdirSync(directory, { recursive: true });
  for (const [name, entry] of Object.entries(baseline.packages)) {
    const url = new URL(entry.tarball);
    assert.equal(url.origin, 'https://registry.npmjs.org');
    const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
    assert(
      response.ok,
      `${name}: tarball download returned ${response.status}`,
    );
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.equal(
      integrity(bytes),
      entry.integrity,
      `${name}: tarball integrity`,
    );
    writeFileSync(resolve(directory, url.pathname.split('/').at(-1)), bytes);
  }
  const packages = readPackedPackages(directory);
  assert.equal(packages.size, Object.keys(baseline.packages).length);
  for (const [name, entry] of packages) {
    assert(name in baseline.packages, `Unexpected published package ${name}`);
    assert.equal(entry.manifest.version, baseline.version, name);
  }
  return packages;
}
