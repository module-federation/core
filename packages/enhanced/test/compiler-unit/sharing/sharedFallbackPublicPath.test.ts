import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { expect, it } from '@rstest/core';

const root = path.resolve(__dirname, '../../../../..');

async function runHost(...args: string[]) {
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [path.join(root, 'tools/repros/shared-fallback-public-path.cjs'), ...args],
    { cwd: root, timeout: 60000 },
  );
  return stdout;
}

it('loads the emitted shared fallback using the configured public path without async chunks', async () => {
  const stdout = await runHost();
  expect(stdout).toContain('"value": "secondary-shared-fallback"');
  expect(stdout).toContain(
    '/independent-packages/shared_lib/1.0.0/share-entry.js',
  );
}, 60000);

it('starts a Node host with auto public path when the shared dependency is unused', async () => {
  expect(await runHost('--unused-share')).toContain('host started');
}, 60000);
