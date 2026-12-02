import { isAbsolute, join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';

export const EXPO_GO_APP_ID = 'host.exp.Exponent';
export const EXPO_GO_PROVISION_PORT = 8083;

export function expoGoLaunchUrl(port = 8081) {
  const url = new URL(`exp://127.0.0.1:${port}`);
  // Public SDK 58 launch options, also added by Expo CLI in noninteractive runs.
  // https://docs.expo.dev/develop/development-builds/development-workflows/
  url.searchParams.set('__expo_disable_fab', '1');
  url.searchParams.set('__expo_disable_auto_launch', '1');
  url.searchParams.set('__expo_disable_onboarding', '1');
  return url.href;
}

export function assertSoleBootedIosSimulator(output, selectedUdid) {
  const { devices } = JSON.parse(output);
  if (!devices || typeof devices !== 'object' || Array.isArray(devices)) {
    throw new Error('simctl did not return a devices map.');
  }
  const booted = Object.entries(devices).flatMap(([runtime, values]) => {
    if (
      !/^com\.apple\.CoreSimulator\.SimRuntime\.iOS-\d+(?:-\d+)*$/.test(runtime)
    )
      return [];
    if (!Array.isArray(values))
      throw new Error(`simctl returned invalid devices for ${runtime}.`);
    return values.filter(({ state }) => state === 'Booted');
  });
  // `expo start --ios` has no public UDID argument. A sole booted iOS device
  // makes its documented simulator selection deterministic without private APIs.
  if (booted.length !== 1 || booted[0].udid !== selectedUdid) {
    throw new Error(
      'Expo Go provisioning requires the selected simulator to be the only booted iOS device. Shut down other iPhone/iPad simulators before running this lane.',
    );
  }
}

export function expoGoProvisioningCompleted(output) {
  const plain = stripVTControlCharacters(output);
  // In pinned @expo/cli 58.1.22, both lines are emitted after openPlatformsAsync
  // awaits ensureExpoGoAsync and openUrlAsync. "Opening" and an existing app
  // container are earlier events and do not establish a completed upgrade.
  return (
    /^Waiting on https?:\/\/(?:127\.0\.0\.1|localhost):8083\/?\s*$/m.test(
      plain,
    ) && /^Logs for your project will appear below\./m.test(plain)
  );
}

export async function provisionExpoGo({
  device,
  cwd,
  env,
  start,
  stop,
  until,
  run,
}) {
  const validateDevice = async () =>
    assertSoleBootedIosSimulator(
      await run('xcrun', ['simctl', 'list', 'devices', 'available', '--json']),
      device,
    );
  // The build can take several minutes after simulator selection. Validate at
  // the actual public CLI launch, then again before accepting its result.
  await validateDevice();
  const process = start(
    'corepack',
    [
      'pnpm',
      'exec',
      'expo',
      'start',
      '--ios',
      '--go',
      '--localhost',
      '--port',
      String(EXPO_GO_PROVISION_PORT),
      '--clear',
    ],
    {
      cwd,
      env: { ...env, EXPO_NO_DEV_MENU: '1' },
      log: 'expo-go-provision.log',
    },
  );
  let metadata;
  let opened = false;
  const failures = [];
  try {
    await until(
      () => expoGoProvisioningCompleted(process.output()),
      300_000,
      'Expo Go installation and project launch on the selected simulator',
    );
    opened = true;
    await validateDevice();
    const container = (
      await run('xcrun', [
        'simctl',
        'get_app_container',
        device,
        EXPO_GO_APP_ID,
        'app',
      ])
    ).trim();
    if (!isAbsolute(container) || container.includes('\n')) {
      throw new Error(`Unexpected Expo Go app container: ${container}`);
    }
    const plist = join(container, 'Info.plist');
    const readPlist = async (key) =>
      (await run('plutil', ['-extract', key, 'raw', '-o', '-', plist])).trim();
    const appId = await readPlist('CFBundleIdentifier');
    if (appId !== EXPO_GO_APP_ID) {
      throw new Error(`Expected Expo Go ${EXPO_GO_APP_ID}, got ${appId}.`);
    }
    metadata = {
      appId,
      version: await readPlist('CFBundleShortVersionString'),
      build: await readPlist('CFBundleVersion'),
      container,
      provisioningPort: EXPO_GO_PROVISION_PORT,
      acceptancePort: 8081,
      acceptanceExecuted: false,
    };
  } catch (error) {
    failures.push(error);
  } finally {
    // Stop CLI first so an in-flight CLI launch cannot reopen Go after teardown.
    try {
      await stop(process);
    } catch (error) {
      failures.push(error);
    }
    if (opened) {
      try {
        await run('xcrun', ['simctl', 'terminate', device, EXPO_GO_APP_ID]);
      } catch (error) {
        failures.push(error);
      }
    }
  }
  if (failures.length === 1) throw failures[0];
  if (failures.length > 1) {
    throw new AggregateError(
      failures,
      'Expo Go provisioning and cleanup failed.',
    );
  }
  return metadata;
}

export function assertUnwarmedExpoGoServers({ host, remote }) {
  for (const [name, counts] of Object.entries({ host, remote })) {
    if (!counts || typeof counts !== 'object' || Array.isArray(counts)) {
      throw new Error(`${name} did not return a request-count map.`);
    }
    if (Object.keys(counts).length !== 0) {
      throw new Error(
        `${name} acceptance server was already warmed: ${JSON.stringify(counts)}`,
      );
    }
  }
}

export function assertExpoGoColdRequests({ host, remote }) {
  const requested = (counts, path) =>
    Number.isInteger(counts[path]) && counts[path] > 0;
  const hostEntry = Object.entries(host).some(
    ([path, count]) =>
      path.endsWith('.bundle') &&
      !path.endsWith('/HostChunk.bundle') &&
      Number.isInteger(count) &&
      count > 0,
  );
  const required = [
    [hostEntry, 'host entry'],
    [requested(host, '/src/HostChunk.bundle'), 'host split after remote'],
    [requested(remote, '/mf-manifest.json'), 'remote manifest'],
    [requested(remote, '/expo_e2e_remote.bundle'), 'remote entry'],
    [requested(remote, '/src/Card.bundle'), 'remote component'],
    [requested(remote, '/src/chunk.bundle'), 'nested remote split'],
  ];
  const missing = required
    .filter(([present]) => !present)
    .map(([, name]) => name);
  if (missing.length) {
    throw new Error(
      `Expo Go cold acceptance did not request: ${missing.join(', ')}. ${JSON.stringify({ host, remote })}`,
    );
  }
}
