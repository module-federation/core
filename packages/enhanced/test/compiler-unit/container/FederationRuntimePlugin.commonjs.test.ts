import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';

describe('federation bootstrap in a CommonJS package', () => {
  it('compiles full and composed entries with extensionless runtime plugins', async () => {
    const { stdout } = await promisify(execFile)(
      process.execPath,
      [path.join(__dirname, 'fixtures/commonjs-runtime.cjs')],
      { timeout: 50000 },
    );
    expect(stdout).toContain(
      'CommonJS package bootstraps and extensionless runtime plugins compiled successfully',
    );
  }, 60000);
});
