import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  buildNativeApp,
  prepareExpoHome,
  selectAndroidEmulator,
  selectIosSimulator,
} from './metro-expo-native.mjs';

const runtime = (version) =>
  `com.apple.CoreSimulator.SimRuntime.iOS-${version}`;
const phone = (udid, overrides = {}) => ({
  name: 'iPhone 17',
  udid,
  state: 'Shutdown',
  isAvailable: true,
  ...overrides,
});
const devices = (values) => JSON.stringify({ devices: values });

test('Expo home setup creates only the real parent directory and preserves existing files', async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'metro-expo-home-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const directory = await prepareExpoHome({ env: {}, home });
  assert.equal(directory, join(home, '.expo'));
  assert.deepEqual(await readdir(directory), []);
  const existing = join(directory, 'existing-file');
  await writeFile(existing, 'preserve existing contents');
  await prepareExpoHome({ env: {}, home });
  assert.equal(await readFile(existing, 'utf8'), 'preserve existing contents');
  assert.deepEqual(await readdir(directory), ['existing-file']);
});

test('Expo home setup honors the pinned CLI shell-directory precedence and rejects invalid flags', async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'metro-expo-home-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  for (const [env, expected] of [
    [{ EXPO_STAGING: 'TRUE', EXPO_LOCAL: '1' }, '.expo-staging'],
    [{ EXPO_STAGING: '0', EXPO_LOCAL: 'true' }, '.expo-local'],
    [{ EXPO_STAGING: 'false', EXPO_LOCAL: '0' }, '.expo'],
    [
      {
        __UNSAFE_EXPO_HOME_DIRECTORY: join(home, 'existing-shell-override'),
        EXPO_STAGING: 'true',
      },
      'existing-shell-override',
    ],
    [
      { __UNSAFE_EXPO_HOME_DIRECTORY: 'relative-shell-override' },
      'relative-shell-override',
    ],
  ]) {
    const directory = await prepareExpoHome({ env, home, cwd: home });
    assert.equal(directory, join(home, expected));
    assert.deepEqual(await readdir(directory), []);
  }
  await assert.rejects(
    prepareExpoHome({ env: { EXPO_STAGING: 'invalid' }, home }),
    /Invalid boolean environment variable EXPO_STAGING/,
  );
});

test('iOS chooses the newest available iPhone runtime numerically, regardless of JSON order', () => {
  const candidates = {
    [runtime('26-9')]: [phone('older')],
    [runtime('27-0')]: [phone('unavailable', { isAvailable: false })],
    [runtime('26-10')]: [
      phone('phone-z', { name: 'iPhone 17 Pro' }),
      phone('phone-a'),
    ],
    'com.apple.CoreSimulator.SimRuntime.tvOS-27-0': [phone('tv')],
    [runtime('26-11')]: [phone('tablet', { name: 'iPad Pro' })],
  };
  assert.equal(selectIosSimulator(devices(candidates)).udid, 'phone-a');
  assert.equal(
    selectIosSimulator(
      devices(Object.fromEntries(Object.entries(candidates).reverse())),
    ).udid,
    'phone-a',
  );
});

test('iOS preserves a single booted iPhone and honors an explicit simulator UDID', () => {
  const available = devices({
    [runtime('26-2')]: [phone('booted', { state: 'Booted' })],
    [runtime('26-4')]: [phone('requested')],
  });
  assert.equal(selectIosSimulator(available).udid, 'booted');
  assert.equal(selectIosSimulator(available, 'requested').udid, 'requested');
});

test('iOS refuses ambiguous booted devices instead of driving an arbitrary simulator', () => {
  const available = devices({
    [runtime('26-4')]: [
      phone('one', { state: 'Booted' }),
      phone('two', { state: 'Booted' }),
    ],
  });
  assert.throws(
    () => selectIosSimulator(available),
    /Several iPhone simulators/,
  );
  assert.equal(selectIosSimulator(available, 'two').udid, 'two');
});

test('iOS never accepts unavailable, non-iOS, or non-iPhone devices by explicit ID', () => {
  const available = devices({
    [runtime('26-4')]: [
      phone('unavailable', { isAvailable: false }),
      phone('tablet', { name: 'iPad' }),
    ],
    'com.apple.CoreSimulator.SimRuntime.tvOS-26-4': [phone('tv')],
  });
  for (const udid of ['unavailable', 'tablet', 'tv', 'physical-device']) {
    assert.throws(
      () => selectIosSimulator(available, udid),
      /No available iPhone simulator/,
    );
  }
  assert.throws(
    () => selectIosSimulator(available),
    /Install an iOS simulator runtime/,
  );
});

test('iOS rejects malformed simctl output rather than treating it as an empty successful selection', () => {
  assert.throws(() => selectIosSimulator('not json'), SyntaxError);
  assert.throws(() => selectIosSimulator('{}'), /devices map/);
  assert.throws(
    () => selectIosSimulator(devices({ [runtime('26-4')]: {} })),
    /invalid devices/,
  );
});

test('Android only accepts online emulators, including when an explicit device is requested', () => {
  const output =
    'List of devices attached\nphysical-device\tdevice\nemulator-5554\toffline\nemulator-5556\tdevice\n';
  assert.equal(selectAndroidEmulator(output), 'emulator-5556');
  assert.throws(
    () => selectAndroidEmulator(output, 'physical-device'),
    /Physical devices/,
  );
  assert.throws(
    () => selectAndroidEmulator(output, 'emulator-5554'),
    /online emulator/,
  );
});

for (const platform of ['android', 'ios']) {
  test(`${platform} build failure propagates before any native gate can run`, async () => {
    const failure = new Error(`${platform} toolchain failed`);
    const calls = [];
    await assert.rejects(
      buildNativeApp({
        platform,
        device: platform === 'ios' ? 'simulator-udid' : 'emulator-5554',
        cwd: '/fixture',
        pnpm: async (args) => {
          calls.push(args);
          throw failure;
        },
        run: async () =>
          assert.fail('No subsequent native command should run.'),
      }),
      (error) => error === failure,
    );
    assert.equal(calls.length, 1);
    assert.ok(calls[0].includes('--no-install'));
    assert.equal(calls[0][2], platform === 'ios' ? 'prebuild' : 'run:android');
  });
}

test('iOS installs CocoaPods after prebuild and never attempts a build when pods fail', async () => {
  const calls = [];
  const failure = new Error('Pod resolution failed');
  await assert.rejects(
    buildNativeApp({
      platform: 'ios',
      device: 'simulator-udid',
      cwd: '/fixture',
      pnpm: async (args) => calls.push(args),
      run: async (command, args, options) => {
        calls.push([command, ...args]);
        assert.equal(options.cwd, '/fixture/ios');
        throw failure;
      },
    }),
    (error) => error === failure,
  );
  assert.deepEqual(calls, [
    ['exec', 'expo', 'prebuild', '--platform', 'ios', '--no-install'],
    ['pod', 'install'],
  ]);
});

test('iOS invokes the selected simulator Debug build without starting another bundler or JS install', async () => {
  const failure = new Error('Xcode build failed');
  await assert.rejects(
    buildNativeApp({
      platform: 'ios',
      device: 'simulator-udid',
      cwd: '/fixture',
      run: async () => {},
      pnpm: async (args) => {
        if (args[2] === 'prebuild') return;
        assert.deepEqual(args, [
          'exec',
          'expo',
          'run:ios',
          '--no-install',
          '--no-bundler',
          '--configuration',
          'Debug',
          '--device',
          'simulator-udid',
        ]);
        throw failure;
      },
    }),
    (error) => error === failure,
  );
});
