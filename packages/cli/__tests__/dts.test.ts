import { expect, it } from '@rstest/core';
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';

const mfBin = path.resolve(__dirname, '../bin/mf.js');

it('mf dts exits non-zero when abortOnError is set and a remote types archive cannot be downloaded', async () => {
  const server = createServer((_request, response) => {
    response.writeHead(404).end();
  });
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve()),
  );
  const { port } = server.address() as AddressInfo;
  const root = mkdtempSync(path.join(tmpdir(), 'mf-cli-dts-'));
  writeFileSync(path.join(root, 'tsconfig.json'), '{}');
  writeFileSync(
    path.join(root, 'module-federation.config.ts'),
    `export default ${JSON.stringify({
      name: 'host',
      remotes: { remote: `remote@http://127.0.0.1:${port}/remoteEntry.js` },
      dts: {
        consumeTypes: {
          abortOnError: true,
          maxRetries: 1,
          consumeAPITypes: false,
        },
      },
    })};\n`,
  );

  try {
    const exitCode = await new Promise((resolve) => {
      execFile(
        process.execPath,
        [mfBin, 'dts', '--generate', 'false'],
        { cwd: root, timeout: 30000 },
        (error) => resolve(error ? error.code : 0),
      );
    });
    expect(exitCode).toBe(1);
  } finally {
    server.close();
    rmSync(root, { recursive: true, force: true });
  }
});
