import { lstat, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { HOST_ENTRY_PATHS } from '../../apps/metro-expo-host/test-server.js';
import { listIosSimulators } from './metro-expo-native.mjs';

export const EXPO_GO_APP_ID = 'host.exp.Exponent';
export const EXPO_GO_PROVISION_PORT = 8083;
const EXPO_GO_DOWNLOADER = 'expo-go@0.2.0';
const EXPO_GO_SDK = '58';
const EXPO_GO_VERSION = '58.0.9';

export function expoGoLaunchUrl() {
  const url = new URL('exp://127.0.0.1:8081');
  // Public SDK 58 launch options, also added by Expo CLI in noninteractive runs.
  // https://docs.expo.dev/develop/development-builds/development-workflows/
  url.searchParams.set('__expo_disable_fab', '1');
  url.searchParams.set('__expo_disable_auto_launch', '1');
  url.searchParams.set('__expo_disable_onboarding', '1');
  return url.href;
}

export function assertSoleBootedIosSimulator(output, selectedUdid) {
  const booted = listIosSimulators(output).filter(
    ({ state }) => state === 'Booted',
  );
  // `expo start --ios` has no public UDID argument. A sole booted iOS device
  // makes its documented simulator selection deterministic without private APIs.
  if (booted.length !== 1 || booted[0].udid !== selectedUdid) {
    throw new Error(
      'Expo Go provisioning requires the selected simulator to be the only booted iOS device. Shut down other iPhone/iPad simulators before running this lane.',
    );
  }
}

export function expoGoProvisioningCompleted(output) {
  const plain = stripVTControlCharacters(output);
  // In pinned @expo/cli 58.1.22, both lines are emitted after openPlatformsAsync
  // awaits ensureExpoGoAsync and openUrlAsync. "Opening" and an existing app
  // container are earlier events and do not establish a completed upgrade.
  return (
    /^Waiting on https?:\/\/(?:127\.0\.0\.1|localhost):8083\/?\s*$/m.test(
      plain,
    ) && /^Logs for your project will appear below\./m.test(plain)
  );
}

// A slow simulator can time out the CLI's `simctl openurl`, and the CLI then
// exits. It only retries this itself when the simulator is shut down.
function expoGoProvisioningOpenTimedOut(output) {
  return /\(domain=NSPOSIXErrorDomain, code=60\):\s+Simulator device failed to open exp:\/\/127\.0\.0\.1:8083\b/.test(
    stripVTControlCharacters(output),
  );
}

async function readExpoGoMetadata(container, run) {
  if (!isAbsolute(container) || container.includes('\n')) {
    throw new Error(`Unexpected Expo Go app container: ${container}`);
  }
  const plist = join(container, 'Info.plist');
  const readPlist = async (key) =>
    (await run('plutil', ['-extract', key, 'raw', '-o', '-', plist])).trim();
  const metadata = {
    appId: await readPlist('CFBundleIdentifier'),
    executable: await readPlist('CFBundleExecutable'),
    version: await readPlist('CFBundleShortVersionString'),
    build: await readPlist('CFBundleVersion'),
    container,
  };
  if (
    metadata.appId !== EXPO_GO_APP_ID ||
    metadata.version !== EXPO_GO_VERSION ||
    metadata.build !== EXPO_GO_VERSION
  ) {
    throw new Error(
      `Expected Expo Go ${EXPO_GO_APP_ID} ${EXPO_GO_VERSION} for SDK ${EXPO_GO_SDK}, got ${JSON.stringify(metadata)}.`,
    );
  }
  return metadata;
}

export async function provisionExpoGo({
  device,
  cwd,
  env,
  runPnpm,
  startPnpm,
  launchShell,
  stop,
  until,
  run,
}) {
  const validateDevice = async () =>
    assertSoleBootedIosSimulator(
      await run('xcrun', ['simctl', 'list', 'devices', 'available', '--json']),
      device,
    );
  await validateDevice();
  let directory;
  let process;
  let metadata;
  let opened = false;
  let openAttempts = 0;
  const failures = [];
  const openProject = async () => {
    openAttempts++;
    const suffix = openAttempts > 1 ? '-retry' : '';
    // Expo Go can have a process ID before its home screen can receive a URL.
    // Wait for the screen before the CLI opens the project.
    opened = true;
    await launchShell(suffix);
    // Downloads and foreground readiness can take minutes. Check selection
    // immediately before the CLI chooses its sole booted simulator.
    await validateDevice();
    process = startPnpm(
      [
        'exec',
        'expo',
        'start',
        '--ios',
        '--go',
        '--localhost',
        '--port',
        String(EXPO_GO_PROVISION_PORT),
        '--clear',
      ],
      {
        cwd,
        env: { ...env, EXPO_NO_DEV_MENU: '1' },
        log: `expo-go-provision${suffix}.log`,
      },
    );
    // Retain the public CLI open operation, including its first-open scheme
    // approval. Do not reproduce its private simulator preference handling.
    await until(
      () => expoGoProvisioningCompleted(process.output()),
      300_000,
      'Expo Go installation and project launch on the selected simulator',
    );
  };
  try {
    // The documented standalone downloader separates installation from URL
    // delivery. Keep its copied binary outside the uploaded artifact tree.
    // https://docs.expo.dev/workflow/ios-simulator/#install-a-specific-version-of-expo-go
    directory = await mkdtemp(join(tmpdir(), 'mf-expo-go-'));
    // macOS may expose its temporary directory through /var -> /private/var.
    // Compare the downloader's process.cwd() output with the canonical path.
    directory = await realpath(directory);
    const output = await runPnpm(
      [
        '--reporter=silent',
        'dlx',
        EXPO_GO_DOWNLOADER,
        'download',
        'ios',
        EXPO_GO_SDK,
        '--json',
      ],
      { cwd: directory, env, log: 'expo-go-download.log' },
    );
    // Both the pinned downloader's JSON mode and pnpm's silent reporter are
    // needed because the command runner captures stdout and stderr together.
    const { path: app } = JSON.parse(output);
    if (
      typeof app !== 'string' ||
      !isAbsolute(app) ||
      dirname(app) !== directory ||
      !app.endsWith('.app') ||
      !(await lstat(app)).isDirectory()
    ) {
      throw new Error(`Unexpected Expo Go download path: ${app}`);
    }
    await readExpoGoMetadata(app, run);
    await run('xcrun', ['simctl', 'install', device, app], {
      log: 'expo-go-install.log',
    });
    const installedMetadata = async () => {
      const container = (
        await run('xcrun', [
          'simctl',
          'get_app_container',
          device,
          EXPO_GO_APP_ID,
          'app',
        ])
      ).trim();
      return readExpoGoMetadata(container, run);
    };
    await installedMetadata();
    try {
      await openProject();
    } catch (error) {
      if (!process || !expoGoProvisioningOpenTimedOut(process.output())) {
        throw error;
      }
      console.warn(
        `[metro-expo-e2e] The simulator timed out opening the setup URL. Retrying once. ${error}`,
      );
      const timedOut = process;
      process = undefined;
      await stop(timedOut);
      await openProject();
    }
    await validateDevice();
    metadata = {
      ...(await installedMetadata()),
      downloader: EXPO_GO_DOWNLOADER,
      sdk: EXPO_GO_SDK,
      provisioningPort: EXPO_GO_PROVISION_PORT,
      openAttempts,
      acceptancePort: 8081,
      acceptanceExecuted: false,
    };
  } catch (error) {
    failures.push(error);
  } finally {
    // Stop CLI first so an in-flight CLI launch cannot reopen Go after teardown.
    if (process) {
      try {
        await stop(process);
      } catch (error) {
        failures.push(error);
      }
    }
    if (opened) {
      try {
        // An interrupt rejects every command that uses the run's own signal.
        await run('xcrun', ['simctl', 'terminate', device, EXPO_GO_APP_ID], {
          signal: AbortSignal.timeout(30_000),
        });
      } catch (error) {
        failures.push(error);
      }
    }
    if (directory) {
      try {
        await rm(directory, { recursive: true, force: true });
      } catch (error) {
        failures.push(error);
      }
    }
  }
  if (failures.length === 1) throw failures[0];
  if (failures.length > 1) {
    throw new AggregateError(
      failures,
      'Expo Go provisioning and cleanup failed.',
    );
  }
  return metadata;
}

export function expoGoLogPredicate(executable = 'Expo Go') {
  // Expo Go's native PRODUCT_NAME is "Expo Go"; its bundle identifier is
  // host.exp.Exponent. Matching only "Exponent" misses the actual process.
  return [
    `process == ${JSON.stringify(executable)}`,
    'process == "Exponent"',
    'process == "SpringBoard"',
    'process == "runningboardd"',
    // Synthetic-touch registration failures can omit the app's bundle ID.
    'process == "backboardd"',
    'process == "testmanagerd"',
    'process == "ReportCrash"',
    'eventMessage CONTAINS "host.exp.Exponent"',
    'subsystem CONTAINS "react"',
  ].join(' OR ');
}

export async function openExpoGoProject({
  device,
  phase,
  launchShell,
  run,
  beforeOpen,
}) {
  // A process ID can precede the active UIKit scene: real CI delivered openurl
  // before Go finished launching and hit NSPOSIXErrorDomain 60. The public
  // Maestro flow must see Go's native home UI before the one URL delivery.
  await launchShell();
  // Without --terminate-running-process, launch returns the already foreground
  // process. Capture its PID after the Maestro flow, which can restart Go.
  const output = await run(
    'xcrun',
    ['simctl', 'launch', device, EXPO_GO_APP_ID],
    {
      log: `expo-go-${phase}-launch.log`,
    },
  );
  const match = output.match(/(?:^|\n)host\.exp\.Exponent:\s*(\d+)\s*(?:\n|$)/);
  if (!match || Number(match[1]) <= 0) {
    throw new Error(`simctl did not report an Expo Go process ID: ${output}`);
  }
  // On first acceptance, the shell must not have opened the tested 8081/8082
  // graphs itself. Provisioning only opened the separate project URL on 8083.
  await beforeOpen?.();
  const url = expoGoLaunchUrl();
  await run('xcrun', ['simctl', 'openurl', device, url], {
    log: `expo-go-${phase}-openurl.log`,
  });
  return { appId: EXPO_GO_APP_ID, pid: Number(match[1]), url };
}

export async function collectExpoGoDiagnostics({
  device,
  executable,
  artifacts,
  run,
}) {
  const commands = [
    [
      'system',
      [
        'simctl',
        'spawn',
        device,
        'log',
        'show',
        '--last',
        '10m',
        '--style',
        'compact',
        '--predicate',
        expoGoLogPredicate(executable),
      ],
    ],
    ['processes', ['simctl', 'spawn', device, 'launchctl', 'list']],
    [
      'screenshot',
      [
        'simctl',
        'io',
        device,
        'screenshot',
        join(artifacts, 'expo-go-failure.png'),
      ],
    ],
  ];
  const results = await Promise.allSettled(
    commands.map(([name, args]) =>
      run('xcrun', args, {
        log: `expo-go-failure-${name}.log`,
        quiet: true,
        guardServers: false,
      }),
    ),
  );
  return results.map((result, index) => ({
    name: commands[index][0],
    status: result.status,
    ...(result.status === 'rejected' ? { error: String(result.reason) } : {}),
  }));
}

export function assertUnwarmedExpoGoServers({ host, remote }) {
  for (const [name, counts] of Object.entries({ host, remote })) {
    if (!counts || typeof counts !== 'object' || Array.isArray(counts)) {
      throw new Error(`${name} did not return a request-count map.`);
    }
    if (Object.keys(counts).length !== 0) {
      throw new Error(
        `${name} acceptance server was already warmed: ${JSON.stringify(counts)}`,
      );
    }
  }
}

export function assertExpoGoColdRequests({ host, remote }) {
  const requested = (counts, path) =>
    Number.isInteger(counts[path]) && counts[path] > 0;
  const hostEntry = HOST_ENTRY_PATHS.some((path) => requested(host, path));
  const required = [
    [hostEntry, 'host entry'],
    [requested(host, '/src/HostChunk.bundle'), 'host split after remote'],
    [requested(remote, '/mf-manifest.json'), 'remote manifest'],
    [requested(remote, '/expo_e2e_remote.bundle'), 'remote entry'],
    [requested(remote, '/src/Card.bundle'), 'remote component'],
    [requested(remote, '/src/chunk.bundle'), 'nested remote split'],
  ];
  const missing = required
    .filter(([present]) => !present)
    .map(([, name]) => name);
  if (missing.length) {
    throw new Error(
      `Expo Go cold acceptance did not request: ${missing.join(', ')}. ${JSON.stringify({ host, remote })}`,
    );
  }
}
