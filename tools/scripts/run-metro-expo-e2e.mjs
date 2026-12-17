#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { Script } from 'node:vm';
import {
  runGuardedCommand,
  shutdownServe,
  spawnWithPromise,
} from './e2e-process-utils.mjs';
import {
  buildNativeApp,
  collectExpoRequestDiagnostics,
  createPnpmCommands,
  prepareExpoHome,
  selectAndroidEmulator,
  selectIosSimulator,
} from './metro-expo-native.mjs';
import {
  captureNativeFailureOutput,
  collectAndroidGradleDiagnostics,
} from './metro-expo-gradle.mjs';
import {
  EXPO_GO_APP_ID,
  EXPO_GO_PROVISION_PORT,
  assertExpoGoColdRequests,
  assertUnwarmedExpoGoServers,
  collectExpoGoDiagnostics,
  expoGoLogPredicate,
  openExpoGoProject,
  provisionExpoGo,
} from './metro-expo-go.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const HOST = join(ROOT, 'apps/metro-expo-host');
const REMOTE = join(ROOT, 'apps/metro-expo-remote');
const CARD = join(REMOTE, 'src/Card.js');
const APP_ID = 'com.modulefederation.expoe2e';
// Expo's CLI, native virtual-entry rewrite, and Metro must agree on the root.
// Set the public opt-out before any child CLI starts, including provisioning.
const FIXTURE_ENV = {
  ...process.env,
  EXPO_NO_METRO_WORKSPACE_ROOT: '1',
};
const EXPECTED = {
  expo: '58.1.0',
  '@expo/cli': '58.1.22',
  '@expo/metro-config': '58.0.24',
  '@babel/types': '7.29.15',
  'expo-modules-core': '58.2.0',
  react: '19.3.0',
  'react-native': '0.88.1',
  metro: '0.87.1',
  'metro-config': '0.87.1',
  'metro-file-map': '0.87.1',
  'metro-resolver': '0.87.1',
  'metro-source-map': '0.87.1',
};
const children = [];
const servers = [];
const abort = new AbortController();
let artifacts;
let packageManager;
let originalCard;
let originalHostManifest;

process.once('SIGINT', () => abort.abort(new Error('Interrupted by SIGINT')));
process.once('SIGTERM', () => abort.abort(new Error('Interrupted by SIGTERM')));

main().catch(async (error) => {
  console.error('[metro-expo-e2e]', error);
  if (artifacts) {
    await writeFile(
      join(artifacts, 'failure.json'),
      JSON.stringify(
        {
          passed: false,
          error: String(error),
          stack: error.stack,
          ...(error instanceof AggregateError
            ? {
                causes: error.errors.map((cause) => ({
                  error: String(cause),
                  stack: cause?.stack,
                })),
              }
            : {}),
        },
        null,
        2,
      ) + '\n',
    );
  }
  process.exitCode = 1;
});

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(
      'Usage: node tools/scripts/run-metro-expo-e2e.mjs ' +
        '--platform=android|ios [--device=<emulator serial or simulator UDID>]\n' +
        '       --platform=ios --runtime=expo-go uses the real Expo Go simulator app.\n' +
        '       --check verifies installed packages and built source only.\n' +
        '       --bundles compiles real Expo bundles and verifies remote file watching.\n' +
        '       --serve runs the two real Expo dev servers until interrupted.\n' +
        'Set MF_EXPO_SHARE_EXPO=1 to also share expo and expo-modules-core.',
    );
    return;
  }
  const native = !options.check && !options.serve && !options.bundles;
  const expoGo = options.runtime === 'expo-go';
  if (
    options.runtime &&
    !['development-build', 'expo-go'].includes(options.runtime)
  ) {
    throw new Error(`Unsupported runtime: ${options.runtime}`);
  }
  if (expoGo && (!native || options.platform !== 'ios')) {
    throw new Error(
      'Expo Go acceptance requires --platform=ios without --check, --serve, or --bundles.',
    );
  }
  if (options.platform && !['android', 'ios'].includes(options.platform)) {
    throw new Error(`Unsupported platform: ${options.platform}`);
  }
  if (native && !['android', 'ios'].includes(options.platform)) {
    throw new Error(
      'This native lane requires --platform=android or --platform=ios.',
    );
  }
  if (native && options.platform === 'ios' && process.platform !== 'darwin') {
    throw new Error('The iOS native lanes require macOS and Xcode.');
  }

  const mode =
    process.env.MF_EXPO_SHARE_EXPO === '1' ? 'shared-expo' : 'shared-react';
  artifacts = join(
    HOST,
    'e2e/artifacts',
    `${new Date().toISOString().replaceAll(':', '-')}-${options.platform ?? 'bundles'}-${expoGo ? 'expo-go' : 'development-build'}-${mode}`,
  );
  await mkdir(artifacts, { recursive: true });
  let device;
  let deviceInfo;
  let expoGoInfo;
  let fixtureServersStarted = false;
  const metroEnv = {
    ...FIXTURE_ENV,
    EXPO_NO_TELEMETRY: '1',
    REACT_NATIVE_PACKAGER_HOSTNAME: '127.0.0.1',
    ...(expoGo ? { EXPO_NO_DEV_MENU: '1' } : {}),
  };
  // Expo deliberately disables Metro file watching when CI=true. Keep the
  // outer job noninteractive, but enable actual HMR in these child servers.
  delete metroEnv.CI;

  try {
    const manifest = JSON.parse(
      await readFile(join(ROOT, 'package.json'), 'utf8'),
    );
    packageManager = await createPnpmCommands({
      packageManager: manifest.packageManager,
      run,
      start,
      signal: abort.signal,
    });
    console.log(
      `[metro-expo-e2e] Using pnpm ${packageManager.version} via ${packageManager.command}.`,
    );
    if (native) {
      await run('maestro', ['--version']);
      if (options.platform === 'ios') {
        await prepareExpoHome({ env: FIXTURE_ENV, cwd: HOST });
        deviceInfo = selectIosSimulator(
          await run('xcrun', [
            'simctl',
            'list',
            'devices',
            'available',
            '--json',
          ]),
          options.device,
        );
        device = deviceInfo.udid;
        if (deviceInfo.state !== 'Booted')
          await run('xcrun', ['simctl', 'boot', device]);
        await run('xcrun', ['simctl', 'bootstatus', device, '-b']);
      } else {
        device = selectAndroidEmulator(
          await run('adb', ['devices']),
          options.device,
        );
      }
    }
    if (!options.check) {
      // Cache dependencies, but run Metro's build script so pnpm refreshes
      // the injected copies even when Turbo can restore every artifact.
      await pnpm([
        'exec',
        'turbo',
        'run',
        'build',
        '--filter=@module-federation/metro^...',
      ]);
      await pnpm(['--filter', '@module-federation/metro', 'run', 'build']);
    }
    const versions = await verifyFixture();
    await writeFile(
      join(artifacts, 'versions.json'),
      JSON.stringify(
        {
          mode,
          platform: options.platform,
          runtime: expoGo ? 'expo-go' : 'development-build',
          device: deviceInfo ?? device,
          versions,
        },
        null,
        2,
      ) + '\n',
    );
    if (options.check) {
      console.log(
        '[metro-expo-e2e] Package/source preflight passed; no native test ran.',
      );
      return;
    }

    await assertPortFree(8081);
    await assertPortFree(8082);
    if (native) {
      if (options.platform === 'android') {
        for (const port of [8081, 8082]) {
          await run('adb', [
            '-s',
            device,
            'reverse',
            `tcp:${port}`,
            `tcp:${port}`,
          ]);
        }
        start('adb', ['-s', device, 'logcat', '-v', 'threadtime'], {
          log: 'android-logcat.log',
          quiet: true,
        });
      } else {
        start(
          'xcrun',
          [
            'simctl',
            'spawn',
            device,
            'log',
            'stream',
            '--level',
            'debug',
            '--style',
            'compact',
            '--predicate',
            expoGo
              ? expoGoLogPredicate()
              : 'process CONTAINS "Federation" OR subsystem CONTAINS "react"',
          ],
          { log: 'ios-simulator.log', quiet: true },
        );
      }
      if (expoGo) {
        await assertPortFree(EXPO_GO_PROVISION_PORT);
        expoGoInfo = await provisionExpoGo({
          device,
          cwd: HOST,
          env: metroEnv,
          runPnpm: pnpm,
          launchShell: () =>
            flow(
              'expo-go-shell',
              { platform: 'ios', device, appId: EXPO_GO_APP_ID },
              'expo-go-provision-shell',
            ),
          startPnpm: (...args) => {
            const process = packageManager.start(...args);
            servers.push(process);
            return process;
          },
          stop: async (process) => {
            servers.splice(servers.indexOf(process), 1);
            await shutdownServe(process.child, process.exited);
          },
          until,
          run,
        });
        await assertPortFree(EXPO_GO_PROVISION_PORT);
        await writeFile(
          join(artifacts, 'expo-go-provision.json'),
          JSON.stringify(expoGoInfo, null, 2) + '\n',
        );
      } else {
        originalHostManifest = await readFile(
          join(HOST, 'package.json'),
          'utf8',
        );
        // Build before starting Metro so Maestro makes the first request to
        // fresh graphs. iOS installs without launching; Android's Expo launch
        // is stopped below. --no-install preserves the locked JS dependencies.
        const nativeBuild = await buildNativeApp({
          platform: options.platform,
          device,
          appId: APP_ID,
          cwd: HOST,
          run,
          pnpm,
          onAndroidBuildFailure: ({ output }) =>
            collectAndroidGradleDiagnostics({
              cwd: HOST,
              artifacts,
              buildOutput: output,
              env: FIXTURE_ENV,
              signal: abort.signal,
            }),
        });
        if (options.platform === 'ios') {
          await writeFile(
            join(artifacts, 'native-ios-install.json'),
            JSON.stringify(nativeBuild, null, 2) + '\n',
          );
        } else
          await run('adb', ['-s', device, 'shell', 'am', 'force-stop', APP_ID]);
      }
    }
    for (const [name, cwd, port] of [
      ['remote', REMOTE, 8082],
      ['host', HOST, 8081],
    ]) {
      const process = packageManager.start(
        [
          'exec',
          'expo',
          'start',
          ...(expoGo ? ['--go'] : []),
          '--localhost',
          '--port',
          String(port),
          '--clear',
        ],
        {
          cwd,
          env: metroEnv,
          log: `${name}-metro.log`,
        },
      );
      servers.push(process);
      // /status verifies the server without compiling/warming any entry graph.
      await until(
        async () => {
          try {
            const response = await fetch(`http://127.0.0.1:${port}/status`, {
              signal: AbortSignal.timeout(2000),
            });
            return (
              response.ok &&
              (await response.text()).includes('packager-status:running')
            );
          } catch {
            return false;
          }
        },
        120_000,
        `${name} Metro startup`,
      );
    }

    fixtureServersStarted = true;

    if (options.serve) {
      console.log(
        '[metro-expo-e2e] Dev servers ready on 8081/8082; no native test ran.',
      );
      await withAbort(
        Promise.race(servers.map(({ exited }) => exited)).then(() => {
          throw new Error('An Expo development server exited.');
        }),
      );
      return;
    }

    originalCard = await readFile(CARD, 'utf8');
    if (originalCard.split('Remote revision A').length !== 2) {
      throw new Error(
        'Card.js must contain exactly one baseline revision marker.',
      );
    }
    const revisionB = originalCard.replace(
      'Remote revision A',
      'Remote revision B',
    );
    if (options.bundles) {
      const platform = options.platform ?? 'android';
      await checkBundles(revisionB, platform);
      await writeResult({
        kind: 'bundle-contract',
        platform,
        mode,
        gates: [
          'native-virtual-entry',
          'host-bundle',
          'remote-entry',
          'remote-component',
          'host-split',
          'nested-split',
          'file-watching',
        ],
        nativeRuntimeExecuted: false,
      });
      console.log(
        `[metro-expo-e2e] Expo bundle/watcher contract passed; native runtime was not executed. Artifacts: ${artifacts}`,
      );
      return;
    }

    const target = {
      platform: options.platform,
      device,
      appId: expoGo ? EXPO_GO_APP_ID : APP_ID,
    };
    let expoGoLaunch;
    if (expoGo) {
      // Provisioning used port 8083 and ended before these two processes began.
      // A native process restart and empty transport maps exclude warmup evidence.
      expoGoLaunch = await openExpoGoProject({
        device,
        phase: 'startup',
        launchShell: () =>
          flow('expo-go-shell', target, 'expo-go-startup-shell'),
        run,
        beforeOpen: async () =>
          assertUnwarmedExpoGoServers(await readRequestCounts()),
      });
    } else {
      await flow('launch', target);
    }
    await flow('startup', target);
    if (expoGo) {
      const requests = await readRequestCounts();
      assertExpoGoColdRequests(requests);
      await writeFile(
        join(artifacts, 'expo-go-cold-start.json'),
        JSON.stringify({ ...expoGoLaunch, device, requests }, null, 2) + '\n',
      );
    }

    // Real source edit through the remote's Metro watcher. A full reload would
    // reset either counter and fail the flow, even if the new text appears.
    await writeFile(CARD, revisionB);
    await flow('refresh', target);

    const armedRetry = await requestControl('POST');
    if (
      !armedRetry.armed ||
      armedRetry.rejected !== 0 ||
      armedRetry.requests !== 0
    ) {
      throw new Error(
        `Remote split retry requires a fresh request: ${JSON.stringify(armedRetry)}`,
      );
    }
    await flow('retry-failure', target);
    const failedRetry = await requestControl('GET');
    if (
      failedRetry.armed ||
      failedRetry.rejected !== 1 ||
      failedRetry.requests !== 1
    ) {
      throw new Error(
        `Expected exactly one rejected remote split request before retry: ${JSON.stringify(failedRetry)}`,
      );
    }
    await flow('retry-success', target);
    const retry = await requestControl('GET');
    if (retry.armed || retry.rejected !== 1 || retry.requests < 2) {
      throw new Error(
        `Transient failure was not exercised correctly: ${JSON.stringify(retry)}`,
      );
    }
    await writeFile(
      join(artifacts, 'retry.json'),
      JSON.stringify(retry, null, 2) + '\n',
    );

    // Prove that Metro observed the invalid source, then repair it. Merely
    // toggling the file quickly could otherwise produce a false green.
    const remoteLog = join(artifacts, 'remote-metro.log');
    const logOffset = (await readFile(remoteLog, 'utf8')).length;
    await writeFile(
      CARD,
      revisionB + '\nconst MF_E2E_EXPECTED_SYNTAX_FAILURE = ;\n',
    );
    await until(
      async () => {
        const output = (await readFile(remoteLog, 'utf8')).slice(logOffset);
        return /MF_E2E_EXPECTED_SYNTAX_FAILURE|SyntaxError|Unexpected token/.test(
          output,
        );
      },
      60_000,
      'remote syntax-error report',
    );
    // The mounted revision B could still satisfy the previous Refresh flow
    // while a repaired update is never delivered. Require new visible code.
    const revisionC = originalCard.replace(
      'Remote revision A',
      'Remote revision C',
    );
    await writeFile(CARD, revisionC);
    await flow('syntax-recovery', target);
    if (expoGo) {
      await run('xcrun', ['simctl', 'terminate', device, EXPO_GO_APP_ID]);
      await openExpoGoProject({
        device,
        phase: 'restart',
        launchShell: () =>
          flow('expo-go-shell', target, 'expo-go-restart-shell'),
        run,
      });
    } else {
      await flow('restart-app', target);
    }
    await flow('restart', target);

    await writeResult({
      kind: expoGo ? 'native-expo-go' : 'native-development',
      platform: options.platform,
      runtime: expoGo ? 'expo-go' : 'development-build',
      build: expoGo
        ? `Expo Go ${expoGoInfo.version} (${expoGoInfo.build})`
        : 'Debug native application',
      mode,
      gates: [
        'cold-start',
        ...(expoGo ? ['fresh-acceptance-transport'] : []),
        'nested-import',
        'host-only-share',
        'host-split-after-remote',
        'shared-refresh-adapter',
        'state-preserving-edit',
        'remote-split-http-retry',
        'syntax-recovery',
        'native-restart',
      ],
      nativeRuntimeExecuted: true,
    });
    console.log(
      `[metro-expo-e2e] Native development gates passed. Artifacts: ${artifacts}`,
    );
  } catch (error) {
    if (fixtureServersStarted) {
      try {
        const diagnostics = await collectExpoRequestDiagnostics();
        await writeFile(
          join(artifacts, 'failure-requests.json'),
          JSON.stringify(diagnostics, null, 2) + '\n',
        );
      } catch (diagnosticError) {
        console.error(
          '[metro-expo-e2e] Could not capture request diagnostics:',
          diagnosticError,
        );
      }
    }
    if (expoGo && device) {
      try {
        const diagnostics = await collectExpoGoDiagnostics({
          device,
          executable: expoGoInfo?.executable,
          artifacts,
          run,
        });
        await writeFile(
          join(artifacts, 'expo-go-failure-diagnostics.json'),
          JSON.stringify(diagnostics, null, 2) + '\n',
        );
      } catch (diagnosticError) {
        console.error(
          '[metro-expo-e2e] Could not capture Expo Go diagnostics:',
          diagnosticError,
        );
      }
    }
    throw error;
  } finally {
    await Promise.allSettled(
      children.map(({ child, exited }) => shutdownServe(child, exited)),
    );
    if (originalCard !== undefined) await writeFile(CARD, originalCard);
    if (originalHostManifest !== undefined)
      await writeFile(join(HOST, 'package.json'), originalHostManifest);
  }
}

async function checkBundles(revisionB, platform) {
  const options = `platform=${platform}&dev=true&minify=false&lazy=true`;
  // Native development builds and Expo Go request this public Expo entry.
  // Request it before /index.bundle can warm a different Federation graph.
  await checkBundle(
    `http://127.0.0.1:8081/.expo/.virtual-metro-entry.bundle?${options}&app=${APP_ID}&modulesOnly=false&runModule=true&excludeSource=true&sourcePaths=url-server`,
    'host-native-entry',
    'globalThis.__FEDERATION__.__NATIVE__[name].init',
  );
  const response = await fetch('http://127.0.0.1:8082/mf-manifest.json', {
    signal: AbortSignal.any([abort.signal, AbortSignal.timeout(120_000)]),
  });
  if (!response.ok)
    throw new Error(`Remote manifest returned ${response.status}`);
  const manifest = await response.json();
  if (
    manifest.metaData?.globalName !== 'expo_e2e_remote' ||
    !['Card', 'Retry'].every((name) =>
      manifest.exposes?.some((expose) => expose.name === name),
    )
  ) {
    throw new Error(
      'Remote manifest did not describe the expected fixture exposes.',
    );
  }
  await writeFile(
    join(artifacts, 'mf-manifest.json'),
    JSON.stringify(manifest, null, 2) + '\n',
  );
  const componentUrl = `http://127.0.0.1:8082/src/Card.bundle?${options}&modulesOnly=true&runModule=false`;
  await checkBundle(`http://127.0.0.1:8081/index.bundle?${options}`, 'host');
  await checkBundle(
    `http://127.0.0.1:8082/${manifest.metaData.remoteEntry.name}?${options}`,
    'remote-entry',
  );
  await checkBundle(componentUrl, 'remote-card-A', 'Remote revision A');
  await checkBundle(
    `http://127.0.0.1:8081/src/HostChunk.bundle?${options}&modulesOnly=true&runModule=false`,
    'host-split',
    'Host split loaded',
  );
  await checkBundle(
    `http://127.0.0.1:8082/src/chunk.bundle?${options}&modulesOnly=true&runModule=false`,
    'remote-split',
    'Remote split loaded',
  );
  await writeFile(CARD, revisionB);
  // Reuse the identical URL: changing the query would conceal a stale watcher.
  await until(
    async () => {
      const code = await getBundle(componentUrl);
      if (!code.includes('Remote revision B')) return false;
      new Script(code, { filename: 'remote-card-B.bundle' });
      await writeFile(join(artifacts, 'remote-card-B.bundle'), code);
      return true;
    },
    60_000,
    'remote bundle update after a source edit',
  );
}

async function checkBundle(url, name, expectedText) {
  const code = await getBundle(url);
  new Script(code, { filename: `${name}.bundle` });
  if (expectedText && !code.includes(expectedText)) {
    throw new Error(`${name} bundle did not contain ${expectedText}`);
  }
  await writeFile(join(artifacts, `${name}.bundle`), code);
}

async function getBundle(url) {
  const response = await fetch(url, {
    signal: AbortSignal.any([abort.signal, AbortSignal.timeout(120_000)]),
  });
  const code = await response.text();
  if (!response.ok)
    throw new Error(
      `${url} returned ${response.status}: ${code.slice(0, 4000)}`,
    );
  if (!code.includes('__d(') && !code.includes('__d (')) {
    throw new Error(`${url} did not return a Metro JavaScript bundle.`);
  }
  return code;
}

async function writeResult(result) {
  await writeFile(
    join(artifacts, 'result.json'),
    JSON.stringify({ passed: true, ...result }, null, 2) + '\n',
  );
}

async function verifyFixture() {
  const patch = JSON.parse(
    await readFile(join(HOST, 'patches/metadata.json'), 'utf8'),
  );
  const results = {};
  for (const [name, cwd] of [
    ['host', HOST],
    ['remote', REMOTE],
  ]) {
    const require = createRequire(join(cwd, 'package.json'));
    const versions = {};
    for (const [dependency, expected] of Object.entries(EXPECTED)) {
      const manifest = JSON.parse(
        await readFile(require.resolve(`${dependency}/package.json`), 'utf8'),
      );
      if (manifest.version !== expected) {
        throw new Error(
          `${name}: expected ${dependency}@${expected}, got ${manifest.version}. Use the committed pnpm lockfile.`,
        );
      }
      versions[dependency] = manifest.version;
    }
    const expoRoot = dirname(require.resolve('expo/package.json'));
    for (const [file, expectedHash] of Object.entries(patch.sha256)) {
      if (hash(await readFile(join(expoRoot, file))) !== expectedHash) {
        throw new Error(
          `${name}: ${file} does not match the pinned Expo #54315 patch. Run pnpm install with the committed patch configuration.`,
        );
      }
    }

    const coreEntry = require.resolve('@module-federation/metro');
    const coreRoot = await findPackageRoot(
      coreEntry,
      '@module-federation/metro',
    );
    const coreRequire = createRequire(coreEntry);
    const metroFromCore = JSON.parse(
      await readFile(coreRequire.resolve('metro/package.json'), 'utf8'),
    );
    if (metroFromCore.version !== EXPECTED.metro) {
      throw new Error(
        `${name}: Core resolves Metro ${metroFromCore.version}, expected ${EXPECTED.metro}. Its workspace dependency must be injected into the app's peer context.`,
      );
    }
    for (const file of [
      'dist/index.js',
      'dist/plugin/index.js',
      'dist/plugin/babel-transformer.js',
      'dist/plugin/resolver.js',
      'dist/plugin/serializer.js',
      'dist/modules/asyncRequire.ts',
      'dist/modules/metroCorePlugin.ts',
      'dist/runtime/remote-entry.js',
      'dist/runtime/remote-hmr.js',
      'dist/runtime/remote-module-registry.js',
      'dist/modules/getDevServer.ts',
      'babel-plugin/patch-require.js',
      'babel-plugin/index.js',
    ]) {
      const installed = await readFile(join(coreRoot, file));
      const built = await readFile(join(ROOT, 'packages/metro-core', file));
      if (hash(installed) !== hash(built)) {
        throw new Error(
          `${name}: injected Core ${file} is stale. Build with pnpm 10.28.0 and syncInjectedDepsAfterScripts configured.`,
        );
      }
    }
    const fallback = JSON.parse(
      await readFile(
        coreRequire.resolve('@expo/metro-runtime/package.json'),
        'utf8',
      ),
    );
    results[name] = {
      ...versions,
      corePath: coreRoot,
      coreMetro: metroFromCore.version,
      fallbackRuntime: fallback.version,
      expoPatch: patch.upstreamCommit,
    };
  }
  return results;
}

async function findPackageRoot(entry, expectedName) {
  let directory = dirname(entry);
  while (dirname(directory) !== directory) {
    try {
      const manifest = JSON.parse(
        await readFile(join(directory, 'package.json'), 'utf8'),
      );
      if (manifest.name === expectedName) return directory;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    directory = dirname(directory);
  }
  throw new Error(`Cannot locate ${expectedName} from ${entry}`);
}

async function flow(name, { platform, device, appId }, label = name) {
  await run(
    'maestro',
    [
      `--platform=${platform}`,
      '--device',
      device,
      'test',
      '-e',
      `APP_ID=${appId}`,
      '--format',
      'junit',
      '--output',
      join(artifacts, `${label}.xml`),
      '--debug-output',
      join(artifacts, label),
      join(HOST, `e2e/${name}.yaml`),
    ],
    { log: `${label}.log` },
  );
}

async function requestControl(method) {
  const response = await fetch('http://127.0.0.1:8082/__mf_e2e__/retry', {
    method,
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok)
    throw new Error(`Retry control returned ${response.status}`);
  return response.json();
}

async function readRequestCounts() {
  const entries = await Promise.all(
    [
      ['host', 8081],
      ['remote', 8082],
    ].map(async ([name, port]) => {
      const response = await fetch(
        `http://127.0.0.1:${port}/__mf_e2e__/requests`,
        {
          signal: AbortSignal.any([abort.signal, AbortSignal.timeout(5000)]),
        },
      );
      if (!response.ok)
        throw new Error(
          `${name} request evidence returned ${response.status}.`,
        );
      return [name, await response.json()];
    }),
  );
  return Object.fromEntries(entries);
}

function start(command, args, options = {}) {
  const stream = options.log
    ? createWriteStream(join(artifacts, options.log))
    : null;
  const { child, promise } = spawnWithPromise(command, args, {
    cwd: options.cwd ?? ROOT,
    env: options.env ?? FIXTURE_ENV,
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  });
  let output = '';
  const append = (chunk) => {
    // Keep captures bounded; the complete stream goes to artifacts when needed.
    output = (output + chunk).slice(-1024 * 1024);
    stream?.write(chunk);
    if (!options.quiet) process.stdout.write(chunk);
  };
  child.stdout.on('data', append);
  child.stderr.on('data', append);
  const drained = new Promise((done) => {
    child.once('close', () => {
      if (stream) stream.end(done);
      else done();
    });
  });
  // Background servers can exit before the next phase starts. Observe failures
  // immediately while preserving the original rejecting promise for commands.
  const exited = promise.catch((error) => ({
    error,
    code: child.exitCode,
    signal: child.signalCode,
  }));
  const item = {
    child,
    promise,
    exited,
    drained,
    output: () => output,
    command,
  };
  children.push(item);
  return item;
}

async function run(command, args, options) {
  abort.signal.throwIfAborted();
  const item = start(command, args, options);
  // Native failure evidence must remain collectible if a Metro server has
  // already exited. The original failing operation still determines success.
  if (options?.guardServers === false) {
    await withAbort(item.promise);
    return item.output();
  }
  try {
    await withAbort(
      runGuardedCommand(
        command,
        Promise.race(servers.map(({ exited }) => exited)),
        () => item,
        () => abort.signal.aborted,
      ),
    );
  } catch (error) {
    if (options?.captureFailureOutput) {
      try {
        options.captureFailureOutput(await captureNativeFailureOutput(item));
      } catch (captureError) {
        console.warn(
          '[metro-expo-e2e] Native failure capture failed: ' + captureError,
        );
      }
    }
    throw error;
  }
  return item.output();
}

function pnpm(args, options) {
  return packageManager.run(args, options);
}

async function withAbort(promise) {
  abort.signal.throwIfAborted();
  let onAbort;
  const interrupted = new Promise((_, reject) => {
    onAbort = () => reject(abort.signal.reason);
    abort.signal.addEventListener('abort', onAbort, { once: true });
  });
  try {
    return await Promise.race([promise, interrupted]);
  } finally {
    abort.signal.removeEventListener('abort', onAbort);
  }
}

async function until(predicate, timeout, description) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    abort.signal.throwIfAborted();
    for (const { child, command } of servers) {
      if (child.exitCode !== null || child.signalCode !== null) {
        throw new Error(
          `${command} dev server exited while waiting for ${description}.`,
        );
      }
    }
    if (await withAbort(predicate())) return;
    await delay(500, undefined, { signal: abort.signal });
  }
  throw new Error(`Timed out waiting for ${description}. See ${artifacts}.`);
}

async function assertPortFree(port) {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  await new Promise((resolve) => server.close(resolve));
}

function hash(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function parseArgs(args) {
  const options = {};
  for (const arg of args) {
    if (arg === '--help') options.help = true;
    else if (arg === '--check') options.check = true;
    else if (arg === '--serve') options.serve = true;
    else if (arg === '--bundles') options.bundles = true;
    else if (arg.startsWith('--platform=')) options.platform = arg.slice(11);
    else if (arg.startsWith('--runtime=')) options.runtime = arg.slice(10);
    else if (arg.startsWith('--device=')) options.device = arg.slice(9);
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (
    [options.check, options.serve, options.bundles].filter(Boolean).length > 1
  ) {
    throw new Error('--check, --serve, and --bundles are mutually exclusive.');
  }
  return options;
}
