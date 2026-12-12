import { execFileSync } from 'node:child_process';
import path from 'node:path';

describe('published error helper paths', () => {
  test('keeps the ESM and CommonJS deep imports usable after package builds', () => {
    execFileSync(
      process.execPath,
      [path.join(__dirname, 'fixtures/error-code-compat.mjs')],
      { stdio: 'pipe' },
    );
  });
});
