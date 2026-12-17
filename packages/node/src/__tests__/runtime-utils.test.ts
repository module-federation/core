import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

it('resets the active runtime through the bundled CommonJS Node utilities', async () => {
  const output = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-node-utils-'));
  try {
    await run(process.execPath, [
      path.join(__dirname, 'fixtures/runtime-utils/build.cjs'),
      output,
    ]);
    const { stdout } = await run(process.execPath, [
      path.join(output, 'main.js'),
    ]);
    expect(JSON.parse(stdout)).toBeNull();
  } finally {
    fs.rmSync(output, { recursive: true, force: true });
  }
}, 60000);
