import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import test from 'node:test';
import {
  EXPO_GO_APP_ID,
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
const ready =
  'Waiting on http://127.0.0.1:8083\n\nLogs for your project will appear below.\n';
const devices = (ios, other = []) =>
  JSON.stringify({
    devices: {
      'com.apple.CoreSimulator.SimRuntime.iOS-26-4': ios,
      'com.apple.CoreSimulator.SimRuntime.tvOS-26-4': other,
    },
  });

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
    /only booted iOS device/,
  );
  assert.throws(
    () => assertSoleBootedIosSimulator(devices([selected]), 'another'),
    /only booted iOS device/,
  );
  assert.throws(
    () =>
      assertSoleBootedIosSimulator(
        devices([{ ...selected, state: 'Shutdown' }]),
        'selected',
      ),
    /only booted iOS device/,
  );
  assert.throws(
    () => assertSoleBootedIosSimulator('{}', 'selected'),
    /devices map/,
  );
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
  const url = new URL(expoGoLaunchUrl());
  assert.equal(url.protocol, 'exp:');
  assert.equal(url.hostname, '127.0.0.1');
  assert.equal(url.port, '8081');
  for (const flag of [
    '__expo_disable_fab',
    '__expo_disable_auto_launch',
    '__expo_disable_onboarding',
  ]) {
    assert.equal(url.searchParams.get(flag), '1');
  }
});

test('provisioning records the selected Go app only after CLI completion and stops CLI before Go', async () => {
  const events = [];
  let output = '› Opening exp://127.0.0.1:8083 on iPhone\n';
  const process = { output: () => output };
  const info = await provisionExpoGo({
    device: 'selected',
    cwd: '/fixture',
    env: {},
    startPnpm(args, options) {
      events.push('cli-start');
      assert.deepEqual(args.slice(0, 3), ['exec', 'expo', 'start']);
      assert.ok(args.includes('--ios') && args.includes('--go'));
      assert.equal(args[args.indexOf('--port') + 1], '8083');
      assert.equal(options.env.EXPO_NO_DEV_MENU, '1');
      return process;
    },
    async until(predicate) {
      assert.equal(predicate(), false);
      output = ready;
      assert.equal(predicate(), true);
      events.push('cli-ready');
    },
    async run(command, args) {
      if (command === 'xcrun' && args[1] === 'list') {
        events.push('device-check');
        return devices([{ udid: 'selected', state: 'Booted' }]);
      }
      assert.ok(events.includes('cli-ready'));
      if (command === 'plutil') {
        return (
          {
            CFBundleIdentifier: EXPO_GO_APP_ID,
            CFBundleExecutable: 'Expo Go',
            CFBundleShortVersionString: '58.0.1',
            CFBundleVersion: '580001',
          }[args[1]] + '\n'
        );
      }
      assert.equal(args[2], 'selected');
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
  });
  assert.deepEqual(events, [
    'device-check',
    'cli-start',
    'cli-ready',
    'device-check',
    'read-container',
    'cli-stop',
    'go-stop',
  ]);
  assert.equal(info.appId, EXPO_GO_APP_ID);
  assert.equal(info.executable, 'Expo Go');
  assert.equal(info.version, '58.0.1');
  assert.equal(info.acceptanceExecuted, false);
});

for (const phase of ['startup', 'restart']) {
  test(`Go ${phase} waits for the visible shell before recording its PID and opening the project once`, async () => {
    const order = [];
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
        assert.equal(args[3], expoGoLaunchUrl());
        assert.equal(options.log, `expo-go-${phase}-openurl.log`);
        return '';
      },
      beforeOpen: async () => order.push('empty-transports'),
    });
    assert.deepEqual(order, [
      'shell-ready',
      'launch',
      'empty-transports',
      'openurl',
    ]);
    assert.equal(launched.pid, 12345);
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
  const captured = [];
  const results = await collectExpoGoDiagnostics({
    device: 'selected',
    executable: 'Verified Go Executable',
    artifacts: '/artifacts',
    run: async (_command, args, options) => {
      assert.equal(args[2], 'selected');
      assert.equal(options.guardServers, false);
      captured.push(options.log);
      if (args.includes('log')) {
        assert.match(
          args[args.indexOf('--predicate') + 1],
          /process == "Verified Go Executable"/,
        );
        assert.match(
          args[args.indexOf('--predicate') + 1],
          /SpringBoard|runningboardd|ReportCrash/,
        );
        throw new Error('Simulator log service unavailable');
      }
      return '';
    },
  });
  assert.equal(captured.length, 3);
  assert.deepEqual(
    results.map(({ status }) => status),
    ['rejected', 'fulfilled', 'fulfilled'],
  );
  assert.match(results[0].error, /log service unavailable/);
  assert.match(expoGoLogPredicate(), /process == "Expo Go"/);
});

test('a failed Go upgrade cannot become accepted provisioning and still stops the CLI', async () => {
  const failure = new Error('Expo Go download failed');
  let stopped = false;
  await assert.rejects(
    provisionExpoGo({
      device: 'selected',
      cwd: '/fixture',
      env: {},
      startPnpm: () => ({ output: () => 'Opening existing Expo Go' }),
      until: async () => {
        throw failure;
      },
      stop: async () => {
        stopped = true;
      },
      run: async (_command, args) => {
        if (args[1] === 'list')
          return devices([{ udid: 'selected', state: 'Booted' }]);
        assert.fail(
          'A preexisting container must not bypass the failed upgrade.',
        );
      },
    }),
    (error) => error === failure,
  );
  assert.equal(stopped, true);
});

test('a simulator opened during provisioning is rejected before app metadata is accepted', async () => {
  let deviceChecks = 0;
  const cleanup = [];
  await assert.rejects(
    provisionExpoGo({
      device: 'selected',
      cwd: '/fixture',
      env: {},
      startPnpm: () => ({ output: () => ready }),
      until: async (predicate) => assert.equal(predicate(), true),
      stop: async () => cleanup.push('cli-stop'),
      run: async (_command, args) => {
        if (args[1] === 'list') {
          deviceChecks += 1;
          return devices([
            { udid: 'selected', state: 'Booted' },
            ...(deviceChecks === 2
              ? [{ udid: 'new-ipad', state: 'Booted' }]
              : []),
          ]);
        }
        assert.equal(args[1], 'terminate');
        cleanup.push('go-stop');
        return '';
      },
    }),
    /only booted iOS device/,
  );
  assert.deepEqual(cleanup, ['cli-stop', 'go-stop']);
});

for (const cleanupFails of [false, true]) {
  test(`metadata failure stops Go after CLI and preserves the original error (cleanup fails: ${cleanupFails})`, async () => {
    const failure = new Error('Info.plist read failed');
    const cleanupFailure = new Error('simctl termination failed');
    const cleanup = [];
    await assert.rejects(
      provisionExpoGo({
        device: 'selected',
        cwd: '/fixture',
        env: {},
        startPnpm: () => ({ output: () => ready }),
        until: async (predicate) => assert.equal(predicate(), true),
        stop: async () => cleanup.push('cli-stop'),
        run: async (command, args) => {
          if (command === 'plutil') throw failure;
          if (args[1] === 'list')
            return devices([{ udid: 'selected', state: 'Booted' }]);
          if (args[1] === 'get_app_container') return '/simulator/Expo Go.app';
          assert.equal(args[1], 'terminate');
          cleanup.push('go-stop');
          if (cleanupFails) throw cleanupFailure;
          return '';
        },
      }),
      (error) =>
        cleanupFails
          ? error instanceof AggregateError &&
            error.errors[0] === failure &&
            error.errors[1] === cleanupFailure
          : error === failure,
    );
    assert.deepEqual(cleanup, ['cli-stop', 'go-stop']);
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
    /already warmed/,
  );
  assert.doesNotThrow(() => assertExpoGoColdRequests(coldRequests()));
  for (const [server, counts] of Object.entries(coldRequests())) {
    for (const path of Object.keys(counts)) {
      const evidence = coldRequests();
      delete evidence[server][path];
      assert.throws(
        () => assertExpoGoColdRequests(evidence),
        /did not request/,
      );
    }
  }
  const zero = coldRequests();
  zero.remote['/src/Card.bundle'] = 0;
  assert.throws(() => assertExpoGoColdRequests(zero), /remote component/);
});

test('real HTTP request evidence composes with the failure control and cannot be reset', async (t) => {
  const config = withRequestCounts(withFailureControl({ server: {} }));
  const server = createServer(
    config.server.enhanceMiddleware((_req, res) => res.end('actual bundle')),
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
