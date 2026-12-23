import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  assertExpoGoColdRequests,
  assertSoleBootedIosSimulator,
  assertUnwarmedExpoGoServers,
  collectExpoGoDiagnostics,
  expoGoLaunchUrl,
  expoGoLogPredicate,
  expoGoProvisioningCompleted,
  openExpoGoProject,
  provisionExpoGo,
} from './metro-expo-go.mjs';

const require = createRequire(import.meta.url);
const { withRequestCounts } = require('../../apps/metro-expo-host/test-server');
const {
  withFailureControl,
} = require('../../apps/metro-expo-remote/test-server');
// Expo Go's published bundle identifier, not the value the scripts export.
const EXPO_GO_APP_ID = 'host.exp.Exponent';
const ready =
  'Waiting on http://127.0.0.1:8083\n\nLogs for your project will appear below.\n';

// Every expected event appears in this order; other events may interleave.
function assertInOrder(actual, expected) {
  let matched = 0;
  for (const event of actual) if (event === expected[matched]) matched++;
  assert.equal(
    matched,
    expected.length,
    `Expected ${JSON.stringify(expected)} in order within ${JSON.stringify(actual)}`,
  );
}

const count = (events, name) => events.filter((event) => event === name).length;

// The tested host server on 8081, with the public SDK 58 launch options.
function assertAcceptanceUrl(value) {
  const url = new URL(value);
  assert.equal(url.protocol, 'exp:');
  assert.equal(url.hostname, '127.0.0.1');
  assert.equal(url.port, '8081');
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    __expo_disable_fab: '1',
    __expo_disable_auto_launch: '1',
    __expo_disable_onboarding: '1',
  });
}
const devices = (ios, other = []) =>
  JSON.stringify({
    devices: {
      'com.apple.CoreSimulator.SimRuntime.iOS-26-4': ios,
      'com.apple.CoreSimulator.SimRuntime.tvOS-26-4': other,
    },
  });

function provisioningFixture() {
  const events = [];
  const state = {};
  let output = '› Opening exp://127.0.0.1:8083 on iPhone\n';
  const process = { output: () => output };
  const options = {
    device: 'selected',
    cwd: '/fixture',
    env: { TEST_ENV: 'preserved' },
    async runPnpm(args, options) {
      events.push('download');
      assert.deepEqual(args, [
        '--reporter=silent',
        'dlx',
        'expo-go@0.2.0',
        'download',
        'ios',
        '58',
        '--json',
      ]);
      assert.equal(options.env.TEST_ENV, 'preserved');
      assert.equal(options.log, 'expo-go-download.log');
      state.directory = options.cwd;
      state.app = join(options.cwd, 'Expo-Go-58.0.9.tar.app');
      await mkdir(state.app);
      return JSON.stringify({ path: state.app }) + '\n';
    },
    async launchShell() {
      events.push('home-visible');
    },
    startPnpm(args, options) {
      events.push('cli-start');
      assert.deepEqual(args.slice(0, 3), ['exec', 'expo', 'start']);
      assert.ok(args.includes('--ios') && args.includes('--go'));
      assert.equal(args[args.indexOf('--port') + 1], '8083');
      assert.equal(options.cwd, '/fixture');
      assert.equal(options.env.EXPO_NO_DEV_MENU, '1');
      assert.equal(options.env.TEST_ENV, 'preserved');
      return process;
    },
    async until(predicate) {
      assert.equal(predicate(), false);
      output = ready;
      assert.equal(predicate(), true);
      events.push('cli-ready');
    },
    async run(command, args, options) {
      if (command === 'plutil') {
        if (args[1] === 'CFBundleIdentifier') {
          events.push(
            args.at(-1) === join(state.app, 'Info.plist')
              ? 'metadata-download'
              : 'metadata-installed',
          );
        }
        return (
          {
            CFBundleIdentifier: EXPO_GO_APP_ID,
            CFBundleExecutable: 'Expo Go',
            CFBundleShortVersionString: '58.0.9',
            CFBundleVersion: '58.0.9',
          }[args[1]] + '\n'
        );
      }
      assert.equal(command, 'xcrun');
      if (args[1] === 'list') {
        events.push('device-check');
        return devices([{ udid: 'selected', state: 'Booted' }]);
      }
      assert.equal(args[2], 'selected');
      if (args[1] === 'install') {
        assert.equal(args[3], state.app);
        assert.equal(options.log, 'expo-go-install.log');
        events.push('install');
        return '';
      }
      assert.equal(args[3], EXPO_GO_APP_ID);
      if (args[1] === 'get_app_container') {
        events.push('read-container');
        return '/simulator/Expo Go.app\n';
      }
      assert.equal(args[1], 'terminate');
      events.push('go-stop');
      return '';
    },
    async stop(item) {
      assert.equal(item, process);
      events.push('cli-stop');
    },
  };
  return { options, events, state };
}

test('Expo Go provisioning refuses a second booted iOS device, including an iPad', () => {
  const selected = { udid: 'selected', state: 'Booted', name: 'iPhone 17' };
  assert.doesNotThrow(() =>
    assertSoleBootedIosSimulator(
      devices([selected], [{ udid: 'tv', state: 'Booted' }]),
      'selected',
    ),
  );
  assert.throws(
    () =>
      assertSoleBootedIosSimulator(
        devices([selected, { udid: 'ipad', state: 'Booted', name: 'iPad' }]),
        'selected',
      ),
    { name: 'Error' },
  );
  assert.throws(
    () => assertSoleBootedIosSimulator(devices([selected]), 'another'),
    { name: 'Error' },
  );
  assert.throws(
    () =>
      assertSoleBootedIosSimulator(
        devices([{ ...selected, state: 'Shutdown' }]),
        'selected',
      ),
    { name: 'Error' },
  );
  assert.throws(() => assertSoleBootedIosSimulator('{}', 'selected'), {
    name: 'Error',
  });
});

test('an Opening log or existing Expo Go container cannot finish provisioning', () => {
  assert.equal(
    expoGoProvisioningCompleted('› Opening exp://127.0.0.1:8083 on iPhone\n'),
    false,
  );
  assert.equal(
    expoGoProvisioningCompleted('Waiting on http://127.0.0.1:8083\n'),
    false,
  );
  assert.equal(
    expoGoProvisioningCompleted(ready.replace(':8083', ':8081')),
    false,
  );
  assert.equal(
    expoGoProvisioningCompleted('\u001b[4m' + ready + '\u001b[0m'),
    true,
  );
});

test('the acceptance deep link targets localhost with SDK 58 onboarding suppression', () => {
  assertAcceptanceUrl(expoGoLaunchUrl());
});

test('provisioning installs pinned Go and sees Home before the CLI URL, then stops CLI before Go', async () => {
  const { options, events, state } = provisioningFixture();
  const info = await provisionExpoGo(options);
  // Each step below has to precede the next: the selection is checked before
  // any work and again right before the CLI picks a simulator, the binary is
  // verified before and after installation, Home is visible before the CLI
  // delivers its URL, the upgraded app is verified once the CLI is ready, and
  // the CLI stops before Go so it cannot reopen Go.
  assertInOrder(events, [
    'device-check',
    'download',
    'metadata-download',
    'install',
    'metadata-installed',
    'home-visible',
    'device-check',
    'cli-start',
    'cli-ready',
    'metadata-installed',
    'cli-stop',
    'go-stop',
  ]);
  for (const once of [
    'download',
    'install',
    'home-visible',
    'cli-start',
    'cli-stop',
    'go-stop',
  ]) {
    assert.equal(count(events, once), 1, once);
  }
  assert.equal(info.appId, EXPO_GO_APP_ID);
  assert.equal(info.executable, 'Expo Go');
  assert.equal(info.version, '58.0.9');
  assert.equal(info.build, '58.0.9');
  assert.equal(info.downloader, 'expo-go@0.2.0');
  assert.equal(info.sdk, '58');
  assert.equal(info.acceptanceExecuted, false);
  await assert.rejects(stat(state.directory), { code: 'ENOENT' });
});

test('an interrupted provisioning run still stops the CLI and Go', async () => {
  const { options, events } = provisioningFixture();
  const abort = new AbortController();
  const reason = new Error('interrupted');
  const run = options.run;
  // The harness rejects every command after an interrupt, unless the command
  // brings its own signal.
  options.run = async (command, args, commandOptions) => {
    (commandOptions?.signal ?? abort.signal).throwIfAborted();
    return run(command, args, commandOptions);
  };
  options.until = async () => {
    abort.abort(reason);
    abort.signal.throwIfAborted();
  };
  await assert.rejects(provisionExpoGo(options), (error) => error === reason);
  assert.deepEqual(
    events.filter((event) => event.endsWith('-stop')),
    ['cli-stop', 'go-stop'],
  );
});

// Copied from the CI failure this retry exists for: simctl gave up on the URL,
// then the CLI exited.
const openTimeout = (port) =>
  `An error was encountered processing the command (domain=NSPOSIXErrorDomain, code=60):
Simulator device failed to open exp://127.0.0.1:${port}?__expo_disable_fab=1.
Operation timed out
`;

// Each CLI start takes the next output; one that never gets ready has exited.
function provisioningWithCliOutputs(outputs) {
  const fixture = provisioningFixture();
  const { options, events } = fixture;
  const failures = [];
  const logs = [];
  const shells = [];
  const stopped = [];
  let output;
  options.launchShell = async (suffix) => {
    events.push('home-visible');
    shells.push(suffix);
  };
  options.startPnpm = (_args, { log }) => {
    events.push('cli-start');
    logs.push(log);
    const own = outputs[logs.length - 1];
    output = own;
    return { output: () => own };
  };
  options.until = async (predicate) => {
    if (predicate()) return events.push('cli-ready');
    const failure = new Error(`CLI exited: ${output}`);
    failures.push(failure);
    throw failure;
  };
  options.stop = async (cli) => {
    assert.ok(!stopped.includes(cli), 'a CLI is stopped only once');
    stopped.push(cli);
    events.push('cli-stop');
  };
  return { ...fixture, failures, logs, shells };
}

test('a simulator URL timeout during provisioning restarts the CLI once from Home', async () => {
  const { options, events, logs, shells } = provisioningWithCliOutputs([
    openTimeout(8083),
    ready,
  ]);
  const info = await provisionExpoGo(options);
  assert.equal(info.openAttempts, 2);
  // The first CLI releases port 8083 before the second one starts.
  assertInOrder(events, [
    'home-visible',
    'cli-start',
    'cli-stop',
    'home-visible',
    'device-check',
    'cli-start',
    'cli-ready',
    'metadata-installed',
    'cli-stop',
    'go-stop',
  ]);
  assert.equal(count(events, 'download'), 1);
  assert.equal(count(events, 'install'), 1);
  assert.equal(count(events, 'cli-start'), 2);
  assert.equal(count(events, 'cli-stop'), 2);
  // The first attempt's evidence is not overwritten.
  assert.equal(new Set(logs).size, 2);
  assert.equal(new Set(shells).size, 2);
});

test('a second simulator URL timeout fails provisioning with its own error', async () => {
  const { options, events, failures } = provisioningWithCliOutputs([
    openTimeout(8083),
    openTimeout(8083),
    ready,
  ]);
  await assert.rejects(
    provisionExpoGo(options),
    (error) => error === failures[1],
  );
  assert.equal(count(events, 'cli-start'), 2);
  assert.deepEqual(events.slice(-2), ['cli-stop', 'go-stop']);
});

for (const [name, output] of [
  ['another port', openTimeout(8081)],
  ['another simctl error', openTimeout(8083).replace('code=60', 'code=61')],
  ['a Metro failure', 'Error: Unable to resolve module ./missing\n'],
]) {
  test(`${name} during provisioning is not retried`, async () => {
    const { options, events, failures } = provisioningWithCliOutputs([
      output,
      ready,
    ]);
    await assert.rejects(
      provisionExpoGo(options),
      (error) => error === failures[0],
    );
    assert.equal(count(events, 'cli-start'), 1);
    assert.equal(count(events, 'cli-stop'), 1);
  });
}

for (const phase of ['startup', 'restart']) {
  test(`Go ${phase} waits for the visible shell before recording its PID and opening the project once`, async () => {
    const order = [];
    const opened = [];
    let shellReady = false;
    const launched = await openExpoGoProject({
      device: 'selected',
      phase,
      launchShell: async () => {
        await Promise.resolve();
        shellReady = true;
        order.push('shell-ready');
      },
      run: async (command, args, options) => {
        assert.equal(shellReady, true);
        assert.equal(command, 'xcrun');
        assert.equal(args[2], 'selected');
        order.push(args[1]);
        if (args[1] === 'launch') {
          assert.deepEqual(args, [
            'simctl',
            'launch',
            'selected',
            EXPO_GO_APP_ID,
          ]);
          assert.equal(options.log, `expo-go-${phase}-launch.log`);
          return 'host.exp.Exponent: 12345\n';
        }
        assert.equal(args[1], 'openurl');
        opened.push(args[3]);
        assert.equal(options.log, `expo-go-${phase}-openurl.log`);
        return '';
      },
      beforeOpen: async () => order.push('empty-transports'),
    });
    // The shell precedes everything, and the URL is delivered last and once.
    assert.deepEqual([...order].sort(), [
      'empty-transports',
      'launch',
      'openurl',
      'shell-ready',
    ]);
    assert.equal(order[0], 'shell-ready');
    assert.equal(order.at(-1), 'openurl');
    assert.equal(opened.length, 1);
    assertAcceptanceUrl(opened[0]);
    assert.deepEqual(launched, {
      appId: EXPO_GO_APP_ID,
      pid: 12345,
      url: opened[0],
    });
  });
}

test('a Go shell that already warms acceptance cannot be hidden by reopening the project', async () => {
  const failure = new Error('Host acceptance server was already warmed');
  const calls = [];
  await assert.rejects(
    openExpoGoProject({
      device: 'selected',
      phase: 'startup',
      launchShell: async () => {},
      run: async (_command, args) => {
        calls.push(args[1]);
        return 'host.exp.Exponent: 12345\n';
      },
      beforeOpen: async () => {
        throw failure;
      },
    }),
    (error) => error === failure,
  );
  assert.deepEqual(calls, ['launch']);
});

for (const failedCommand of ['shell', 'launch', 'openurl']) {
  test(`a Go ${failedCommand} timeout is preserved without an automatic retry`, async () => {
    const failure = new Error(`${failedCommand} exited with code 60`);
    const calls = [];
    await assert.rejects(
      openExpoGoProject({
        device: 'selected',
        phase: 'startup',
        launchShell: async () => {
          if (failedCommand === 'shell') throw failure;
        },
        run: async (_command, args) => {
          calls.push(args[1]);
          if (args[1] === failedCommand) throw failure;
          return 'host.exp.Exponent: 12345\n';
        },
      }),
      (error) => error === failure,
    );
    assert.deepEqual(
      calls,
      failedCommand === 'shell'
        ? []
        : failedCommand === 'launch'
          ? ['launch']
          : ['launch', 'openurl'],
    );
  });
}

test('failed native diagnostics are reported separately and still collect the other evidence', async () => {
  const commands = [];
  const failure = new Error('Simulator log service unavailable');
  const results = await collectExpoGoDiagnostics({
    device: 'selected',
    executable: 'Verified Go Executable',
    artifacts: '/artifacts',
    run: async (command, args, options) => {
      assert.equal(command, 'xcrun');
      assert.equal(args[0], 'simctl');
      assert.equal(args[2], 'selected');
      // Evidence stays collectible after a Metro server has already exited.
      assert.equal(options.guardServers, false);
      commands.push(args);
      if (args.includes('log')) throw failure;
      return '';
    },
  });
  assert.equal(commands.length, 3);
  const log = commands.find((args) => args.includes('log'));
  assert.equal(log[log.indexOf('--last') + 1], '10m');
  // The verified Go executable, the system processes that launch, foreground,
  // touch and crash-report it, and messages naming its bundle identifier.
  const predicate = log[log.indexOf('--predicate') + 1];
  for (const term of [
    'process == "Verified Go Executable"',
    'process == "SpringBoard"',
    'process == "runningboardd"',
    'process == "backboardd"',
    'process == "testmanagerd"',
    'process == "ReportCrash"',
    'eventMessage CONTAINS "host.exp.Exponent"',
  ]) {
    assert.ok(predicate.split(' OR ').includes(term), term);
  }
  assert.ok(
    commands.some(
      (args) =>
        args[1] === 'io' &&
        args.includes('screenshot') &&
        args.at(-1) === join('/artifacts', 'expo-go-failure.png'),
    ),
  );
  assert.deepEqual(results.map(({ status }) => status).sort(), [
    'fulfilled',
    'fulfilled',
    'rejected',
  ]);
  assert.equal(
    results.find(({ status }) => status === 'rejected').error,
    String(failure),
  );
  // Without a verified executable the stream still follows the Expo Go process.
  assert.ok(
    expoGoLogPredicate().split(' OR ').includes('process == "Expo Go"'),
  );
});

for (const failurePhase of ['download', 'install', 'home', 'cli']) {
  test(`a Go ${failurePhase} failure preserves its error, cleans up, and never retries`, async () => {
    const { options, events, state } = provisioningFixture();
    const failure = new Error(`${failurePhase} failed`);
    const download = options.runPnpm;
    options.runPnpm = async (...args) => {
      const result = await download(...args);
      if (failurePhase === 'download') throw failure;
      return result;
    };
    const run = options.run;
    options.run = async (command, args, options) => {
      const result = await run(command, args, options);
      if (failurePhase === 'install' && args[1] === 'install') throw failure;
      return result;
    };
    if (failurePhase === 'home')
      options.launchShell = async () => {
        events.push('home-failed');
        throw failure;
      };
    if (failurePhase === 'cli')
      options.until = async () => {
        throw failure;
      };
    await assert.rejects(
      provisionExpoGo(options),
      (error) => error === failure,
    );
    assert.equal(events.filter((event) => event === 'download').length, 1);
    assert.equal(events.includes('cli-start'), failurePhase === 'cli');
    assert.deepEqual(
      events.filter((event) => event.endsWith('-stop')),
      failurePhase === 'cli'
        ? ['cli-stop', 'go-stop']
        : failurePhase === 'home'
          ? ['go-stop']
          : [],
    );
    await assert.rejects(stat(state.directory), { code: 'ENOENT' });
  });
}

for (const invalid of ['chatter', 'relative', 'outside', 'not-app', 'file']) {
  test(`a ${invalid} downloader result cannot install or launch Go`, async (t) => {
    const { options, events, state } = provisioningFixture();
    const download = options.runPnpm;
    options.runPnpm = async (...args) => {
      const output = await download(...args);
      if (invalid === 'chatter') return `Downloading...\n${output}`;
      if (invalid === 'relative') return JSON.stringify({ path: 'Expo.app' });
      // The rejected paths exist, so only the named defect can refuse them.
      if (invalid === 'outside') {
        const elsewhere = await mkdtemp(join(tmpdir(), 'mf-expo-go-other-'));
        t.after(() => rm(elsewhere, { recursive: true, force: true }));
        await mkdir(join(elsewhere, 'Expo.app'));
        return JSON.stringify({ path: join(elsewhere, 'Expo.app') });
      }
      if (invalid === 'not-app') {
        await mkdir(join(state.directory, 'Expo'));
        return JSON.stringify({ path: join(state.directory, 'Expo') });
      }
      const file = join(state.directory, 'file.app');
      await writeFile(file, 'not a directory');
      return JSON.stringify({ path: file });
    };
    await assert.rejects(provisionExpoGo(options));
    assert.deepEqual(events, ['device-check', 'download']);
    await assert.rejects(stat(state.directory), { code: 'ENOENT' });
  });
}

for (const phase of ['download', 'installed', 'cli']) {
  test(`unexpected Go identity/version at ${phase} cannot satisfy provisioning`, async () => {
    const { options, events, state } = provisioningFixture();
    const [key, wrongValue] = {
      download: ['CFBundleIdentifier', 'com.example.another-app'],
      installed: ['CFBundleShortVersionString', '59.0.0'],
      cli: ['CFBundleVersion', '58.0.8'],
    }[phase];
    const run = options.run;
    options.run = async (command, args, options) => {
      const output = await run(command, args, options);
      if (command === 'plutil' && args[1] === key) {
        const isDownload = args.at(-1) === join(state.app, 'Info.plist');
        if (
          (phase === 'download' && isDownload) ||
          (phase === 'installed' && !isDownload) ||
          (phase === 'cli' && events.includes('cli-ready'))
        )
          return wrongValue;
      }
      return output;
    };
    await assert.rejects(provisionExpoGo(options), { name: 'Error' });
    assert.equal(events.includes('install'), phase !== 'download');
    assert.equal(events.includes('home-visible'), phase === 'cli');
    assert.equal(events.includes('cli-start'), phase === 'cli');
    await assert.rejects(stat(state.directory), { code: 'ENOENT' });
  });
}

for (const check of [1, 2, 3]) {
  test(`a second simulator at device check ${check} is rejected and cleans up started processes`, async () => {
    const { options, events, state } = provisioningFixture();
    let deviceChecks = 0;
    const run = options.run;
    options.run = async (command, args, options) => {
      const output = await run(command, args, options);
      if (args[1] === 'list' && ++deviceChecks === check) {
        return devices([
          { udid: 'selected', state: 'Booted' },
          { udid: 'new-ipad', state: 'Booted' },
        ]);
      }
      return output;
    };
    await assert.rejects(provisionExpoGo(options), { name: 'Error' });
    assert.equal(count(events, 'download'), check === 1 ? 0 : 1);
    assert.equal(count(events, 'cli-start'), check === 3 ? 1 : 0);
    assert.deepEqual(
      events.filter((event) => event.endsWith('-stop')),
      check === 1 ? [] : check === 2 ? ['go-stop'] : ['cli-stop', 'go-stop'],
    );
    if (check > 1)
      await assert.rejects(stat(state.directory), { code: 'ENOENT' });
  });
}

for (const cleanupFails of [false, true]) {
  test(`final metadata failure stops Go after CLI and preserves the original error (cleanup fails: ${cleanupFails})`, async () => {
    const { options, events, state } = provisioningFixture();
    const failure = new Error('Info.plist read failed');
    const cleanupFailure = new Error('simctl termination failed');
    const run = options.run;
    options.run = async (command, args, options) => {
      const output = await run(command, args, options);
      if (command === 'plutil' && events.includes('cli-ready')) throw failure;
      if (args[1] === 'terminate' && cleanupFails) throw cleanupFailure;
      return output;
    };
    await assert.rejects(provisionExpoGo(options), (error) =>
      cleanupFails
        ? error instanceof AggregateError &&
          error.errors[0] === failure &&
          error.errors[1] === cleanupFailure
        : error === failure,
    );
    assert.deepEqual(events.slice(-2), ['cli-stop', 'go-stop']);
    await assert.rejects(stat(state.directory), { code: 'ENOENT' });
  });
}

const coldRequests = () => ({
  host: { '/index.bundle': 1, '/src/HostChunk.bundle': 1 },
  remote: {
    '/mf-manifest.json': 1,
    '/expo_e2e_remote.bundle': 1,
    '/src/Card.bundle': 1,
    '/src/chunk.bundle': 1,
  },
});

test('cold acceptance rejects any server warmup and requires every actual host/remote request', () => {
  assert.doesNotThrow(() =>
    assertUnwarmedExpoGoServers({ host: {}, remote: {} }),
  );
  assert.throws(
    () =>
      assertUnwarmedExpoGoServers({ host: { '/index.bundle': 1 }, remote: {} }),
    { name: 'Error' },
  );
  assert.throws(
    () =>
      assertUnwarmedExpoGoServers({
        host: {},
        remote: { '/mf-manifest.json': 1 },
      }),
    { name: 'Error' },
  );
  assert.doesNotThrow(() => assertExpoGoColdRequests(coldRequests()));
  for (const [server, counts] of Object.entries(coldRequests())) {
    for (const path of Object.keys(counts)) {
      const evidence = coldRequests();
      delete evidence[server][path];
      assert.throws(() => assertExpoGoColdRequests(evidence), {
        name: 'Error',
      });
    }
  }
  const zero = coldRequests();
  zero.remote['/src/Card.bundle'] = 0;
  assert.throws(() => assertExpoGoColdRequests(zero), { name: 'Error' });
});

async function startCountingServer(t, config = { server: {} }) {
  const server = createServer(
    withRequestCounts(config).server.enhanceMiddleware((_req, res) =>
      res.end('actual bundle'),
    ),
  );
  t.after(
    () =>
      new Promise((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
  );
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const counts = async () =>
    (await fetch(origin + '/__mf_e2e__/requests')).json();
  return { origin, counts };
}

for (const entry of ['/index.bundle', '/.expo/.virtual-metro-entry.bundle']) {
  test(`Expo Go requires a runnable host entry at ${entry}`, async (t) => {
    const { origin, counts } = await startCountingServer(t);
    const { remote } = coldRequests();
    const split = '?platform=ios&modulesOnly=true&runModule=false';
    await fetch(origin + entry + split);
    const warmed = await counts();
    assert.throws(
      () => assertUnwarmedExpoGoServers({ host: warmed, remote: {} }),
      /already warmed/,
    );
    await fetch(origin + '/src/HostChunk.bundle' + split);
    await fetch(origin + entry, { method: 'HEAD' });
    for (const path of [
      '/src/App.bundle' + split,
      '/other/index.bundle',
      entry + '?platform=ios&modulesOnly=true',
      entry + '?platform=ios&modulesOnly=1',
      entry + '?platform=ios&runModule=false',
      entry + '?platform=ios&bundleEntry=/src/App.bundle',
    ]) {
      await fetch(origin + path);
      const host = await counts();
      assert.throws(
        () => assertExpoGoColdRequests({ host, remote }),
        /host entry/,
        path,
      );
    }
    const query =
      entry === '/index.bundle'
        ? '?platform=ios'
        : '?platform=ios&modulesOnly=false&runModule=true';
    await fetch(origin + entry + query);
    assertExpoGoColdRequests({ host: await counts(), remote });
  });
}

test('real HTTP request evidence composes with the failure control and cannot be reset', async (t) => {
  const { origin, counts } = await startCountingServer(
    t,
    withFailureControl({ server: {} }),
  );
  assert.deepEqual(await counts(), {});
  await fetch(origin + '/status');
  assert.deepEqual(await counts(), {});
  await fetch(origin + '/__mf_e2e__/retry', { method: 'POST' });
  assert.equal(
    (await fetch(origin + '/src/Retry.bundle?platform=ios')).status,
    503,
  );
  assert.equal(
    (await fetch(origin + '/src/Retry.bundle?platform=ios')).status,
    200,
  );
  await fetch(origin + '/mf-manifest.json');
  assert.deepEqual(await counts(), {
    '/src/Retry.bundle': 2,
    '/mf-manifest.json': 1,
  });
  assert.equal(
    (await fetch(origin + '/__mf_e2e__/requests', { method: 'POST' })).status,
    405,
  );
  assert.deepEqual(await counts(), {
    '/src/Retry.bundle': 2,
    '/mf-manifest.json': 1,
  });
});
