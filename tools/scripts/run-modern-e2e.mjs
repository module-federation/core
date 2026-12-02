#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import {
  DETACHED_PROCESS_GROUP,
  formatExit,
  isExpectedServeExit,
  runGuardedCommand,
  shutdownServe,
  spawnWithPromise,
} from './e2e-process-utils.mjs';

const MODERN_APPS = [
  'modernjs-ssr-dynamic-nested-remote',
  'modernjs-ssr-dynamic-remote',
  'modernjs-ssr-dynamic-remote-new-version',
  'modernjs-ssr-host',
  'modernjs-ssr-nested-remote',
  'modernjs-ssr-remote',
  'modernjs-ssr-remote-new-version',
];

const MODERN_PORTS = ['3050', '3051', '3052', '3053', '3054', '3055', '3056'];
const MODERN_MANIFEST_URLS = [
  'http://127.0.0.1:3050/mf-manifest.json',
  'http://127.0.0.1:3051/static/mf-manifest.json',
  'http://127.0.0.1:3052/mf-manifest.json',
  'http://127.0.0.1:3053/mf-manifest.json',
  'http://127.0.0.1:3054/mf-manifest.json',
  'http://127.0.0.1:3055/mf-manifest.json',
  'http://127.0.0.1:3056/mf-manifest.json',
];
const MODERN_WAIT_TARGETS = [
  ...MODERN_PORTS.map((port) => `tcp:${port}`),
  ...MODERN_MANIFEST_URLS.map(
    (url) => `http-get://${url.replace('http://', '')}`,
  ),
];

const KILL_PORT_ARGS = ['npx', 'kill-port', ...MODERN_PORTS];
const MODERN_WAIT_TIMEOUT_MS = 180_000;
const MODERN_SERVE_CMD = [
  'pnpm',
  'exec',
  'turbo',
  'run',
  'dev',
  ...MODERN_APPS.map((appName) => `--filter=${appName}`),
  '--concurrency=20',
];

const SCENARIOS = {
  test: {
    label: 'modernjs readiness verification',
    serveCmd: MODERN_SERVE_CMD,
    waitTargets: MODERN_WAIT_TARGETS,
    verifyManifest: true,
  },
  manifest: {
    label: 'modernjs manifest verification',
    serveCmd: MODERN_SERVE_CMD,
    waitTargets: MODERN_WAIT_TARGETS,
    verifyManifest: true,
  },
};

const VALID_MODES = new Set(['test', 'manifest', 'all']);

async function main() {
  const modeArg = process.argv.find((arg) => arg.startsWith('--mode='));
  const mode = modeArg ? modeArg.split('=')[1] : 'test';

  if (!VALID_MODES.has(mode)) {
    console.error(
      `Unknown mode "${mode}". Expected one of ${Array.from(VALID_MODES).join(', ')}`,
    );
    process.exitCode = 1;
    return;
  }

  const targets = mode === 'all' ? ['test', 'manifest'] : [mode];

  for (const target of targets) {
    await runScenario(target);
  }
}

async function runScenario(name) {
  const scenario = SCENARIOS[name];
  if (!scenario) {
    throw new Error(`Unknown scenario: ${name}`);
  }

  console.log(`\n[modern-e2e] Starting ${scenario.label}`);

  await runKillPort();

  const serve = spawn(scenario.serveCmd[0], scenario.serveCmd.slice(1), {
    stdio: 'inherit',
    detached: true,
  });
  serve[DETACHED_PROCESS_GROUP] = true;

  let serveExitInfo;
  let shutdownRequested = false;

  const serveExitPromise = new Promise((resolve, reject) => {
    serve.on('exit', (code, signal) => {
      serveExitInfo = { code, signal };
      resolve(serveExitInfo);
    });
    serve.on('error', reject);
  });

  try {
    await runGuardedCommand(
      'waiting for modernjs services',
      serveExitPromise,
      () =>
        spawnWithPromise('npx', [
          'wait-on',
          `--timeout=${MODERN_WAIT_TIMEOUT_MS}`,
          ...scenario.waitTargets,
        ]),
      () => shutdownRequested,
    );

    if (scenario.verifyManifest) {
      await runGuardedCommand(
        'validating modernjs manifest responses',
        serveExitPromise,
        () =>
          spawnWithPromise(process.execPath, [
            '-e',
            buildManifestValidationScript(MODERN_MANIFEST_URLS),
          ]),
        () => shutdownRequested,
      );
    }

    if (scenario.e2eCmd) {
      await runGuardedCommand(
        'running modernjs e2e tests',
        serveExitPromise,
        () => spawnWithPromise(scenario.e2eCmd[0], scenario.e2eCmd.slice(1)),
        () => shutdownRequested,
      );
    }
  } finally {
    shutdownRequested = true;

    let serveExitError = null;
    try {
      await shutdownServe(serve, serveExitPromise);
    } catch (error) {
      console.error('[modern-e2e] Serve command emitted error:', error);
      serveExitError = error;
    }

    await runKillPort();

    if (serveExitError) {
      throw serveExitError;
    }
  }

  if (!isExpectedServeExit(serveExitInfo)) {
    throw new Error(
      `Serve command for ${scenario.label} exited unexpectedly with ${formatExit(serveExitInfo)}`,
    );
  }

  console.log(`[modern-e2e] Finished ${scenario.label}`);
}

async function runKillPort() {
  const { promise } = spawnWithPromise(
    KILL_PORT_ARGS[0],
    KILL_PORT_ARGS.slice(1),
  );
  try {
    await promise;
  } catch (error) {
    console.warn('[modern-e2e] kill-port command failed:', error.message);
  }
}

export function buildManifestValidationScript(
  urls,
  { timeoutMs = MODERN_WAIT_TIMEOUT_MS, pollIntervalMs = 250 } = {},
) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) {
    throw new Error('Manifest readiness timeout must be a positive integer.');
  }
  if (!Number.isSafeInteger(pollIntervalMs) || pollIntervalMs < 0) {
    throw new Error(
      'Manifest readiness interval must be a nonnegative integer.',
    );
  }

  return `
    (async () => {
      const urls = ${JSON.stringify(urls)};
      const deadline = Date.now() + ${timeoutMs};
      await Promise.all(
        urls.map(async (url) => {
          let lastFailure = 'no response received';
          let lastResponseFailure = '';
          while (true) {
            const remaining = deadline - Date.now();
            if (remaining <= 0) {
              throw new Error(
                'Timed out after ${timeoutMs}ms waiting for valid JSON from ' +
                url + ': ' + lastFailure,
              );
            }

            let responseDetail = '';
            try {
              const response = await fetch(url, {
                signal: AbortSignal.timeout(remaining),
              });
              const contentType = (response.headers.get('content-type') || 'unknown').slice(0, 80);
              responseDetail = 'status ' + response.status + ' (' + contentType + ')';
              const payload = await response.text();
              responseDetail += '; body ' + JSON.stringify(payload.replace(/\\s+/g, ' ').slice(0, 240));
              if (response.ok) {
                try {
                  JSON.parse(payload);
                  return;
                } catch {
                  lastResponseFailure = 'invalid JSON; ' + responseDetail;
                }
              } else {
                lastResponseFailure = responseDetail;
              }
              lastFailure = lastResponseFailure;
            } catch (error) {
              const detail = responseDetail || lastResponseFailure;
              lastFailure = (detail ? detail + '; ' : '') +
                String(error.message || error).slice(0, 240);
            }

            const pause = Math.min(${pollIntervalMs}, deadline - Date.now());
            if (pause > 0) {
              await new Promise((resolve) => setTimeout(resolve, pause));
            }
          }
        }),
      );
    })().catch((error) => {
      console.error(error);
      process.exit(1);
    });
  `;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main().catch((error) => {
    console.error('[modern-e2e] Error:', error);
    process.exitCode = 1;
  });
}
