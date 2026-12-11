import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawnWithPromise } from './e2e-process-utils.mjs';

const PLUGIN = 'org.gradle.toolchains.foojay-resolver-convention';
const VERSION = '1.0.0';
const MARKER = PLUGIN + ':' + PLUGIN + '.gradle.plugin:' + VERSION;
const OUTPUT_LIMIT = 256 * 1024;
const TIMEOUT_MS = 40_000;
const OWNER_VARIABLE = 'MF_EXPO_GRADLE_DIAGNOSTIC_ID';

export async function captureNativeFailureOutput(
  { drained, output },
  timeoutMs = 1000,
) {
  let timer;
  try {
    const complete = await Promise.race([
      drained.then(
        () => true,
        () => false,
      ),
      new Promise((done) => {
        timer = setTimeout(() => done(false), timeoutMs);
      }),
    ]);
    return { complete, text: output().slice(-64 * 1024) };
  } finally {
    clearTimeout(timer);
  }
}

// Gradle 9.4.1's plugin resolver uses a lenient marker ArtifactView and drops
// its failures. Resolve the same marker strictly to expose HTTP/TLS causes.
// This is evidence after a failed build; it never retries the application.
export async function collectAndroidGradleDiagnostics({
  cwd,
  artifacts,
  buildOutput,
  env = process.env,
  signal,
  timeoutMs = TIMEOUT_MS,
}) {
  const output = buildOutput?.text ?? '';
  const failure =
    "Plugin [id: '" + PLUGIN + "', version: '" + VERSION + "'] was not found";
  let skipped;
  if (!output.includes(failure)) {
    if (buildOutput?.complete) return null;
    skipped = 'native_output_incomplete';
  } else if (process.platform !== 'linux') {
    skipped = 'unsupported_process_registry';
  }
  if (skipped) {
    const report = {
      originalBuildRemainsFailed: true,
      status: skipped,
      platform: process.platform,
    };
    await writeFile(
      join(artifacts, 'gradle-marker-resolution.json'),
      JSON.stringify(report, null, 2) + '\n',
    );
    return report;
  }
  signal?.throwIfAborted();
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > TIMEOUT_MS) {
    throw new Error(
      'The Gradle diagnostic deadline must be at most 40 seconds.',
    );
  }

  const require = createRequire(join(cwd, 'package.json'));
  const nativeRequire = createRequire(
    require.resolve('react-native/package.json'),
  );
  const pluginManifest = nativeRequire.resolve(
    '@react-native/gradle-plugin/package.json',
  );
  const manifest = JSON.parse(await readFile(pluginManifest, 'utf8'));
  const settings = await readFile(
    join(dirname(pluginManifest), 'settings.gradle.kts'),
    'utf8',
  );
  const repositories = settings.match(
    /pluginManagement\s*\{\s*repositories\s*\{([^{}]+)\}\s*\}/,
  )?.[1];
  // Keep the probe tied to the actual pinned repository declarations.
  if (
    manifest.version !== '0.88.1' ||
    repositories?.replace(/\s+/g, '') !==
      'mavenCentral()google()gradlePluginPortal()'
  ) {
    throw new Error('The installed React Native Gradle repositories changed.');
  }
  const wrapperProperties = await readFile(
    join(cwd, 'android/gradle/wrapper/gradle-wrapper.properties'),
    'utf8',
  );
  const nativeProperties = await readFile(
    join(cwd, 'android/gradle.properties'),
    'utf8',
  ).catch((error) => {
    if (error.code === 'ENOENT') return '';
    throw error;
  });
  const gradleVersion = wrapperProperties.match(
    /gradle-(\d+(?:\.\d+)+)-(?:bin|all)\.zip/,
  )?.[1];
  if (gradleVersion !== '9.4.1') {
    throw new Error(
      'The generated Gradle wrapper changed; daemon cleanup requires Gradle 9.4.1.',
    );
  }
  const gradleHome = resolve(
    cwd,
    env.GRADLE_USER_HOME || join(homedir(), '.gradle'),
  );
  const owner = randomUUID();
  const settingsSource = "rootProject.name = 'foojay-marker-diagnostic'\n";
  const buildSource = [
    'repositories {' + repositories + '}',
    'def marker = configurations.detachedConfiguration(',
    '  dependencies.create(' + JSON.stringify(MARKER) + ')',
    ')',
    'marker.transitive = false',
    "tasks.register('resolveFoojayMarker') {",
    '  doLast {',
    '    marker.resolve()',
    "    println('Foojay marker resolved; the original native build remains failed.')",
    '  }',
    '}',
    '',
  ].join('\n');
  const project = await mkdtemp(join(tmpdir(), 'metro-expo-gradle-'));
  try {
    await Promise.all([
      writeFile(join(project, 'settings.gradle'), settingsSource),
      writeFile(join(project, 'build.gradle'), buildSource),
      writeFile(join(project, 'gradle.properties'), nativeProperties),
      writeFile(
        join(artifacts, 'gradle-react-native-settings.gradle.kts'),
        settings,
      ),
      writeFile(
        join(artifacts, 'gradle-wrapper.properties'),
        wrapperProperties,
      ),
      writeFile(join(artifacts, 'gradle-marker-build.gradle'), buildSource),
    ]);
    const args = [
      '--project-dir',
      project,
      '--gradle-user-home',
      gradleHome,
      '--no-daemon',
      '--console=plain',
      '--stacktrace',
      '--info',
      'resolveFoojayMarker',
    ];
    const wrapper = join(cwd, 'android/gradlew');
    const result = await runMarkerProbe({
      wrapper,
      args,
      cwd,
      env: { ...env, GRADLE_USER_HOME: gradleHome, [OWNER_VARIABLE]: owner },
      signal,
      timeoutMs,
      daemonDirectory: join(gradleHome, 'daemon', gradleVersion),
      owner,
    });
    const report = {
      originalBuildRemainsFailed: true,
      nativeOutputComplete: buildOutput?.complete === true,
      command: [wrapper, ...args],
      gradlePluginVersion: manifest.version,
      marker: MARKER,
      wrapperPropertiesSha256: createHash('sha256')
        .update(wrapperProperties)
        .digest('hex'),
      nativePropertiesSha256: createHash('sha256')
        .update(nativeProperties)
        .digest('hex'),
      timeoutMs,
      ...result.report,
    };
    await Promise.all([
      writeFile(join(artifacts, 'gradle-marker-resolution.log'), result.output),
      writeFile(
        join(artifacts, 'gradle-marker-resolution.json'),
        JSON.stringify(report, null, 2) + '\n',
      ),
    ]);
    return report;
  } finally {
    await rm(project, { recursive: true, force: true });
  }
}

async function runMarkerProbe({
  wrapper,
  args,
  cwd,
  env,
  signal,
  timeoutMs,
  daemonDirectory,
  owner,
}) {
  signal?.throwIfAborted();
  const { child, promise } = spawnWithPromise(wrapper, args, {
    cwd,
    env,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let bytes = Buffer.alloc(0);
  let totalBytes = 0;
  const append = (chunk) => {
    totalBytes += chunk.length;
    bytes = Buffer.concat([bytes, chunk]).subarray(-OUTPUT_LIMIT);
  };
  child.stdout.on('data', append);
  child.stderr.on('data', append);
  const exited = promise.catch((error) => ({ error: String(error) }));
  const closed = new Promise((done) => child.once('close', done));
  const cleanupErrors = [];
  const stopGroup = () => {
    if (!child.pid) return;
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch (error) {
      if (error.code !== 'ESRCH') cleanupErrors.push(String(error));
    }
  };
  let timer;
  let onAbort;
  const interrupted = new Promise((done) => {
    timer = setTimeout(() => done({ stopped: 'timed_out' }), timeoutMs);
    onAbort = () => done({ stopped: 'aborted' });
  });
  signal?.addEventListener('abort', onAbort, { once: true });
  if (signal?.aborted) onAbort();
  let result;
  let daemonPids = [];
  let captureComplete = false;
  try {
    // Completion never waits indefinitely for pipes inherited by a daemon.
    result = await Promise.race([exited, interrupted]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
    stopGroup();
    try {
      daemonPids = await stopOwnedDaemons(daemonDirectory, owner);
    } catch (error) {
      cleanupErrors.push(String(error));
    }
    const capture = await captureNativeFailureOutput({
      drained: closed,
      output: () => '',
    });
    captureComplete = capture.complete;
    if (!captureComplete) {
      cleanupErrors.push(
        'Diagnostic pipes remained open after cleanup; any remaining holder could not be identified.',
      );
    }
    child.stdout.destroy();
    child.stderr.destroy();
  }
  return {
    report: {
      status: result.stopped ?? (child.exitCode === 0 ? 'resolved' : 'failed'),
      code: child.exitCode,
      signal: child.signalCode,
      ...(result.error ? { error: result.error } : {}),
      ...(cleanupErrors.length ? { cleanupErrors } : {}),
      daemonPids,
      captureComplete,
      outputBytes: totalBytes,
      truncated: totalBytes > OUTPUT_LIMIT,
    },
    output:
      (totalBytes > OUTPUT_LIMIT
        ? '[Diagnostic output truncated to its final 256 KiB.]\n'
        : '') + bytes.toString(),
  };
}

async function stopOwnedDaemons(directory, owner) {
  let entries;
  try {
    entries = await readdir(directory);
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  const stopped = [];
  for (const entry of entries) {
    const match = entry.match(/^daemon-(\d+)\.out\.log$/);
    if (!match) continue;
    const pid = Number(match[1]);
    let command;
    let environment;
    try {
      [command, environment] = await Promise.all([
        readFile('/proc/' + pid + '/cmdline', 'utf8'),
        readFile('/proc/' + pid + '/environ', 'utf8'),
      ]);
    } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ESRCH') continue;
      throw error;
    }
    // Gradle 9.4.1 detaches even single-use JVMs, after creating this PID's log.
    // Verify our unique inherited tag; another build's daemon is never stopped.
    if (
      !command
        .split('\0')
        .includes('org.gradle.launcher.daemon.bootstrap.GradleDaemon') ||
      !environment.split('\0').includes(OWNER_VARIABLE + '=' + owner)
    )
      continue;
    try {
      process.kill(-pid, 'SIGKILL');
    } catch (error) {
      if (error.code !== 'ESRCH') throw error;
      try {
        process.kill(pid, 'SIGKILL');
      } catch (fallbackError) {
        if (fallbackError.code !== 'ESRCH') throw fallbackError;
      }
    }
    stopped.push(pid);
  }
  return stopped;
}
