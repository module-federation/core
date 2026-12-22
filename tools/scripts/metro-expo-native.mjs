import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { shutdownServe } from './e2e-process-utils.mjs';

export async function collectExpoRequestDiagnostics({
  hostOrigin = 'http://127.0.0.1:8081',
  remoteOrigin = 'http://127.0.0.1:8082',
  timeoutMs = 5000,
} = {}) {
  const capturedAt = new Date().toISOString();
  const endpoints = {
    retry: `${remoteOrigin}/__mf_e2e__/retry`,
    host: `${hostOrigin}/__mf_e2e__/requests`,
    remote: `${remoteOrigin}/__mf_e2e__/requests`,
  };
  const entries = await Promise.all(
    Object.entries(endpoints).map(async ([name, url]) => {
      try {
        // Each read has a deadline covering both headers and its JSON body.
        // Never arm/reset a counter or request an application bundle here.
        const response = await fetch(url, {
          method: 'GET',
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!response.ok)
          throw new Error(`HTTP ${response.status} from ${url}`);
        return [
          name,
          { url, status: 'fulfilled', value: await response.json() },
        ];
      } catch (error) {
        // A dead server must not discard evidence from the other endpoints.
        return [name, { url, status: 'rejected', error: String(error) }];
      }
    }),
  );
  return { capturedAt, endpoints: Object.fromEntries(entries) };
}

// pnpm exits on SIGINT without waiting for the server it started, so wait for
// the whole detached process group before reusing its port or source files.
export async function stopProcessGroup(
  { child, exited },
  { graceMs = 5_000 } = {},
) {
  // The group ID can belong to another process once the group is gone, so
  // only signal the group of a child that was still running here.
  if (!child.pid || child.exitCode !== null || child.signalCode !== null)
    return;
  await shutdownServe(child, exited);
  const signalGroup = (signal) => {
    try {
      process.kill(-child.pid, signal);
    } catch (error) {
      if (error.code === 'ESRCH') return false;
      // macOS reports EPERM while the last members exit. They can hold their
      // ports for a few more seconds, so the group is not gone yet.
      if (error.code !== 'EPERM') throw error;
    }
    return true;
  };
  const groupEnds = async () => {
    const deadline = Date.now() + graceMs;
    while (signalGroup(0)) {
      if (Date.now() >= deadline) return false;
      await delay(50);
    }
    return true;
  };
  if (await groupEnds()) return;
  signalGroup('SIGKILL');
  await groupEnds();
}

export async function createPnpmCommands({
  packageManager,
  run,
  start,
  signal,
}) {
  const match =
    /^pnpm@(\d+\.\d+\.\d+(?:-[\w.-]+)?)(?:\+sha(?:224|256|384|512)\.[a-f0-9]+)?$/i.exec(
      packageManager ?? '',
    );
  if (!match) {
    throw new Error('The fixture requires an exact pnpm packageManager pin.');
  }
  const version = match[1];
  const verify = async (command, prefix) => {
    signal?.throwIfAborted();
    const actual = (await run(command, [...prefix, '--version'])).trim();
    signal?.throwIfAborted();
    if (actual !== version) {
      throw new Error(
        `Expected ${packageManager}, but ${command} reports ${actual || 'no version'}.`,
      );
    }
  };

  let command = 'pnpm';
  let prefix = [];
  try {
    // CI already installs the pinned binary with pnpm/action-setup. Reuse it
    // instead of asking Corepack to bootstrap the same version a second time.
    await verify(command, prefix);
  } catch (pathError) {
    signal?.throwIfAborted();
    command = 'corepack';
    prefix = [packageManager];
    try {
      await verify(command, prefix);
    } catch (fallbackError) {
      signal?.throwIfAborted();
      throw new AggregateError(
        [pathError, fallbackError],
        `Neither PATH pnpm nor the pinned Corepack fallback can run ${packageManager}.`,
      );
    }
  }
  // Selection happens once. Never retry a failed build or server command with
  // another package manager: its original failure must determine the result.
  return {
    command,
    version,
    run: (args, options) => run(command, [...prefix, ...args], options),
    start: (args, options) => start(command, [...prefix, ...args], options),
  };
}

export async function prepareExpoHome({
  env = process.env,
  home = homedir(),
  cwd = process.cwd(),
} = {}) {
  const enabled = (name) => {
    const value = (env[name] ?? 'false').toLowerCase();
    if (['true', '1'].includes(value)) return true;
    if (['false', '0'].includes(value)) return false;
    throw new Error(`Invalid boolean environment variable ${name}.`);
  };
  // Match the pinned CLI's shell settings without importing its private API.
  // Its first devicectl probe writes a cache marker before ensuring this parent
  // exists on fresh machines. Leave the probe and all cache files to Expo.
  const directory = env.__UNSAFE_EXPO_HOME_DIRECTORY
    ? resolve(cwd, env.__UNSAFE_EXPO_HOME_DIRECTORY)
    : join(
        home,
        enabled('EXPO_STAGING')
          ? '.expo-staging'
          : enabled('EXPO_LOCAL')
            ? '.expo-local'
            : '.expo',
      );
  await mkdir(directory, { recursive: true });
  return directory;
}

export function selectAndroidEmulator(output, requested) {
  const emulators = output
    .split('\n')
    .map((line) => line.trim().split(/\s+/))
    .filter(
      ([serial, state]) => serial.startsWith('emulator-') && state === 'device',
    )
    .map(([serial]) => serial);
  if (requested && emulators.includes(requested)) return requested;
  if (!requested && emulators.length === 1) return emulators[0];
  throw new Error(
    'Start one Android emulator, or select an online emulator with --device=<serial>. Physical devices are not selected automatically.',
  );
}

export function listIosSimulators(output) {
  const { devices } = JSON.parse(output);
  if (!devices || typeof devices !== 'object' || Array.isArray(devices)) {
    throw new Error('simctl did not return a devices map.');
  }
  return Object.entries(devices).flatMap(([runtime, values]) => {
    if (
      !/^com\.apple\.CoreSimulator\.SimRuntime\.iOS-\d+(?:-\d+)*$/.test(runtime)
    )
      return [];
    if (!Array.isArray(values))
      throw new Error(`simctl returned invalid devices for ${runtime}.`);
    return values.map((device) => ({ ...device, runtime }));
  });
}

export function selectIosSimulator(output, requested) {
  const candidates = listIosSimulators(output)
    .filter(
      (device) =>
        device.isAvailable === true &&
        typeof device.udid === 'string' &&
        /^iPhone(?: |$)/.test(device.name) &&
        ['Booted', 'Shutdown'].includes(device.state),
    )
    .map(({ name, udid, state, runtime }) => ({ name, udid, state, runtime }));
  if (requested) {
    const match = candidates.find(({ udid }) => udid === requested);
    if (match) return match;
    throw new Error(
      `No available iPhone simulator matches --device=${requested}.`,
    );
  }
  const booted = candidates.filter(({ state }) => state === 'Booted');
  if (booted.length === 1) return booted[0];
  if (booted.length > 1)
    throw new Error(
      'Several iPhone simulators are booted; select one with --device=<UDID>.',
    );
  candidates.sort((left, right) => {
    const leftVersion = left.runtime.split('.iOS-')[1].split('-').map(Number);
    const rightVersion = right.runtime.split('.iOS-')[1].split('-').map(Number);
    for (
      let index = 0;
      index < Math.max(leftVersion.length, rightVersion.length);
      index++
    ) {
      const difference = (rightVersion[index] ?? 0) - (leftVersion[index] ?? 0);
      if (difference) return difference;
    }
    return (
      left.name.localeCompare(right.name, 'en') ||
      left.udid.localeCompare(right.udid, 'en')
    );
  });
  if (candidates[0]) return candidates[0];
  throw new Error(
    'Install an iOS simulator runtime and create an iPhone simulator in Xcode.',
  );
}

export async function buildNativeApp({
  platform,
  device,
  appId,
  cwd,
  run,
  pnpm,
}) {
  if (platform === 'ios') {
    // --no-install skips both JS dependencies and CocoaPods in Expo CLI.
    // Generate the project without resolving another JS dependency graph,
    // then explicitly install its native dependencies before the Debug build.
    await pnpm(
      ['exec', 'expo', 'prebuild', '--platform', 'ios', '--no-install'],
      {
        cwd,
        log: 'native-prebuild.log',
      },
    );
    await run('pod', ['install'], {
      cwd: join(cwd, 'ios'),
      log: 'native-pods.log',
    });
    return buildIosSimulatorApp({ appId, device, cwd, run, pnpm });
  }
  await pnpm(
    [
      'exec',
      'expo',
      'run:android',
      '--no-install',
      '--no-bundler',
      '--variant',
      'debug',
      '--device',
      device,
    ],
    { cwd, log: 'native-build.log' },
  );
}

async function buildIosSimulatorApp({ appId, device, cwd, run, pnpm }) {
  const output = await mkdtemp(join(tmpdir(), 'metro-expo-ios-build-'));
  let failed = false;
  try {
    // CLI 58.1.22 documents generic simulator builds and returns before any
    // install, Metro startup, or launch. Default Debug honors --no-bundler.
    await pnpm(
      [
        'exec',
        'expo',
        'run:ios',
        '--no-install',
        '--no-bundler',
        '--device',
        'generic',
        '--output',
        output,
      ],
      { cwd, log: 'native-build.log' },
    );
    const apps = (await readdir(output, { withFileTypes: true })).filter(
      (entry) => entry.isDirectory() && entry.name.endsWith('.app'),
    );
    if (apps.length !== 1)
      throw new Error(
        'Expected exactly one .app in the fresh iOS build output.',
      );
    const binary = join(output, apps[0].name);
    const metadata = JSON.parse(
      await run(
        'plutil',
        ['-convert', 'json', '-o', '-', join(binary, 'Info.plist')],
        {
          cwd,
          quiet: true,
        },
      ),
    );
    if (metadata.CFBundleIdentifier !== appId)
      throw new Error(
        'The built iOS app bundle ID does not match the fixture.',
      );
    if (
      metadata.DTPlatformName !== 'iphonesimulator' ||
      !Array.isArray(metadata.CFBundleSupportedPlatforms) ||
      metadata.CFBundleSupportedPlatforms.length !== 1 ||
      metadata.CFBundleSupportedPlatforms[0] !== 'iPhoneSimulator'
    )
      throw new Error('The built iOS app is not an iOS Simulator binary.');
    await run('xcrun', ['simctl', 'install', device, binary], {
      cwd,
      log: 'native-install.log',
    });
    return {
      configuration: 'Debug',
      buildDestination: 'generic/platform=iOS Simulator',
      appBundle: apps[0].name,
      bundleIdentifier: metadata.CFBundleIdentifier,
      platform: metadata.DTPlatformName,
      device,
      installed: true,
      launched: false,
    };
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    try {
      await rm(output, { recursive: true, force: true });
    } catch (error) {
      if (!failed) throw error;
      console.warn('[metro-expo-e2e] iOS build output cleanup failed:', error);
    }
  }
}
