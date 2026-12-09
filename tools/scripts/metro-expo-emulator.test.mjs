import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import test from 'node:test';
import {
  parseLauncherFocus,
  runAdbCommand,
  waitForAndroidLauncher,
} from './metro-expo-emulator.mjs';

const launcher =
  '86a3 com.android.launcher3/com.android.launcher3.uioverrides.QuickstepLauncher';
const dump = (window = launcher, overrides = '') => `Input Reader State:
  Name: emulator
Input Dispatcher State:
  DispatchEnabled: true
  DispatchFrozen: false
  FocusedDisplayId: 0
  FocusedApplications:
    displayId=0, name='ActivityRecord com.android.launcher3/.uioverrides.QuickstepLauncher'
  FocusedWindows:${window ? `\n    displayId=0, name='${window}'` : ' <none>'}
  FocusRequests:
    displayId=0, name='${launcher}' result='NO_WINDOW'
${overrides}`;

test('requires an actual launcher window on the focused default display', () => {
  const focus = parseLauncherFocus(dump());
  assert.equal(focus.ready, true);
  assert.equal(focus.window, launcher);
  assert.equal(
    parseLauncherFocus(dump().replace('true', '1').replace('false', '0')).ready,
    true,
  );
  for (const [from, to] of [
    ['DispatchEnabled: true', 'DispatchEnabled: false'],
    ['DispatchFrozen: false', 'DispatchFrozen: true'],
    ['FocusedDisplayId: 0', 'FocusedDisplayId: 1'],
    [`displayId=0, name='${launcher}'`, `displayId=1, name='${launcher}'`],
  ])
    assert.equal(parseLauncherFocus(dump().replace(from, to)).ready, false, to);
});

test('application/request/background/history entries cannot stand in for current focus', () => {
  assert.equal(parseLauncherFocus(dump(null)).ready, false);
  assert.equal(
    parseLauncherFocus(
      `${dump(null)}\nInput Dispatcher State at time of last ANR:\n${dump()}`,
    ).ready,
    false,
  );
  assert.equal(
    parseLauncherFocus(`Input Dispatcher State at time of last ANR:\n${dump()}`)
      .ready,
    false,
  );
  assert.equal(parseLauncherFocus("Can't find service: input").ready, false);
  assert.equal(
    parseLauncherFocus(
      dump(null, `  Windows:\n    name='${launcher}', visible=true\n`),
    ).ready,
    false,
  );
});

test('rejects ANR dialogs, setup/fallback, System UI and launcher splash windows', () => {
  for (const window of [
    'ab3 Application Not Responding: com.android.launcher3',
    'ab3 Application Error: com.android.launcher3',
    'ab3 com.android.settings/com.android.settings.FallbackHome',
    'ab3 com.android.sdksetup/com.android.sdksetup.DefaultActivity',
    'ab3 com.android.systemui/com.android.systemui.SystemUI',
    'ab3 Splash Screen com.android.launcher3',
    `${launcher} dialog`,
  ])
    assert.equal(parseLauncherFocus(dump(window)).ready, false, window);
});

// The readiness gate may only read device state. Anything else, such as an
// unlock key or a settings write, would be input sent to the emulator.
const readOnlyProbes = [
  'getprop sys.boot_completed',
  'service check window',
  'settings get secure user_setup_complete',
  'settings get global device_provisioned',
  'dumpsys input',
];

function harness(run, overrides = {}) {
  let clock = 0;
  let snapshot;
  return {
    options: {
      device: 'emulator-5554',
      adbPath: '/sdk/platform-tools/adb',
      timeoutMs: 100,
      commandTimeoutMs: 30,
      pollIntervalMs: 10,
      run,
      now: () => clock,
      pause: async (ms) => {
        clock += ms;
      },
      onSnapshot: (value) => {
        snapshot = value;
      },
      ...overrides,
    },
    snapshot: () => snapshot,
  };
}

test('boot completion alone never permits the harness to continue or sends input', async () => {
  const calls = [];
  let probes = 0;
  const h = harness(async (command, args, options) => {
    calls.push({ command, args, timeoutMs: options.timeoutMs });
    if (['getprop', 'settings'].includes(args[3]))
      return { stdout: '1\n', stderr: '' };
    if (args[3] === 'service')
      return { stdout: 'Service window: found\n', stderr: '' };
    return { stdout: ++probes < 3 ? dump(null) : dump(), stderr: '' };
  });
  const result = await waitForAndroidLauncher(h.options);
  assert.equal(result.status, 'ready');
  assert.equal(result.polls, 3);
  assert.equal(result.elapsedMs, 20);
  assert.equal(result.samples.boot.stdout, '1\n');
  assert.match(result.samples.input.stdout, /FocusedWindows:/);
  assert.deepEqual(h.snapshot(), result);
  assert.equal(calls.length, 15);
  for (const call of calls) {
    assert.equal(call.command, '/sdk/platform-tools/adb');
    assert.deepEqual(call.args.slice(0, 3), ['-s', 'emulator-5554', 'shell']);
    assert.ok(call.timeoutMs <= 30);
  }
  assert.deepEqual(
    [...new Set(calls.map(({ args }) => args.slice(3).join(' ')))].sort(),
    [...readOnlyProbes].sort(),
  );
});

test('only offline/not-yet-available read probes may be polled again', async () => {
  // The device is offline, then booted without a window service, then ready.
  let boots = 0;
  const h = harness(async (_command, args) => {
    if (args[3] === 'getprop' && ++boots === 1)
      throw Object.assign(new Error('offline'), {
        code: 1,
        stderr: 'adb: device offline',
      });
    if (['getprop', 'settings'].includes(args[3]))
      return { stdout: '1', stderr: '' };
    if (args[3] === 'service')
      return {
        stdout:
          boots < 3 ? 'Service window: not found' : 'Service window: found',
        stderr: '',
      };
    return { stdout: dump(), stderr: '' };
  });
  assert.equal((await waitForAndroidLauncher(h.options)).status, 'ready');
  assert.equal(h.snapshot().polls, 3);
});

test('the total deadline fails with last samples when booted but never focused', async () => {
  const timeouts = [];
  const h = harness(
    async (_command, args, { timeoutMs }) => {
      timeouts.push(timeoutMs);
      return {
        stdout: ['getprop', 'settings'].includes(args[3])
          ? '1'
          : args[3] === 'service'
            ? 'Service window: found'
            : dump(null),
        stderr: '',
      };
    },
    { timeoutMs: 25 },
  );
  await assert.rejects(waitForAndroidLauncher(h.options), {
    code: 'READINESS_TIMEOUT',
  });
  assert.equal(h.snapshot().status, 'failed');
  assert.equal(h.snapshot().elapsedMs, 25);
  assert.match(h.snapshot().samples.input.stdout, /FocusedWindows: <none>/);
  assert.ok(timeouts.includes(5));
  assert.equal(h.snapshot().error.code, 'READINESS_TIMEOUT');
});

test('completed boot waits for both SDK provisioning markers without unlocking', async () => {
  let poll = 0;
  let focusReads = 0;
  const h = harness(async (_command, args) => {
    if (args[3] === 'getprop') {
      poll++;
      return { stdout: '1', stderr: '' };
    }
    if (args[3] === 'service')
      return { stdout: 'Service window: found', stderr: '' };
    if (args[3] === 'settings')
      return {
        stdout:
          poll < 3 &&
          args.at(-1) ===
            (poll === 1 ? 'user_setup_complete' : 'device_provisioned')
            ? '0'
            : '1',
        stderr: '',
      };
    assert.ok(readOnlyProbes.includes(args.slice(3).join(' ')));
    focusReads++;
    return { stdout: dump(), stderr: '' };
  });
  assert.equal((await waitForAndroidLauncher(h.options)).status, 'ready');
  assert.equal(poll, 3);
  assert.equal(focusReads, 1);
});

test('wrong focus remains explicit even when the bounded raw sample omits its header', async () => {
  const wrongWindow = 'ab3 Application Not Responding: com.android.launcher3';
  const h = harness(
    async (_command, args) => ({
      stdout: ['getprop', 'settings'].includes(args[3])
        ? '1'
        : args[3] === 'service'
          ? 'Service window: found'
          : dump(wrongWindow, `  ${'x'.repeat(40_000)}`),
      stderr: '',
    }),
    { timeoutMs: 10 },
  );
  await assert.rejects(waitForAndroidLauncher(h.options), {
    code: 'READINESS_TIMEOUT',
  });
  assert.equal(h.snapshot().observedWindow, wrongWindow);
  assert.ok(h.snapshot().samples.input.stdout.length <= 32 * 1024);
  assert.equal(h.snapshot().samples.input.stdout.includes(wrongWindow), false);
});

test('a response arriving after the total deadline is retained but cannot pass', async () => {
  let clock = 0;
  const h = harness(
    async (_command, args) => {
      const stdout = ['getprop', 'settings'].includes(args[3])
        ? '1'
        : args[3] === 'service'
          ? 'Service window: found'
          : dump();
      if (args[3] === 'dumpsys') clock = 26;
      return { stdout, stderr: 'late response' };
    },
    { timeoutMs: 25, now: () => clock },
  );
  await assert.rejects(waitForAndroidLauncher(h.options), {
    code: 'READINESS_TIMEOUT',
  });
  assert.equal(h.snapshot().status, 'failed');
  assert.match(h.snapshot().samples.input.stdout, /FocusedWindows:/);
  assert.equal(h.snapshot().samples.input.stderr, 'late response');
});

test('unexpected command errors and abort reasons retain their identity', async () => {
  const failure = Object.assign(new Error('permission denied'), {
    code: 13,
    stderr: 'Permission denied',
  });
  const h = harness(async () => {
    throw failure;
  });
  await assert.rejects(
    waitForAndroidLauncher(h.options),
    (error) => error === failure,
  );
  assert.equal(h.snapshot().error.code, 13);
  const controller = new AbortController();
  const reason = new Error('stop readiness');
  const aborted = harness(
    async () => {
      controller.abort(reason);
      throw new Error('another error during shutdown');
    },
    { signal: controller.signal },
  );
  await assert.rejects(
    waitForAndroidLauncher(aborted.options),
    (error) => error === reason,
  );
  assert.equal(aborted.snapshot().status, 'failed');
});

test(
  'per-command deadline kills its owned process and retains captured output',
  { timeout: 5000 },
  async () => {
    const started = performance.now();
    let pid;
    await assert.rejects(
      runAdbCommand(
        process.execPath,
        ['-e', 'console.log(process.pid); setInterval(() => {}, 1000);'],
        { timeoutMs: 1000 },
      ),
      (error) => {
        assert.equal(error.code, 'COMMAND_TIMEOUT');
        pid = Number(error.stdout.trim());
        return true;
      },
    );
    assert.ok(performance.now() - started < 3000);
    assert.ok(pid > 0);
    let alive = true;
    for (let i = 0; i < 100 && alive; i++) {
      try {
        process.kill(pid, 0);
      } catch (error) {
        assert.equal(error.code, 'ESRCH');
        alive = false;
      }
      if (alive) await delay(10);
    }
    assert.equal(alive, false);
  },
);

test('a failing ADB command remains a failure with its exit code and stderr', async () => {
  await assert.rejects(
    runAdbCommand(
      process.execPath,
      ['-e', 'console.error("permission denied"); process.exit(7);'],
      { timeoutMs: 3000 },
    ),
    (error) => {
      assert.equal(error.code, 7);
      assert.match(error.stderr, /permission denied/);
      return true;
    },
  );
});

test('CLI writes success/failure evidence and importing it does not start ADB', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'metro-emulator-readiness-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const adb = join(directory, 'platform-tools', 'adb');
  const output = join(directory, 'artifacts', 'readiness.json');
  await mkdir(dirname(adb));
  await writeFile(
    adb,
    `#!/usr/bin/env node\nconst args = process.argv.slice(2);\nif (process.env.FAIL_ADB) { console.error('permission denied'); process.exit(7); }\nconst output = ['getprop', 'settings'].includes(args[3]) ? '1' : args[3] === 'service' ? 'Service window: found' : ${JSON.stringify(dump())};\nconsole.log(output);\n`,
  );
  await chmod(adb, 0o755);
  const script = fileURLToPath(
    new URL('./metro-expo-emulator.mjs', import.meta.url),
  );
  const env = { ...process.env, ANDROID_HOME: directory };
  const execute = promisify(execFile);
  await execute(
    process.execPath,
    [script, '--device=emulator-5554', `--output=${output}`],
    { env, timeout: 5000 },
  );
  const success = JSON.parse(await readFile(output, 'utf8'));
  assert.equal(success.status, 'ready');
  assert.equal(success.window, launcher);
  assert.ok(
    success.samples.boot && success.samples.window && success.samples.input,
  );
  await assert.rejects(
    execute(
      process.execPath,
      [script, '--device=emulator-5554', `--output=${output}`],
      { env: { ...env, FAIL_ADB: '1' }, timeout: 5000 },
    ),
    { code: 1 },
  );
  const failed = JSON.parse(await readFile(output, 'utf8'));
  assert.equal(failed.status, 'failed');
  assert.equal(failed.error.code, 7);
  assert.match(failed.samples.boot.stderr, /permission denied/);
  const imported = await execute(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `await import(${JSON.stringify(new URL('./metro-expo-emulator.mjs', import.meta.url).href)});`,
    ],
    { env: { ...env, FAIL_ADB: '1' }, timeout: 5000 },
  );
  assert.equal(imported.stdout, '');
  assert.equal(imported.stderr, '');
});
