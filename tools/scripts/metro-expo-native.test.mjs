import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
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

async function diagnosticServer(t, handler) {
  const requests = [];
  const server = createServer((request, response) => {
    requests.push({ method: request.method, path: request.url });
    handler(request, response);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    requests,
  };
}

test('failure diagnostics read retry and transport counts without arming or requesting a bundle', async (t) => {
  const hostCounts = { '/index.bundle': 1, '/src/HostChunk.bundle': 1 };
  const remoteCounts = { '/src/Card.bundle': 1, '/src/Retry.bundle': 2 };
  const retry = { armed: false, rejected: 1, requests: 2 };
  const host = await diagnosticServer(t, (_request, response) => {
    response.end(JSON.stringify(hostCounts));
  });
  const remote = await diagnosticServer(t, (request, response) => {
    response.end(
      JSON.stringify(
        request.url === '/__mf_e2e__/retry' ? retry : remoteCounts,
      ),
    );
  });
  const result = await collectExpoRequestDiagnostics({
    hostOrigin: host.origin,
    remoteOrigin: remote.origin,
  });
  assert.ok(Number.isFinite(Date.parse(result.capturedAt)));
  for (const [name, expected] of Object.entries({
    retry,
    host: hostCounts,
    remote: remoteCounts,
  })) {
    assert.equal(result.endpoints[name].status, 'fulfilled');
    assert.deepEqual(result.endpoints[name].value, expected);
  }
  assert.deepEqual(host.requests, [
    { method: 'GET', path: '/__mf_e2e__/requests' },
  ]);
  // The reads are concurrent, so their arrival order is not a requirement.
  assert.deepEqual(
    remote.requests.sort((left, right) => left.path.localeCompare(right.path)),
    [
      { method: 'GET', path: '/__mf_e2e__/requests' },
      { method: 'GET', path: '/__mf_e2e__/retry' },
    ],
  );
});

test('HTTP and JSON failures are reported without discarding another request snapshot', async (t) => {
  const host = await diagnosticServer(t, (_request, response) => {
    response.writeHead(503);
    response.end('host unavailable');
  });
  const remote = await diagnosticServer(t, (request, response) => {
    response.end(
      request.url === '/__mf_e2e__/retry'
        ? 'not JSON'
        : JSON.stringify({ '/src/Retry.bundle': 1 }),
    );
  });
  const { endpoints } = await collectExpoRequestDiagnostics({
    hostOrigin: host.origin,
    remoteOrigin: remote.origin,
  });
  assert.equal(endpoints.host.status, 'rejected');
  assert.match(endpoints.host.error, /HTTP 503/);
  assert.equal(endpoints.retry.status, 'rejected');
  assert.match(endpoints.retry.error, /SyntaxError/);
  assert.equal(endpoints.remote.status, 'fulfilled');
  assert.deepEqual(endpoints.remote.value, { '/src/Retry.bundle': 1 });
});

test(
  'request diagnostics bound both stalled headers and stalled JSON bodies',
  { timeout: 7000 },
  async (t) => {
    const host = await diagnosticServer(t, () => {});
    const remote = await diagnosticServer(t, (request, response) => {
      if (request.url === '/__mf_e2e__/retry') {
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.flushHeaders();
        response.write('{"armed":');
        return;
      }
      response.end(JSON.stringify({ '/src/Retry.bundle': 1 }));
    });
    const started = Date.now();
    const { endpoints } = await collectExpoRequestDiagnostics({
      hostOrigin: host.origin,
      remoteOrigin: remote.origin,
      timeoutMs: 1000,
    });
    assert.ok(
      Date.now() - started < 5000,
      'stalled reads must have a deadline',
    );
    for (const name of ['host', 'retry']) {
      assert.equal(endpoints[name].status, 'rejected');
    }
    assert.equal(endpoints.remote.status, 'fulfilled');
    assert.deepEqual(endpoints.remote.value, { '/src/Retry.bundle': 1 });
  },
);

const execFileAsync = promisify(execFile);
async function packageManagerExecutables(
  t,
  {
    pathVersion = '10.28.0',
    corepackVersion = '10.28.0',
    corepackExit = 0,
  } = {},
) {
  const directory = await mkdtemp(join(tmpdir(), 'metro-expo-pnpm-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  for (const [command, version] of [
    ['pnpm', pathVersion],
    ['corepack', corepackVersion],
  ]) {
    if (version === null) continue;
    await writeFile(
      join(directory, command),
      `#!/usr/bin/env node
const args = process.argv.slice(2);
if (${JSON.stringify(command)} === 'corepack') {
  if (args.shift() !== 'pnpm@10.28.0') process.exit(77);
  if (${corepackExit}) process.exit(${corepackExit});
}
if (args[0] === '--version') console.log(${JSON.stringify(version)});
else if (args.includes('fixture-failure')) process.exit(23);
else console.log(JSON.stringify(args));
`,
      { mode: 0o755 },
    );
  }
  const calls = [];
  const run = async (command, args, options) => {
    calls.push({ command, args, options });
    return (await execFileAsync(join(directory, command), args)).stdout;
  };
  return {
    calls,
    run,
    start: (command, args, options) => ({
      promise: run(command, args, options),
    }),
  };
}

test('a matching installed pnpm runs foreground and server commands without Corepack bootstrap', async (t) => {
  const executables = await packageManagerExecutables(t, { corepackExit: 99 });
  const pnpm = await createPnpmCommands({
    packageManager: 'pnpm@10.28.0',
    ...executables,
  });
  assert.equal(pnpm.version, '10.28.0');
  const options = { cwd: '/fixture', env: { CI: 'true' } };
  assert.deepEqual(JSON.parse(await pnpm.run(['exec', 'turbo'], options)), [
    'exec',
    'turbo',
  ]);
  assert.deepEqual(
    JSON.parse(await pnpm.start(['exec', 'expo', 'start'], options).promise),
    ['exec', 'expo', 'start'],
  );
  assert.ok(executables.calls.every(({ command }) => command === 'pnpm'));
  assert.deepEqual(executables.calls[1].options, options);
  assert.deepEqual(executables.calls[2].options, options);
});

for (const pathVersion of ['11.25.0', null]) {
  test(`${pathVersion === null ? 'absent' : 'mismatched'} PATH pnpm falls back to the exact root pin for every command`, async (t) => {
    const executables = await packageManagerExecutables(t, { pathVersion });
    const pnpm = await createPnpmCommands({
      packageManager: 'pnpm@10.28.0',
      ...executables,
    });
    assert.equal(pnpm.command, 'corepack');
    assert.deepEqual(JSON.parse(await pnpm.run(['exec', 'turbo'])), [
      'exec',
      'turbo',
    ]);
    assert.deepEqual(
      JSON.parse(await pnpm.start(['exec', 'expo', 'start']).promise),
      ['exec', 'expo', 'start'],
    );
    assert.equal(
      executables.calls.filter(({ command }) => command === 'pnpm').length,
      1,
    );
    assert.ok(
      executables.calls
        .slice(1)
        .every(
          ({ command, args }) =>
            command === 'corepack' && args[0] === 'pnpm@10.28.0',
        ),
    );
  });
}

test('a failed pinned Corepack bootstrap reports both probe failures', async (t) => {
  const executables = await packageManagerExecutables(t, {
    pathVersion: null,
    corepackExit: 42,
  });
  await assert.rejects(
    createPnpmCommands({ packageManager: 'pnpm@10.28.0', ...executables }),
    (error) => {
      assert.ok(error instanceof AggregateError);
      assert.equal(error.errors[0].code, 'ENOENT');
      assert.equal(error.errors[1].code, 42);
      return true;
    },
  );
});

test('a Corepack binary that reports the wrong version is rejected before commands run', async (t) => {
  const executables = await packageManagerExecutables(t, {
    pathVersion: '11.25.0',
    corepackVersion: '10.29.0',
  });
  await assert.rejects(
    createPnpmCommands({ packageManager: 'pnpm@10.28.0', ...executables }),
    AggregateError,
  );
  // Only the two version probes ran.
  assert.deepEqual(
    executables.calls.map(({ command, args }) => [command, ...args]),
    [
      ['pnpm', '--version'],
      ['corepack', 'pnpm@10.28.0', '--version'],
    ],
  );
});

test('a failed command from the selected pnpm is not retried through Corepack', async (t) => {
  const executables = await packageManagerExecutables(t);
  const pnpm = await createPnpmCommands({
    packageManager: 'pnpm@10.28.0',
    ...executables,
  });
  await assert.rejects(pnpm.run(['exec', 'fixture-failure']), { code: 23 });
  assert.ok(executables.calls.every(({ command }) => command === 'pnpm'));
  assert.equal(executables.calls.length, 2);
});

test('invalid pins and cancellation cannot launch a fallback package manager', async () => {
  const forbidden = () => assert.fail('No package-manager command may run');
  for (const packageManager of [
    'pnpm@latest',
    'pnpm@^10.28.0',
    'npm@10.28.0',
  ]) {
    await assert.rejects(
      createPnpmCommands({ packageManager, run: forbidden, start: forbidden }),
      { name: 'Error' },
    );
  }
  const controller = new AbortController();
  const interrupted = new Error('Fixture interrupted');
  controller.abort(interrupted);
  await assert.rejects(
    createPnpmCommands({
      packageManager: 'pnpm@10.28.0',
      run: forbidden,
      start: forbidden,
      signal: controller.signal,
    }),
    (error) => error === interrupted,
  );
});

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
  const before = await readdir(home);
  await assert.rejects(
    prepareExpoHome({ env: { EXPO_STAGING: 'invalid' }, home }),
    { name: 'Error' },
  );
  assert.deepEqual(await readdir(home), before);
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
  assert.throws(() => selectIosSimulator(available), { name: 'Error' });
  assert.equal(selectIosSimulator(available, 'two').udid, 'two');
});

test('iOS never accepts unavailable, non-iOS, or non-iPhone devices by explicit ID', () => {
  const unusable = {
    [runtime('26-4')]: [
      phone('unavailable', { isAvailable: false }),
      phone('tablet', { name: 'iPad' }),
    ],
    'com.apple.CoreSimulator.SimRuntime.tvOS-26-4': [phone('tv')],
  };
  const available = devices(unusable);
  for (const udid of ['unavailable', 'tablet', 'tv', 'physical-device']) {
    assert.throws(() => selectIosSimulator(available, udid), {
      name: 'Error',
    });
  }
  assert.throws(() => selectIosSimulator(available), { name: 'Error' });
  // The same listing is usable as soon as it also offers an iPhone.
  const usable = devices({ ...unusable, [runtime('26-2')]: [phone('phone')] });
  assert.equal(selectIosSimulator(usable).udid, 'phone');
  assert.equal(selectIosSimulator(usable, 'phone').udid, 'phone');
});

test('iOS rejects malformed simctl output rather than treating it as an empty successful selection', () => {
  assert.throws(() => selectIosSimulator('not json'), SyntaxError);
  assert.throws(() => selectIosSimulator('{}'), { name: 'Error' });
  assert.throws(() => selectIosSimulator(devices({ [runtime('26-4')]: {} })), {
    name: 'Error',
  });
});

test('Android only accepts online emulators, including when an explicit device is requested', () => {
  const output =
    'List of devices attached\nphysical-device\tdevice\nemulator-5554\toffline\nemulator-5556\tdevice\n';
  assert.equal(selectAndroidEmulator(output), 'emulator-5556');
  assert.equal(selectAndroidEmulator(output, 'emulator-5556'), 'emulator-5556');
  for (const requested of ['physical-device', 'emulator-5554']) {
    assert.throws(() => selectAndroidEmulator(output, requested), {
      name: 'Error',
    });
  }
  // Two online emulators need an explicit choice; none at all is an error.
  const several = output + 'emulator-5558\tdevice\n';
  assert.throws(() => selectAndroidEmulator(several), { name: 'Error' });
  assert.equal(
    selectAndroidEmulator(several, 'emulator-5558'),
    'emulator-5558',
  );
  assert.throws(() => selectAndroidEmulator('List of devices attached\n'), {
    name: 'Error',
  });
});

for (const platform of ['android', 'ios']) {
  test(`${platform} build failure propagates before any native gate can run`, async () => {
    const failure = new Error(`${platform} toolchain failed`);
    const calls = [];
    await assert.rejects(
      buildNativeApp({
        platform,
        device: platform === 'ios' ? 'simulator-udid' : 'emulator-5554',
        appId: 'com.modulefederation.expoe2e',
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
      appId: 'com.modulefederation.expoe2e',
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

test('iOS uses the default Debug configuration so the pinned CLI honors --no-bundler', async () => {
  const failure = new Error('Xcode build failed');
  let output;
  await assert.rejects(
    buildNativeApp({
      platform: 'ios',
      device: 'simulator-udid',
      appId: 'com.modulefederation.expoe2e',
      cwd: '/fixture',
      run: async () => {},
      onAndroidBuildFailure: () => assert.fail('iOS must not run Gradle'),
      pnpm: async (args) => {
        if (args[2] === 'prebuild') return;
        output = args.at(-1);
        assert.deepEqual(args.slice(0, -1), [
          'exec',
          'expo',
          'run:ios',
          '--no-install',
          '--no-bundler',
          '--device',
          'generic',
          '--output',
        ]);
        throw failure;
      },
    }),
    (error) => error === failure,
  );
  await assert.rejects(readdir(output), { code: 'ENOENT' });
});

const iosAppId = 'com.modulefederation.expoe2e';
const simulatorAppMetadata = {
  CFBundleIdentifier: iosAppId,
  CFBundleSupportedPlatforms: ['iPhoneSimulator'],
  DTPlatformName: 'iphonesimulator',
};

function iosBuildFixture(
  t,
  {
    entries = ['Fixture.app'],
    metadata = simulatorAppMetadata,
    installFailure,
  } = {},
) {
  const calls = [];
  let output;
  t.after(async () => {
    if (output) await rm(output, { recursive: true, force: true });
  });
  return {
    calls,
    output: () => output,
    options: {
      platform: 'ios',
      device: 'selected-simulator',
      appId: iosAppId,
      cwd: '/fixture',
      pnpm: async (args, options) => {
        calls.push({ command: 'pnpm', args, options });
        if (args[2] === 'prebuild') return;
        assert.equal(args[2], 'run:ios');
        assert.equal(args.at(-2), '--output');
        output = args.at(-1);
        assert.deepEqual(
          await readdir(output),
          [],
          'Output must be fresh, not a cached app search.',
        );
        for (const name of entries) {
          if (!name.endsWith('.app')) {
            await writeFile(join(output, name), 'not an app');
            continue;
          }
          const binary = join(output, name);
          await mkdir(binary);
          await writeFile(
            join(binary, 'Info.plist'),
            typeof metadata === 'string' ? metadata : JSON.stringify(metadata),
          );
        }
      },
      run: async (command, args, options) => {
        calls.push({ command, args, options });
        if (command === 'pod') return;
        if (command === 'plutil') return readFile(args.at(-1), 'utf8');
        assert.equal(command, 'xcrun');
        assert.deepEqual(args.slice(0, 3), [
          'simctl',
          'install',
          'selected-simulator',
        ]);
        if (installFailure) throw installFailure;
      },
      onAndroidBuildFailure: () =>
        assert.fail('iOS must not invoke Gradle diagnostics'),
    },
  };
}

test('iOS builds one fresh Debug simulator app, validates it, and installs without launching', async (t) => {
  const fixture = iosBuildFixture(t);
  const result = await buildNativeApp(fixture.options);
  assert.deepEqual(
    fixture.calls.map(({ command, args }) => [command, args[0], args[1]]),
    [
      ['pnpm', 'exec', 'expo'],
      ['pod', 'install', undefined],
      ['pnpm', 'exec', 'expo'],
      ['plutil', '-convert', 'json'],
      ['xcrun', 'simctl', 'install'],
    ],
  );
  const build = fixture.calls[2];
  assert.equal(build.args[build.args.indexOf('--device') + 1], 'generic');
  assert.ok(build.args.includes('--no-install'));
  assert.ok(build.args.includes('--no-bundler'));
  assert.ok(!build.args.includes('--configuration'));
  assert.equal(fixture.calls[4].args[3], join(fixture.output(), 'Fixture.app'));
  assert.deepEqual(result, {
    configuration: 'Debug',
    buildDestination: 'generic/platform=iOS Simulator',
    appBundle: 'Fixture.app',
    bundleIdentifier: iosAppId,
    platform: 'iphonesimulator',
    device: 'selected-simulator',
    installed: true,
    launched: false,
  });
  await assert.rejects(readdir(fixture.output()), { code: 'ENOENT' });
});

for (const entries of [[], ['notes.txt'], ['First.app', 'Second.app']]) {
  test(`iOS refuses missing or ambiguous app output: ${entries.join(',') || 'empty'}`, async (t) => {
    const fixture = iosBuildFixture(t, { entries });
    await assert.rejects(buildNativeApp(fixture.options), { name: 'Error' });
    assert.ok(!fixture.calls.some(({ command }) => command === 'xcrun'));
    await assert.rejects(readdir(fixture.output()), { code: 'ENOENT' });
  });
}

// Each case differs from the accepted simulator metadata in one respect.
for (const [name, metadata, error] of [
  [
    'wrong bundle',
    { ...simulatorAppMetadata, CFBundleIdentifier: 'other.app' },
    { name: 'Error' },
  ],
  [
    'device platform name',
    { ...simulatorAppMetadata, DTPlatformName: 'iphoneos' },
    { name: 'Error' },
  ],
  [
    'device supported platform',
    { ...simulatorAppMetadata, CFBundleSupportedPlatforms: ['iPhoneOS'] },
    { name: 'Error' },
  ],
  [
    'mixed platforms',
    {
      ...simulatorAppMetadata,
      CFBundleSupportedPlatforms: ['iPhoneSimulator', 'iPhoneOS'],
    },
    { name: 'Error' },
  ],
  ['malformed metadata', 'not JSON', SyntaxError],
]) {
  test(`iOS refuses ${name} before installation`, async (t) => {
    const fixture = iosBuildFixture(t, { metadata });
    await assert.rejects(buildNativeApp(fixture.options), error);
    assert.ok(!fixture.calls.some(({ command }) => command === 'xcrun'));
    await assert.rejects(readdir(fixture.output()), { code: 'ENOENT' });
  });
}

test('iOS preserves an install failure and removes the temporary binary without launching', async (t) => {
  const failure = new Error('Simulator install failed');
  const fixture = iosBuildFixture(t, { installFailure: failure });
  await assert.rejects(
    buildNativeApp(fixture.options),
    (error) => error === failure,
  );
  assert.equal(
    fixture.calls.filter(({ command }) => command === 'xcrun').length,
    1,
  );
  await assert.rejects(readdir(fixture.output()), { code: 'ENOENT' });
});

const markerFailure =
  "Plugin [id: 'org.gradle.toolchains.foojay-resolver-convention', version: '1.0.0'] was not found";

async function gradleDiagnosticFixture(t, source) {
  const cwd = await mkdtemp(join(tmpdir(), 'metro-expo-gradle-test-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const artifacts = join(cwd, 'artifacts');
  const plugin = join(cwd, 'node_modules/@react-native/gradle-plugin');
  await Promise.all([
    mkdir(artifacts),
    mkdir(plugin, { recursive: true }),
    mkdir(join(cwd, 'node_modules/react-native'), { recursive: true }),
    mkdir(join(cwd, 'android/gradle/wrapper'), { recursive: true }),
  ]);
  await Promise.all([
    writeFile(join(cwd, 'package.json'), '{"private":true}'),
    writeFile(
      join(cwd, 'node_modules/react-native/package.json'),
      '{"name":"react-native","version":"0.88.1"}',
    ),
    writeFile(
      join(plugin, 'package.json'),
      '{"name":"@react-native/gradle-plugin","version":"0.88.1"}',
    ),
    writeFile(
      join(plugin, 'settings.gradle.kts'),
      'pluginManagement {\n  repositories {\n    mavenCentral()\n    google()\n    gradlePluginPortal()\n  }\n}\n',
    ),
    writeFile(
      join(cwd, 'android/gradle/wrapper/gradle-wrapper.properties'),
      'distributionUrl=https\\://services.gradle.org/distributions/gradle-9.4.1-bin.zip\n',
    ),
    writeFile(
      join(cwd, 'android/gradle.properties'),
      'org.gradle.jvmargs=-Xmx2g\nsystemProp.http.connectionTimeout=10000\n',
    ),
    writeFile(
      join(cwd, 'android/gradlew'),
      '#!' + process.execPath + '\n' + source + '\n',
    ),
  ]);
  await chmod(join(cwd, 'android/gradlew'), 0o755);
  return {
    cwd,
    artifacts,
    plugin,
    env: { ...process.env, GRADLE_USER_HOME: join(cwd, 'gradle-user-home') },
    buildOutput: { complete: true, text: markerFailure },
  };
}

test('unrelated or absent native build failures do not launch Gradle diagnostics', async (t) => {
  const fixture = await gradleDiagnosticFixture(
    t,
    "require('node:fs').writeFileSync('unexpected-diagnostic', 'started');",
  );
  for (const text of [
    'Java compilation failed',
    'Plugin another.plugin was not found',
    '',
  ]) {
    assert.equal(
      await collectAndroidGradleDiagnostics({
        ...fixture,
        buildOutput: { complete: true, text },
      }),
      null,
    );
  }
  assert.ok(!(await readdir(fixture.cwd)).includes('unexpected-diagnostic'));
  assert.deepEqual(await readdir(fixture.artifacts), []);
});

test('native failure capture waits for delayed output and log drainage', async () => {
  let text = '';
  const capture = await captureNativeFailureOutput({
    drained: new Promise((done) =>
      setTimeout(() => {
        text = markerFailure;
        done();
      }, 30),
    ),
    output: () => text,
  });
  assert.deepEqual(capture, { complete: true, text: markerFailure });
});

test('unsupported process registries record a skip before starting Gradle', async (t) => {
  const fixture = await gradleDiagnosticFixture(
    t,
    "require('node:fs').writeFileSync('unexpected-diagnostic', 'started');",
  );
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  try {
    Object.defineProperty(process, 'platform', { value: 'darwin' });
    const report = await collectAndroidGradleDiagnostics(fixture);
    assert.equal(report.status, 'unsupported_process_registry');
    assert.equal(report.platform, 'darwin');
    assert.equal(report.originalBuildRemainsFailed, true);
    assert.ok(!(await readdir(fixture.cwd)).includes('unexpected-diagnostic'));
    // The skip is uploaded with the other artifacts, not only returned.
    assert.deepEqual(await readdir(fixture.artifacts), [
      'gradle-marker-resolution.json',
    ]);
    assert.deepEqual(
      JSON.parse(
        await readFile(
          join(fixture.artifacts, 'gradle-marker-resolution.json'),
          'utf8',
        ),
      ),
      report,
    );
  } finally {
    Object.defineProperty(process, 'platform', platform);
  }
});

test('a native output drain timeout is explicit and cannot silently skip diagnostics', async (t) => {
  const fixture = await gradleDiagnosticFixture(
    t,
    "throw new Error('must not run')",
  );
  const capture = await captureNativeFailureOutput(
    {
      drained: new Promise(() => {}),
      output: () => '',
    },
    1000,
  );
  assert.equal(capture.complete, false);
  const report = await collectAndroidGradleDiagnostics({
    ...fixture,
    buildOutput: capture,
  });
  assert.equal(report.status, 'native_output_incomplete');
  assert.equal(report.originalBuildRemainsFailed, true);
  assert.deepEqual(await readdir(fixture.artifacts), [
    'gradle-marker-resolution.json',
  ]);
});

for (const [name, source, status] of [
  [
    'resolves',
    [
      "const fs = require('node:fs');",
      "const path = require('node:path');",
      "const assert = require('node:assert/strict');",
      'const args = process.argv.slice(2);',
      "assert.equal(args.at(-1), 'resolveFoojayMarker');",
      "assert.ok(!args.some(arg => arg.includes('assemble') || arg.includes('install')));",
      "const project = args[args.indexOf('--project-dir') + 1];",
      "const build = fs.readFileSync(path.join(project, 'build.gradle'), 'utf8');",
      "assert.ok(build.includes('marker.transitive = false'));",
      "assert.ok(build.includes('marker.resolve()'));",
      "assert.ok(build.includes('org.gradle.toolchains.foojay-resolver-convention:org.gradle.toolchains.foojay-resolver-convention.gradle.plugin:1.0.0'));",
      "for (const repository of ['mavenCentral()', 'google()', 'gradlePluginPortal()']) assert.ok(build.includes(repository));",
      "assert.equal(fs.readFileSync(path.join(project, 'gradle.properties'), 'utf8'), fs.readFileSync(path.join(process.cwd(), 'android/gradle.properties'), 'utf8'));",
      "console.log('marker is currently available');",
    ].join('\n'),
    'resolved',
  ],
  [
    'fails',
    "console.error('Could not GET marker: TLS handshake failed'); process.exitCode = 1;",
    'failed',
  ],
  [
    'times out',
    "require('node:fs').writeFileSync('diagnostic-pid', String(process.pid)); setInterval(() => {}, 1000);",
    'timed_out',
  ],
]) {
  test(
    'original native error survives when marker diagnostic ' + name,
    { timeout: 10_000, skip: process.platform !== 'linux' },
    async (t) => {
      const fixture = await gradleDiagnosticFixture(t, source);
      const failure = new Error('original native build failed');
      let builds = 0;
      await assert.rejects(
        buildNativeApp({
          platform: 'android',
          device: 'emulator-5554',
          cwd: fixture.cwd,
          run: () => assert.fail('No additional app build or install'),
          pnpm: async () => {
            builds++;
            throw failure;
          },
          onAndroidBuildFailure: () =>
            collectAndroidGradleDiagnostics({
              ...fixture,
              timeoutMs: 1000,
            }),
        }),
        (error) => error === failure,
      );
      assert.equal(builds, 1);
      const report = JSON.parse(
        await readFile(
          join(fixture.artifacts, 'gradle-marker-resolution.json'),
          'utf8',
        ),
      );
      assert.equal(report.status, status);
      assert.equal(report.originalBuildRemainsFailed, true);
      if (status === 'timed_out') {
        const pid = Number(
          await readFile(join(fixture.cwd, 'diagnostic-pid'), 'utf8'),
        );
        assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
      }
    },
  );
}

test('an Android build failure reaches diagnostics once with its captured output, and a diagnostic error cannot replace it', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const original = new Error('native failure');
  const captured = { complete: true, text: 'native build output' };
  const reports = [];
  await assert.rejects(
    buildNativeApp({
      platform: 'android',
      cwd: '/fixture',
      device: 'emulator-5554',
      pnpm: async (_args, options) => {
        options.captureFailureOutput(captured);
        throw original;
      },
      run: () => assert.fail('No additional app build or install'),
      onAndroidBuildFailure: async (report) => {
        reports.push(report);
        throw new Error('diagnostic failed');
      },
    }),
    (error) => error === original,
  );
  assert.equal(reports.length, 1);
  assert.equal(reports[0].error, original);
  assert.deepEqual(reports[0].output, captured);
});

test(
  'Gradle diagnostic output is bounded while retaining terminal HTTP details',
  { skip: process.platform !== 'linux' },
  async (t) => {
    const fixture = await gradleDiagnosticFixture(
      t,
      "process.stdout.write('x'.repeat(512 * 1024), () => { console.error('HTTP 503 from plugin portal'); process.exitCode = 1; });",
    );
    const report = await collectAndroidGradleDiagnostics(fixture);
    const output = await readFile(
      join(fixture.artifacts, 'gradle-marker-resolution.log'),
      'utf8',
    );
    assert.equal(report.status, 'failed');
    assert.equal(report.truncated, true);
    assert.ok(output.length <= 256 * 1024 + 100);
    assert.ok(output.endsWith('HTTP 503 from plugin portal\n'));
  },
);

test(
  'a completed diagnostic wrapper cannot leave a child daemon running',
  {
    skip: process.platform !== 'linux',
    timeout: 10_000,
  },
  async (t) => {
    const fixture = await gradleDiagnosticFixture(
      t,
      [
        "const child = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'inherit' });",
        "require('node:fs').writeFileSync('diagnostic-descendant-pid', String(child.pid));",
        'setTimeout(() => process.exit(0), 100);',
      ].join('\n'),
    );
    const report = await collectAndroidGradleDiagnostics({
      ...fixture,
      timeoutMs: 2000,
    });
    assert.equal(report.status, 'resolved');
    const pid = Number(
      await readFile(join(fixture.cwd, 'diagnostic-descendant-pid'), 'utf8'),
    );
    try {
      const status = await readFile('/proc/' + pid + '/stat', 'utf8');
      // Container init may defer reaping an exited orphan; it must not be running.
      assert.match(status, /\) Z /);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  },
);

test(
  'a detached Gradle daemon is stopped by verified ownership, leaving other daemons alone',
  {
    skip: process.platform !== 'linux',
    timeout: 10_000,
  },
  async (t) => {
    const daemonClass = 'org.gradle.launcher.daemon.bootstrap.GradleDaemon';
    const fixture = await gradleDiagnosticFixture(
      t,
      [
        "const fs = require('node:fs');",
        "const path = require('node:path');",
        "const child = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', 'org.gradle.launcher.daemon.bootstrap.GradleDaemon'], { detached: true, stdio: 'inherit' });",
        "const logs = path.join(process.env.GRADLE_USER_HOME, 'daemon/9.4.1');",
        'fs.mkdirSync(logs, { recursive: true });',
        "fs.writeFileSync(path.join(logs, 'daemon-' + child.pid + '.out.log'), 'owned single-use daemon');",
        "fs.writeFileSync('diagnostic-detached-pid', String(child.pid));",
        'setTimeout(() => process.exit(0), 100);',
      ].join('\n'),
    );
    const foreign = spawn(
      process.execPath,
      ['-e', 'setInterval(() => {}, 1000)', daemonClass],
      {
        stdio: 'ignore',
        detached: true,
        env: {
          ...process.env,
          MF_EXPO_GRADLE_DIAGNOSTIC_ID: 'different-owner',
        },
      },
    );
    const foreignClosed = new Promise((done) => foreign.once('close', done));
    t.after(async () => {
      foreign.kill('SIGKILL');
      await foreignClosed;
    });
    const logs = join(fixture.env.GRADLE_USER_HOME, 'daemon/9.4.1');
    await mkdir(logs, { recursive: true });
    await writeFile(
      join(logs, 'daemon-' + foreign.pid + '.out.log'),
      'another build',
    );
    const report = await collectAndroidGradleDiagnostics({
      ...fixture,
      timeoutMs: 1000,
    });
    const pid = Number(
      await readFile(join(fixture.cwd, 'diagnostic-detached-pid'), 'utf8'),
    );
    assert.deepEqual(report.daemonPids, [pid]);
    assert.equal(report.captureComplete, true);
    assert.equal(report.cleanupErrors, undefined);
    assert.doesNotThrow(() => process.kill(foreign.pid, 0));
    try {
      assert.match(await readFile('/proc/' + pid + '/stat', 'utf8'), /\) Z /);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  },
);

test(
  'an unidentifiable detached pipe holder cannot make diagnostic completion unbounded',
  { skip: process.platform !== 'linux', timeout: 10_000 },
  async (t) => {
    let fixture;
    t.after(async () => {
      if (!fixture) return;
      const pid = Number(
        await readFile(join(fixture.cwd, 'unidentified-pid'), 'utf8').catch(
          () => 0,
        ),
      );
      if (pid) process.kill(-pid, 'SIGKILL');
    });
    fixture = await gradleDiagnosticFixture(
      t,
      [
        "const child = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'inherit' });",
        "require('node:fs').writeFileSync('unidentified-pid', String(child.pid));",
        'setTimeout(() => process.exit(0), 100);',
      ].join('\n'),
    );
    const started = performance.now();
    const report = await collectAndroidGradleDiagnostics({
      ...fixture,
      timeoutMs: 1000,
    });
    assert.ok(performance.now() - started < 4000);
    assert.equal(report.captureComplete, false);
    assert.deepEqual(report.daemonPids, []);
    assert.equal(report.cleanupErrors.length, 1);
  },
);

test(
  'a changed Gradle wrapper cannot use an unverified daemon cleanup contract',
  { skip: process.platform !== 'linux' },
  async (t) => {
    const fixture = await gradleDiagnosticFixture(
      t,
      "require('node:fs').writeFileSync('unexpected-diagnostic', 'started');",
    );
    await writeFile(
      join(fixture.cwd, 'android/gradle/wrapper/gradle-wrapper.properties'),
      'distributionUrl=https\\://services.gradle.org/distributions/gradle-9.5.0-bin.zip\n',
    );
    await assert.rejects(collectAndroidGradleDiagnostics(fixture), {
      name: 'Error',
    });
    assert.ok(!(await readdir(fixture.cwd)).includes('unexpected-diagnostic'));
    assert.deepEqual(await readdir(fixture.artifacts), []);
  },
);

test(
  'a changed native repository configuration is not silently substituted',
  { skip: process.platform !== 'linux' },
  async (t) => {
    const fixture = await gradleDiagnosticFixture(
      t,
      "require('node:fs').writeFileSync('unexpected-diagnostic', 'started');",
    );
    await writeFile(
      join(fixture.plugin, 'settings.gradle.kts'),
      'pluginManagement { repositories { mavenLocal() } }',
    );
    await assert.rejects(collectAndroidGradleDiagnostics(fixture), {
      name: 'Error',
    });
    assert.ok(!(await readdir(fixture.cwd)).includes('unexpected-diagnostic'));
    assert.deepEqual(await readdir(fixture.artifacts), []);
  },
);

test('a successful Android build runs one Debug build on the selected device and no diagnostics', async () => {
  const builds = [];
  await buildNativeApp({
    platform: 'android',
    cwd: '/fixture',
    device: 'selected-device',
    pnpm: async (args, options) => builds.push({ args, cwd: options.cwd }),
    run: () => assert.fail('No additional native command'),
    onAndroidBuildFailure: () =>
      assert.fail('Successful builds need no diagnostic'),
  });
  assert.deepEqual(builds, [
    {
      args: [
        'exec',
        'expo',
        'run:android',
        '--no-install',
        '--no-bundler',
        '--variant',
        'debug',
        '--device',
        'selected-device',
      ],
      cwd: '/fixture',
    },
  ]);
});
