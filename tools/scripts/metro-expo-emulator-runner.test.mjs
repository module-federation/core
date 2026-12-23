import assert from 'node:assert/strict';
import {
  access,
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { runAndroidEmulator } from './run-metro-expo-android-emulator.mjs';

async function fixture(t, scenario = 'success') {
  const root = await realpath(
    await mkdtemp(join(tmpdir(), 'metro-emulator-test-')),
  );
  t.after(() => rm(root, { recursive: true, force: true }));
  const sdk = join(root, 'sdk');
  const eventsPath = join(root, 'events.jsonl');
  const common = `
    const args = process.argv.slice(2);
    const scenario = process.env.TEST_SCENARIO;
    function record(event, extra = {}) {
      fs.appendFileSync(process.env.TEST_EVENTS, JSON.stringify({
        event, pid: process.pid, args,
        avdHome: process.env.ANDROID_AVD_HOME,
        userHome: process.env.ANDROID_USER_HOME,
        emulatorHome: process.env.ANDROID_EMULATOR_HOME,
        ...extra,
      }) + '\\n');
    }
  `;
  async function program(relative, source) {
    const path = join(root, relative);
    await mkdir(dirname(path), { recursive: true });
    const imports = relative.endsWith('.mjs')
      ? `import fs from 'node:fs'; import path from 'node:path';`
      : `const fs = require('node:fs'); const path = require('node:path');`;
    await writeFile(
      path,
      `#!${process.execPath}\n${imports}\n${common}\n${source}`,
    );
    await chmod(path, 0o755);
  }
  await program(
    'sdk/platform-tools/adb',
    `
    record(args[0] === 'devices' ? 'devices' : args.includes('put') ? 'settings' : 'probe');
    if (args[0] === 'devices') {
      console.log('List of devices attached');
      if (scenario === 'existing') console.log('emulator-5554\\toffline');
      if (scenario === 'large-list') process.stdout.write('x'.repeat(70 * 1024));
    } else if (scenario === 'actual-readiness') {
      const command = args.slice(3).join(' ');
      if (command === 'getprop sys.boot_completed' || command === 'settings get secure user_setup_complete' || command === 'settings get global device_provisioned') console.log('1');
      if (command === 'service check window') console.log('Service window: found');
      if (command === 'dumpsys input') console.log("Input Dispatcher State:\\n  DispatchEnabled: true\\n  DispatchFrozen: false\\n  FocusedDisplayId: 0\\n  FocusedWindows:\\n    displayId=0, name='abc com.android.launcher3/.uioverrides.QuickstepLauncher'\\n");
    }
  `,
  );
  await program(
    'sdk/cmdline-tools/latest/bin/avdmanager',
    `
    record('create');
    if (scenario === 'create-fails') process.exit(7);
    const avdPath = args[args.indexOf('--path') + 1];
    fs.mkdirSync(avdPath, { recursive: true });
    fs.writeFileSync(path.join(avdPath, 'config.ini'), 'profile=pixel_6\\n');
  `,
  );
  await program(
    'sdk/emulator/emulator',
    `
    record('emulator', { config: fs.readFileSync(path.join(process.env.ANDROID_AVD_HOME, 'metro-expo.avd/config.ini'), 'utf8') });
    console.log('owned emulator output');
    process.on('SIGINT', () => { record('emulator-stop'); process.exit(scenario === 'harness-fails' ? 1 : 0); });
    if (scenario === 'emulator-dies') setTimeout(() => process.exit(9), 250);
    setInterval(() => {}, 1000);
  `,
  );
  // The real wrapper executes these foreground programs and their real process
  // groups; no mocked spawn/exit promises can hide a lifecycle failure.
  await program(
    'tools/scripts/metro-expo-emulator.mjs',
    `
    record('readiness');
    if (scenario === 'readiness-fails') process.exit(8);
    if (['emulator-dies', 'abort', 'timeout'].includes(scenario)) setInterval(() => {}, 1000);
    // A launcher cannot be ready before its emulator runs. Without this wait a
    // slow emulator start lets the whole run finish before the fake records.
    else while (!fs.readFileSync(process.env.TEST_EVENTS, 'utf8').includes('"event":"emulator",')) {
      await new Promise((done) => setTimeout(done, 10));
    }
  `,
  );
  await program(
    'tools/scripts/run-metro-expo-e2e.mjs',
    `
    record('harness');
    if (scenario === 'harness-fails') process.exit(6);
    if (scenario === 'slow-cleanup') {
      process.on('SIGINT', () => setTimeout(() => { record('harness-cleaned'); process.exit(0); }, 9_000));
      record('harness-ready');
      setInterval(() => {}, 1000);
      await new Promise(() => {});
    }
    if (scenario === 'actual-readiness') {
      const { spawnSync } = await import('node:child_process');
      for (const [command, args, expected] of [
        ['adb', ['-s', 'emulator-5554', 'shell', 'getprop', 'sys.boot_completed'], '1'],
        ['retained-path-command', [], 'existing PATH kept'],
      ]) {
        const result = spawnSync(command, args, { encoding: 'utf8' });
        if (result.error) throw result.error;
        if (result.status !== 0 || result.stdout.trim() !== expected) throw new Error('Unexpected harness command result: ' + command);
      }
    }
  `,
  );
  if (scenario === 'actual-readiness') {
    await program(
      'existing-bin/retained-path-command',
      `record('retained-path'); console.log('existing PATH kept');`,
    );
    await copyFile(
      new URL('./metro-expo-emulator.mjs', import.meta.url),
      join(root, 'tools/scripts/metro-expo-emulator.mjs'),
    );
  }
  const unowned = join(root, 'existing-android-home');
  await mkdir(unowned);
  await writeFile(join(unowned, 'keep'), 'untouched');
  const options = {
    root,
    env: {
      ...process.env,
      ANDROID_HOME: sdk,
      ANDROID_AVD_HOME: unowned,
      ANDROID_USER_HOME: unowned,
      ANDROID_EMULATOR_HOME: unowned,
      TEST_SCENARIO: scenario,
      TEST_EVENTS: eventsPath,
      ...(scenario === 'actual-readiness'
        ? { PATH: join(root, 'existing-bin') }
        : {}),
    },
    // Each fake command is a new Node process, which can start slowly on a
    // busy runner. The hung-command test sets its own short deadline.
    adbTimeoutMs: 10_000,
    setupTimeoutMs: 10_000,
    readinessTimeoutMs: 10_000,
  };
  async function events() {
    return (await readFile(eventsPath, 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
  }
  async function assertClean() {
    const records = await events();
    // Every SDK tool gets Android homes that this run created and removed.
    for (const record of records) {
      for (const home of [
        record.avdHome,
        record.userHome,
        record.emulatorHome,
      ]) {
        assert.notEqual(home, unowned);
        await assert.rejects(access(home), { code: 'ENOENT' });
      }
    }
    assert.equal(await readFile(join(unowned, 'keep'), 'utf8'), 'untouched');
    for (const record of records.filter(({ event }) =>
      ['emulator', 'readiness', 'harness'].includes(event),
    )) {
      assert.throws(() => process.kill(record.pid, 0), { code: 'ESRCH' });
    }
    return records;
  }
  const lifecycle = async () =>
    JSON.parse(
      await readFile(
        join(
          root,
          'apps/metro-expo-host/e2e/artifacts/android-emulator/lifecycle.json',
        ),
        'utf8',
      ),
    );
  return { root, options, events, assertClean, lifecycle };
}

test(
  'owns an isolated AVD and runs readiness before animations and acceptance',
  { timeout: 30_000 },
  async (t) => {
    const f = await fixture(t);
    await runAndroidEmulator(f.options);
    const events = await f.assertClean();
    assert.deepEqual(
      events
        .filter(({ event }) => event !== 'emulator')
        .map(({ event }) => event),
      [
        'devices',
        'create',
        'readiness',
        'settings',
        'settings',
        'settings',
        'harness',
        'emulator-stop',
      ],
    );
    const created = events.find(({ event }) => event === 'create');
    assert.equal(
      created.args[created.args.indexOf('--package') + 1],
      'system-images;android-35;default;x86_64',
    );
    assert.equal(created.args[created.args.indexOf('--device') + 1], 'pixel_6');
    const emulator = events.find(({ event }) => event === 'emulator');
    // The emulator reads the resource limits next to what avdmanager wrote.
    assert.deepEqual(
      Object.fromEntries(
        emulator.config
          .split('\n')
          .filter(Boolean)
          .map((line) => line.split('=')),
      ),
      {
        profile: 'pixel_6',
        'hw.cpu.ncore': '4',
        'hw.ramSize': '2048M',
        'hw.heapSize': '512M',
        'disk.dataPartition.size': '4096M',
      },
    );
    assert.deepEqual(emulator.args, [
      '-port',
      '5554',
      '-avd',
      'metro-expo',
      '-no-snapshot-save',
      '-no-window',
      '-gpu',
      'swiftshader_indirect',
      '-noaudio',
      '-no-boot-anim',
      '-camera-back',
      'none',
    ]);
    assert.deepEqual(
      events
        .filter(({ event }) => event === 'settings')
        .map(({ args }) => args),
      [
        [
          '-s',
          'emulator-5554',
          'shell',
          'settings',
          'put',
          'global',
          'window_animation_scale',
          '0.0',
        ],
        [
          '-s',
          'emulator-5554',
          'shell',
          'settings',
          'put',
          'global',
          'transition_animation_scale',
          '0.0',
        ],
        [
          '-s',
          'emulator-5554',
          'shell',
          'settings',
          'put',
          'global',
          'animator_duration_scale',
          '0.0',
        ],
      ],
    );
    assert.deepEqual(events.find(({ event }) => event === 'harness').args, [
      '--platform=android',
      '--device=emulator-5554',
    ]);
    assert.match(
      await readFile(
        join(
          f.root,
          'apps/metro-expo-host/e2e/artifacts/android-emulator/emulator.log',
        ),
        'utf8',
      ),
      /owned emulator output/,
    );
    const report = await f.lifecycle();
    assert.equal(report.status, 'succeeded');
    assert.equal(report.avdRemoved, true);
    assert.equal(report.readinessCompleted, true);
    assert.equal(report.harnessCompleted, true);
    assert.deepEqual(report.cleanupErrors, []);
    assert.equal(report.emulatorExit.shutdownSignal, 'SIGINT');
  },
);

test(
  'executes the real readiness CLI and retains SDK and inherited PATH for the harness',
  { timeout: 30_000 },
  async (t) => {
    const f = await fixture(t, 'actual-readiness');
    await runAndroidEmulator(f.options);
    const events = await f.assertClean();
    const readiness = JSON.parse(
      await readFile(
        join(
          f.root,
          'apps/metro-expo-host/e2e/artifacts/android-emulator/readiness.json',
        ),
        'utf8',
      ),
    );
    assert.equal(readiness.status, 'ready');
    assert.equal(
      readiness.window,
      'abc com.android.launcher3/.uioverrides.QuickstepLauncher',
    );
    assert.equal(events.filter(({ event }) => event === 'harness').length, 1);
    assert.equal(
      events.filter(({ event }) => event === 'retained-path').length,
      1,
    );
    assert.equal((await f.lifecycle()).status, 'succeeded');
  },
);

// The success test above is the paired case: an empty listing is accepted.
for (const [name, scenario] of [
  ['refuses an existing serial even when it is offline', 'existing'],
  [
    'rejects an oversized device listing instead of missing an occupied serial',
    'large-list',
  ],
]) {
  test(name, async (t) => {
    const f = await fixture(t, scenario);
    await assert.rejects(runAndroidEmulator(f.options), { name: 'Error' });
    // Nothing is created, booted or driven on the occupied serial.
    assert.deepEqual(
      (await f.assertClean()).map(({ event }) => event),
      ['devices'],
    );
    assert.equal((await f.lifecycle()).status, 'failed');
  });
}

for (const [scenario, message, noHarness] of [
  ['create-fails', /exited with code 7/, true],
  ['readiness-fails', /exited with code 8/, true],
  ['harness-fails', /exited with code 6/, false],
]) {
  test(
    `preserves ${scenario} while cleaning only the owned AVD/process`,
    { timeout: 30_000 },
    async (t) => {
      const f = await fixture(t, scenario);
      await assert.rejects(runAndroidEmulator(f.options), message);
      const events = await f.assertClean();
      assert.equal(
        events.some(({ event }) => event === 'harness'),
        !noHarness,
      );
      const report = await f.lifecycle();
      assert.equal(report.status, 'failed');
      assert.match(report.error.message, message);
      assert.equal(report.harnessStarted, !noHarness);
      assert.equal(report.harnessCompleted, false);
      assert.equal(report.avdRemoved, true);
    },
  );
}

test(
  'interrupts readiness when the emulator dies and does not run acceptance',
  { timeout: 30_000 },
  async (t) => {
    const f = await fixture(t, 'emulator-dies');
    await assert.rejects(
      runAndroidEmulator(f.options),
      /Serve process exited.*code 9/,
    );
    const events = await f.assertClean();
    assert.equal(
      events.some(({ event }) => event === 'settings' || event === 'harness'),
      false,
    );
  },
);

test(
  'bounds a hung readiness command and cleans the emulator',
  { timeout: 30_000 },
  async (t) => {
    const f = await fixture(t, 'timeout');
    await assert.rejects(
      runAndroidEmulator({ ...f.options, readinessTimeoutMs: 500 }),
      { name: 'Error' },
    );
    const events = await f.assertClean();
    assert.equal(
      events.some(({ event }) => event === 'settings' || event === 'harness'),
      false,
    );
    const report = await f.lifecycle();
    assert.equal(report.status, 'failed');
    assert.equal(report.readinessStarted, true);
    assert.equal(report.readinessCompleted, false);
  },
);

test(
  'preserves an abort reason and stops both readiness and emulator',
  { timeout: 30_000 },
  async (t) => {
    const f = await fixture(t, 'abort');
    const controller = new AbortController();
    const reason = new Error('test cancellation');
    const running = runAndroidEmulator({
      ...f.options,
      signal: controller.signal,
    });
    const result = assert.rejects(running, (error) => error === reason);
    const deadline = Date.now() + 10_000;
    while (true) {
      const records = await f.events().catch(() => []);
      if (records.some(({ event }) => event === 'readiness')) break;
      assert.ok(Date.now() < deadline, 'readiness process did not start');
      await new Promise((done) => setTimeout(done, 20));
    }
    controller.abort(reason);
    await result;
    const events = await f.assertClean();
    assert.equal(
      events.some(({ event }) => event === 'harness'),
      false,
    );
  },
);

test(
  'lets an interrupted harness finish its cleanup',
  { timeout: 40_000 },
  async (t) => {
    const f = await fixture(t, 'slow-cleanup');
    const controller = new AbortController();
    const reason = new Error('test cancellation');
    const running = runAndroidEmulator({
      ...f.options,
      signal: controller.signal,
    });
    const result = assert.rejects(running, (error) => error === reason);
    const deadline = Date.now() + 10_000;
    while (
      !(await f.events().catch(() => [])).some(
        ({ event }) => event === 'harness-ready',
      )
    ) {
      assert.ok(Date.now() < deadline, 'harness did not start');
      await new Promise((done) => setTimeout(done, 20));
    }
    controller.abort(reason);
    await result;
    const events = (await f.assertClean()).map(({ event }) => event);
    assert.ok(events.includes('harness-cleaned'));
    assert.ok(
      events.indexOf('harness-cleaned') < events.indexOf('emulator-stop'),
    );
  },
);

test('cleans the temporary AVD when the emulator executable cannot spawn', async (t) => {
  const f = await fixture(t);
  await rm(join(f.options.env.ANDROID_HOME, 'emulator/emulator'));
  await assert.rejects(runAndroidEmulator(f.options), { name: 'Error' });
  const events = await f.assertClean();
  assert.equal(
    events.some(({ event }) => event === 'settings' || event === 'harness'),
    false,
  );
  const report = await f.lifecycle();
  assert.equal(report.status, 'failed');
  assert.equal(report.avdRemoved, true);
});
