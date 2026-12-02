import { mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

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

export function selectIosSimulator(output, requested) {
  const { devices } = JSON.parse(output);
  if (!devices || typeof devices !== 'object' || Array.isArray(devices)) {
    throw new Error('simctl did not return a devices map.');
  }
  const candidates = Object.entries(devices).flatMap(([runtime, values]) => {
    if (
      !/^com\.apple\.CoreSimulator\.SimRuntime\.iOS-\d+(?:-\d+)*$/.test(runtime)
    )
      return [];
    if (!Array.isArray(values))
      throw new Error(`simctl returned invalid devices for ${runtime}.`);
    return values
      .filter(
        (device) =>
          device.isAvailable === true &&
          typeof device.udid === 'string' &&
          /^iPhone(?: |$)/.test(device.name) &&
          ['Booted', 'Shutdown'].includes(device.state),
      )
      .map(({ name, udid, state }) => ({ name, udid, state, runtime }));
  });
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

export async function buildNativeApp({ platform, device, cwd, run, pnpm }) {
  if (!['android', 'ios'].includes(platform))
    throw new Error(`Unsupported native platform: ${platform}`);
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
  }
  await pnpm(
    [
      'exec',
      'expo',
      `run:${platform}`,
      '--no-install',
      '--no-bundler',
      // CLI 58.1.22 defaults iOS to Debug. Supplying it explicitly overrides
      // --no-bundler and keeps run:ios in an unintended Metro/log session.
      ...(platform === 'android' ? ['--variant', 'debug'] : []),
      '--device',
      device,
    ],
    { cwd, log: 'native-build.log' },
  );
}
