/** @jest-environment node */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const RUNNER = path.join(__dirname, 'fixtures/bridgeMetadataRunner.mjs');
const REBUILD_TIMEOUT_MS = 30_000;
const PROCESS_TIMEOUT_MS = 120_000;

const WATCH_FILES: Record<string, string> = {
  'package.json': JSON.stringify({ name: 'watch_remote', version: '1.0.0' }),
  'entry.js': "export {default} from '@barrel';",
  'barrel.js': "export {default} from '@bridge';",
  'bridge.js':
    'const createBridgeComponent = options => options; export default createBridgeComponent({rootComponent: () => null, isService: true});',
  'card.js': 'export default () => null;',
};

describe.each(['webpack', 'rspack', 'rspack-native'] as const)(
  '%s Service metadata rebuilds',
  (bundler) => {
    it(
      'updates an aliased re-export in both directions while retaining cached modules',
      async () => {
        const directory = fs.mkdtempSync(
          path.join(os.tmpdir(), 'mf-bridge-watch-'),
        );
        for (const [filename, code] of Object.entries(WATCH_FILES)) {
          fs.writeFileSync(path.join(directory, filename), code);
        }
        try {
          await execFileAsync(
            process.execPath,
            [
              RUNNER,
              'watch',
              bundler,
              directory,
              JSON.stringify({ rebuildTimeoutMs: REBUILD_TIMEOUT_MS }),
            ],
            { encoding: 'utf8', timeout: PROCESS_TIMEOUT_MS },
          ).catch((error: Error & { stdout?: string; stderr?: string }) => {
            throw new Error(
              [
                `${bundler} Bridge metadata watch process failed: ${error.message}`,
                error.stdout,
                error.stderr,
              ]
                .filter(Boolean)
                .join('\n'),
            );
          });
          expect(
            JSON.parse(
              fs.readFileSync(path.join(directory, 'revisions.json'), 'utf8'),
            ),
          ).toEqual(['render/App', null, 'render/App']);
        } finally {
          fs.rmSync(directory, { recursive: true, force: true });
        }
      },
      PROCESS_TIMEOUT_MS + 10_000,
    );
  },
);
