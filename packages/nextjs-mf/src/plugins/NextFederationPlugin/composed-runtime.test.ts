import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';

jest.setTimeout(60000);

describe('CommonJS NextFederationPlugin with a composed runtime', () => {
  it('injects ESM runtime plugins into server and client compilers without duplicating the runtime', async () => {
    // Native Node loads the built wrapper and its dependencies just as
    // next.config.js does, without Jest transforming published files.
    const { stdout } = await promisify(execFile)(
      process.execPath,
      [path.join(__dirname, 'fixtures/composed-runtime.cjs')],
      { cwd: path.join(__dirname, '../../..'), timeout: 50000 },
    );
    expect(stdout).toContain(
      'Composed Next server and client runtimes compiled successfully',
    );
  });
});
