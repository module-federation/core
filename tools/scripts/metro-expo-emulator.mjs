import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const BOOT_TIMEOUT_MS = 900_000;
const COMMAND_TIMEOUT_MS = 10_000;
const OUTPUT_LIMIT = 1024 * 1024;
const SAMPLE_LIMIT = 32 * 1024;

const errorDetails = (error) => ({
  name: error?.name,
  message: error?.message ?? String(error),
  code: error?.code,
  signal: error?.signal,
});

export function parseLauncherFocus(output) {
  // Android15 dump layout: platform/frameworks/native
  // @9224694e64b2464dcdc03fe42740d06c08b27a88, InputDispatcher.cpp and FocusResolver.cpp.
  // A dumpsys input report also contains historical ANR state and requested
  // focus. Neither establishes the window that can receive input now.
  const current = output
    .split(/^Input Dispatcher State at time of last ANR:/m)[0]
    .split(/^Input Dispatcher State:\r?$/m)[1]
    ?.split(/^\S/m)[0];
  if (!current)
    return { ready: false, reason: 'Input dispatcher is unavailable.' };
  if (!/^  DispatchEnabled: (?:1|true)\r?$/m.test(current))
    return { ready: false, reason: 'Input dispatch is not enabled.' };
  if (!/^  DispatchFrozen: (?:0|false)\r?$/m.test(current))
    return { ready: false, reason: 'Input dispatch is frozen or unknown.' };
  if (!/^  FocusedDisplayId: 0\r?$/m.test(current))
    return { ready: false, reason: 'The default display does not have focus.' };

  const windows = /^  FocusedWindows:\r?\n((?: {4}[^\r\n]*\r?\n?)*)/m.exec(
    current,
  )?.[1];
  const matches = [
    ...(windows ?? '').matchAll(/^    displayId=0, name='([^']+)'\r?$/gm),
  ];
  const window = matches.length === 1 ? matches[0][1] : undefined;
  // Match a real activity window, excluding dialogs, splash screens, a
  // background launcher, FallbackHome, SDK setup, and System UI.
  const ready =
    typeof window === 'string' &&
    /^(?:[a-f\d]+ )?com\.android\.launcher3\/\.?[\w$]+(?:\.[\w$]+)*$/.test(
      window,
    );
  return {
    ready,
    window,
    reason: ready
      ? 'The AOSP launcher has input focus on display 0.'
      : 'Waiting for the AOSP launcher activity to have input focus on display 0.',
  };
}

export async function runAdbCommand(command, args, { timeoutMs, signal }) {
  const pending = execFileAsync(command, args, {
    timeout: timeoutMs,
    killSignal: 'SIGKILL',
    maxBuffer: OUTPUT_LIMIT,
    signal,
  });
  // ADB must not wait for input.
  pending.child.stdin?.end();
  try {
    return await pending;
  } catch (error) {
    if (error.killed && error.code === null) error.code = 'COMMAND_TIMEOUT';
    throw error;
  }
}

export async function waitForAndroidLauncher({
  device,
  adbPath,
  timeoutMs = BOOT_TIMEOUT_MS,
  commandTimeoutMs = COMMAND_TIMEOUT_MS,
  pollIntervalMs = 1000,
  signal,
  run = runAdbCommand,
  now = () => performance.now(),
  pause = (ms) => delay(ms, undefined, { signal }),
  onSnapshot = () => {},
}) {
  if (!/^emulator-\d+$/.test(device ?? ''))
    throw new Error('Select an emulator with --device=emulator-<port>.');
  if (!adbPath)
    throw new Error('ANDROID_HOME is required to locate platform-tools/adb.');
  const started = now();
  const deadline = started + timeoutMs;
  const report = {
    device,
    startedAt: new Date().toISOString(),
    timeoutMs,
    commandTimeoutMs,
    status: 'waiting',
    reason: 'Waiting for Android boot completion.',
    polls: 0,
    samples: {},
  };
  const remaining = () => {
    signal?.throwIfAborted();
    const ms = deadline - now();
    if (ms <= 0)
      throw Object.assign(
        new Error(
          `Android launcher was not ready within ${timeoutMs}ms: ${report.reason}`,
        ),
        { code: 'READINESS_TIMEOUT' },
      );
    return Math.ceil(ms);
  };
  const sample = async (name, args) => {
    const command = ['-s', device, 'shell', ...args];
    const recorded = { at: new Date().toISOString(), command };
    report.samples[name] = recorded;
    try {
      const result = await run(adbPath, command, {
        timeoutMs: Math.min(commandTimeoutMs, remaining()),
        signal,
      });
      recorded.stdout = result.stdout.slice(-SAMPLE_LIMIT);
      recorded.stderr = result.stderr.slice(-SAMPLE_LIMIT);
      remaining();
      return result.stdout;
    } catch (error) {
      recorded.error = String(error);
      recorded.stdout ??= error?.stdout?.slice(-SAMPLE_LIMIT);
      recorded.stderr ??= error?.stderr?.slice(-SAMPLE_LIMIT);
      signal?.throwIfAborted();
      // Only read-only boot probes may tolerate a not-yet-connected device or
      // unregistered framework service. Permission, spawn and deadline errors
      // remain terminal, with their original error object.
      if (
        typeof error?.code === 'number' &&
        /(?:device offline|device ['"]?emulator-\d+['"]? not found|Can't find service: (?:input|window|settings))/.test(
          `${error.stdout}\n${error.stderr}`,
        )
      ) {
        report.reason = String(error);
        return '';
      }
      throw error;
    }
  };
  try {
    onSnapshot(report);
    while (true) {
      remaining();
      report.polls++;
      if (
        (await sample('boot', ['getprop', 'sys.boot_completed'])).trim() === '1'
      ) {
        const windowService = await sample('window', [
          'service',
          'check',
          'window',
        ]);
        if (windowService.trim() === 'Service window: found') {
          // API35's SDK provisioning disables the lockscreen before marking
          // setup complete. Wait for that state; never send an unlock key or
          // dismiss a system dialog to make this gate pass.
          // device/generic/goldfish@bf456f45b33733b943cbd32bc8f8967240232963:
          // provision/EmulatorProvisonLib/src/com/android/sdksetup/ProvisionActivity.java
          const userSetup = await sample('userSetup', [
            'settings',
            'get',
            'secure',
            'user_setup_complete',
          ]);
          const provisioned = await sample('provisioned', [
            'settings',
            'get',
            'global',
            'device_provisioned',
          ]);
          if (userSetup.trim() === '1' && provisioned.trim() === '1') {
            const focus = parseLauncherFocus(
              await sample('input', ['dumpsys', 'input']),
            );
            report.reason = focus.reason;
            report.observedWindow = focus.window;
            if (focus.ready) {
              report.status = 'ready';
              report.window = focus.window;
              return report;
            }
          } else {
            report.reason = 'Waiting for SDK user and device provisioning.';
          }
        } else {
          report.reason = 'Window service is not available.';
        }
      }
      onSnapshot(report);
      await pause(Math.min(pollIntervalMs, remaining()));
    }
  } catch (error) {
    const failure = signal?.aborted ? signal.reason : error;
    report.status = 'failed';
    report.error = errorDetails(failure);
    throw failure;
  } finally {
    report.finishedAt = new Date().toISOString();
    report.elapsedMs = Math.ceil(now() - started);
    onSnapshot(report);
  }
}

async function main() {
  const options = {};
  for (const argument of process.argv.slice(2)) {
    const match = /^--(device|output)=(.+)$/.exec(argument);
    if (!match || options[match[1]])
      throw new Error(`Invalid readiness argument: ${argument}`);
    options[match[1]] = match[2];
  }
  if (!options.output) throw new Error('Provide --output=<readiness.json>.');
  const output = resolve(options.output);
  const controller = new AbortController();
  let exitSignal;
  const interrupt = (name) => {
    exitSignal = name;
    controller.abort(new Error(`Emulator readiness interrupted by ${name}.`));
  };
  const onInterrupt = () => interrupt('SIGINT');
  const onTerminate = () => interrupt('SIGTERM');
  process.once('SIGINT', onInterrupt);
  process.once('SIGTERM', onTerminate);
  let report;
  try {
    await waitForAndroidLauncher({
      device: options.device,
      adbPath: process.env.ANDROID_HOME
        ? join(process.env.ANDROID_HOME, 'platform-tools', 'adb')
        : undefined,
      signal: controller.signal,
      onSnapshot: (snapshot) => {
        report = snapshot;
      },
    });
    console.log(`[metro-expo-emulator] Ready: ${report.window}`);
  } catch (error) {
    report ??= {
      device: options.device,
      status: 'failed',
      samples: {},
      error: { message: String(error) },
    };
    process.exitCode =
      exitSignal === 'SIGINT' ? 130 : exitSignal === 'SIGTERM' ? 143 : 1;
    console.error(`[metro-expo-emulator] ${error?.message ?? error}`);
    console.error(
      `[metro-expo-emulator] Last observed window: ${report.observedWindow ?? '<none>'}; evidence: ${output}`,
    );
  } finally {
    await mkdir(dirname(output), { recursive: true });
    await writeFile(output, `${JSON.stringify(report, null, 2)}\n`);
    process.removeListener('SIGINT', onInterrupt);
    process.removeListener('SIGTERM', onTerminate);
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  main().catch((error) => {
    console.error(error);
    process.exitCode ??= 1;
  });
}
