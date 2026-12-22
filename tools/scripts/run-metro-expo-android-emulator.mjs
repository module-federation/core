import {
  mkdir,
  mkdtemp,
  appendFile,
  open,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { finished } from 'node:stream/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  runGuardedCommand,
  shutdownServe,
  spawnWithPromise,
} from './e2e-process-utils.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const SERIAL = 'emulator-5554';
const AVD_NAME = 'metro-expo';
const IMAGE = 'system-images;android-35;default;x86_64';
const PROFILE = 'pixel_6';
const CLEANUP_TIMEOUT_MS = 20_000;
// The harness can spend over 20 seconds stopping its own servers.
const HARNESS_CLEANUP_MS = 30_000;
const RESOURCES = {
  'hw.cpu.ncore': 4,
  'hw.ramSize': '2048M',
  'hw.heapSize': '512M',
  'disk.dataPartition.size': '4096M',
};

export async function runAndroidEmulator({
  root = ROOT,
  env = process.env,
  signal,
  setupTimeoutMs = 120_000,
  adbTimeoutMs = 10_000,
  readinessTimeoutMs = 915_000,
} = {}) {
  signal?.throwIfAborted();
  const sdk = env.ANDROID_HOME ? resolve(env.ANDROID_HOME) : undefined;
  const adb = sdk && join(sdk, 'platform-tools/adb');
  const artifacts = join(
    root,
    'apps/metro-expo-host/e2e/artifacts/android-emulator',
  );
  await mkdir(artifacts, { recursive: true });
  const ownedHome = await mkdtemp(join(tmpdir(), 'metro-expo-avd-'));
  const avdHome = join(ownedHome, 'avd');
  const userHome = join(ownedHome, 'user');
  const childEnv = {
    ...env,
    ANDROID_HOME: sdk,
    ANDROID_AVD_HOME: avdHome,
    ANDROID_USER_HOME: userHome,
    ANDROID_EMULATOR_HOME: userHome,
    PATH: [sdk && join(sdk, 'platform-tools'), env.PATH]
      .filter(Boolean)
      .join(delimiter),
  };
  let emulator;
  let stopping = false;
  let failure;
  const cleanupFailures = [];
  const lifecycle = {
    serial: SERIAL,
    image: IMAGE,
    profile: PROFILE,
    resources: RESOURCES,
    startedAt: new Date().toISOString(),
    ownedHome,
    readinessStarted: false,
    readinessCompleted: false,
    harnessStarted: false,
    harnessCompleted: false,
    status: 'starting',
    avdRemoved: false,
  };
  const saveLifecycle = () =>
    writeFile(
      join(artifacts, 'lifecycle.json'),
      `${JSON.stringify(lifecycle, null, 2)}\n`,
    );

  function start(command, args, options = {}) {
    signal?.throwIfAborted();
    const item = spawnWithPromise(command, args, {
      cwd: root,
      env: childEnv,
      detached: true,
      stdio: 'inherit',
      ...options,
    });
    item.settled = false;
    // Background failures must be observed even before the next guarded command.
    item.exited = item.promise.then(
      (info) => {
        item.settled = true;
        return info;
      },
      (error) => {
        item.settled = true;
        return {
          error,
          code: item.child.exitCode,
          signal: item.child.signalCode,
        };
      },
    );
    return item;
  }

  async function stop(item, { requireLive = false, graceMs = 0 } = {}) {
    if (!item?.child.pid) return;
    try {
      if (graceMs && !item.settled) {
        // Interrupt once and wait before shutdownServe escalates to SIGKILL.
        item.child.kill('SIGINT');
        const timer = new AbortController();
        await Promise.race([
          item.exited,
          delay(graceMs, undefined, { signal: timer.signal }),
        ]).finally(() => timer.abort());
      }
      await within(
        shutdownServe(item.child, item.exited, {
          onSignal: (name) => {
            item.shutdownSignal = name;
          },
        }),
        CLEANUP_TIMEOUT_MS,
        'stopping an owned Android test process',
      );
      if (requireLive && !item.shutdownSignal) {
        throw new Error(
          'Owned Android emulator exited before shutdown was requested.',
        );
      }
    } finally {
      // The leader may exit before a descendant that inherited its process
      // group. Signal only this newly spawned group, never a global emulator.
      try {
        process.kill(-item.child.pid, 'SIGKILL');
      } catch (error) {
        if (error.code !== 'ESRCH') throw error;
      } finally {
        item.child.stdin?.destroy();
        item.child.stdout?.destroy();
        item.child.stderr?.destroy();
      }
    }
  }

  function assertEmulatorRunning() {
    if (emulator?.settled) {
      throw new Error(
        `Owned Android emulator exited before acceptance completed (code ${emulator.child.exitCode}, signal ${emulator.child.signalCode}).`,
      );
    }
  }

  async function run(
    command,
    args,
    { timeoutMs, input, capture = false, phase } = {},
  ) {
    assertEmulatorRunning();
    const item = start(command, args, {
      stdio: [
        input === undefined ? 'ignore' : 'pipe',
        capture ? 'pipe' : 'inherit',
        'inherit',
      ],
    });
    let output = '';
    let outputTooLarge = false;
    if (capture) {
      item.child.stdout.setEncoding('utf8');
      item.child.stdout.on('data', (chunk) => {
        if (output.length + chunk.length > 64 * 1024) outputTooLarge = true;
        output = (output + chunk).slice(-64 * 1024);
      });
    }
    if (input !== undefined) {
      // A successful command may close stdin without reading the optional
      // hardware-profile prompt. Its exit status remains authoritative.
      item.child.stdin.on('error', () => {});
      item.child.stdin.end(input);
    }
    const commandPromise = capture
      ? Promise.all([item.promise, finished(item.child.stdout)])
      : item.promise;
    let commandFailure;
    try {
      if (phase) {
        lifecycle[`${phase}Started`] = Boolean(item.child.pid);
        await saveLifecycle();
        // Cancellation during the write must stop here, before creating a
        // guarded promise that an already-aborted wait would never observe.
        signal?.throwIfAborted();
      }
      await within(
        emulator
          ? runGuardedCommand(
              command,
              emulator.exited,
              () => ({ child: item.child, promise: commandPromise }),
              () => stopping,
            )
          : commandPromise,
        timeoutMs,
        `${command} ${args.join(' ')}`,
        signal,
      );
      signal?.throwIfAborted();
      assertEmulatorRunning();
      if (outputTooLarge)
        throw new Error('Android device listing exceeded 64 KiB.');
    } catch (error) {
      commandFailure = error;
    } finally {
      try {
        await stop(item, {
          graceMs: phase === 'harness' ? HARNESS_CLEANUP_MS : 0,
        });
      } catch (error) {
        if (!commandFailure) commandFailure = error;
        else cleanupFailures.push(error);
      }
    }
    if (commandFailure) throw commandFailure;
    return output;
  }

  try {
    await saveLifecycle();
    if (!sdk) {
      throw new Error('ANDROID_HOME must identify the installed Android SDK.');
    }
    await mkdir(avdHome, { recursive: true });
    await mkdir(userHome, { recursive: true });
    const devices = await run(adb, ['devices'], {
      capture: true,
      timeoutMs: adbTimeoutMs,
    });
    if (
      devices
        .split(/\r?\n/)
        .some((line) => line.trim().split(/\s+/)[0] === SERIAL)
    ) {
      throw new Error(
        `Refusing to replace the existing Android device ${SERIAL}.`,
      );
    }
    const avdPath = join(avdHome, `${AVD_NAME}.avd`);
    await run(
      join(sdk, 'cmdline-tools/latest/bin/avdmanager'),
      [
        'create',
        'avd',
        '--name',
        AVD_NAME,
        '--package',
        IMAGE,
        '--device',
        PROFILE,
        '--path',
        avdPath,
      ],
      { input: 'no\n', timeoutMs: setupTimeoutMs },
    );
    await appendFile(
      join(avdPath, 'config.ini'),
      `\n${Object.entries(RESOURCES)
        .map(([key, value]) => `${key}=${value}`)
        .join('\n')}\n`,
    );
    const log = await open(join(artifacts, 'emulator.log'), 'w');
    try {
      emulator = start(
        join(sdk, 'emulator/emulator'),
        [
          '-port',
          '5554',
          '-avd',
          AVD_NAME,
          '-no-snapshot-save',
          '-no-window',
          '-gpu',
          'swiftshader_indirect',
          '-noaudio',
          '-no-boot-anim',
          '-camera-back',
          'none',
        ],
        { stdio: ['ignore', log.fd, log.fd] },
      );
    } finally {
      await log.close();
    }
    lifecycle.emulatorPid = emulator.child.pid;
    lifecycle.status = 'waiting for launcher';
    await run(
      process.execPath,
      [
        join(root, 'tools/scripts/metro-expo-emulator.mjs'),
        `--device=${SERIAL}`,
        `--output=${join(artifacts, 'readiness.json')}`,
      ],
      { timeoutMs: readinessTimeoutMs, phase: 'readiness' },
    );
    lifecycle.readinessCompleted = true;
    for (const name of [
      'window_animation_scale',
      'transition_animation_scale',
      'animator_duration_scale',
    ]) {
      await run(
        adb,
        ['-s', SERIAL, 'shell', 'settings', 'put', 'global', name, '0.0'],
        {
          timeoutMs: adbTimeoutMs,
        },
      );
    }
    lifecycle.status = 'running acceptance';
    await run(
      process.execPath,
      [
        join(root, 'tools/scripts/run-metro-expo-e2e.mjs'),
        '--platform=android',
        `--device=${SERIAL}`,
      ],
      { phase: 'harness' },
    );
    assertEmulatorRunning();
    lifecycle.harnessCompleted = true;
  } catch (error) {
    failure = error;
  } finally {
    stopping = true;
    try {
      await stop(emulator, { requireLive: !failure });
    } catch (error) {
      cleanupFailures.push(error);
    }
    // Do not delete backing storage while a process that resisted shutdown is
    // still using it. The directory is always owned by this invocation.
    if (!emulator?.child.pid || emulator.settled) {
      try {
        await rm(ownedHome, { recursive: true, force: true });
        lifecycle.avdRemoved = true;
      } catch (error) {
        cleanupFailures.push(error);
      }
    }
    lifecycle.finishedAt = new Date().toISOString();
    lifecycle.status =
      failure || cleanupFailures.length ? 'failed' : 'succeeded';
    if (failure) lifecycle.error = describeError(failure);
    lifecycle.cleanupErrors = cleanupFailures.slice(0, 8).map(describeError);
    if (emulator) {
      lifecycle.emulatorExit = {
        code: emulator.child.exitCode,
        signal: emulator.child.signalCode,
        shutdownSignal: emulator.shutdownSignal,
      };
    }
    try {
      await saveLifecycle();
    } catch (error) {
      cleanupFailures.push(error);
    }
  }
  if (failure) {
    for (const error of cleanupFailures)
      console.error('Android cleanup:', error);
    throw failure;
  }
  if (cleanupFailures.length) {
    throw new AggregateError(
      cleanupFailures,
      'Android emulator cleanup failed.',
    );
  }
}

function describeError(error) {
  return {
    name: error?.name,
    message: String(error?.message ?? error).slice(0, 4096),
    code: error?.code,
    signal: error?.signal,
  };
}

async function within(promise, timeoutMs, description, signal) {
  signal?.throwIfAborted();
  let timer;
  let onAbort;
  const stopped = new Promise((_, reject) => {
    if (timeoutMs !== undefined) {
      timer = setTimeout(
        () =>
          reject(
            new Error(`Timed out after ${timeoutMs}ms while ${description}.`),
          ),
        timeoutMs,
      );
    }
    if (signal) {
      onAbort = () => reject(signal.reason);
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
  try {
    return await Promise.race([promise, stopped]);
  } finally {
    clearTimeout(timer);
    if (onAbort) signal.removeEventListener('abort', onAbort);
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const controller = new AbortController();
  for (const [name, exitCode] of [
    ['SIGINT', 130],
    ['SIGTERM', 143],
  ]) {
    // A second signal must not end this process before it stops the emulator.
    process.on(name, () =>
      controller.abort(
        Object.assign(new Error(`Received ${name}.`), { exitCode }),
      ),
    );
  }
  runAndroidEmulator({ signal: controller.signal }).catch((error) => {
    console.error(error);
    process.exitCode = error.exitCode ?? 1;
  });
}
