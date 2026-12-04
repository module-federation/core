import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fork } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = dirname(fileURLToPath(import.meta.url));
const report = resolve(process.argv[2]);
const publishedRuntimeControl = process.argv.includes(
  '--published-runtime-control',
);
const require = createRequire(import.meta.url);
const results = [];
const liveChildren = new Set();
const liveServers = new Set();
const browser = await chromium.launch({ headless: true });
const hash = (value) => createHash('sha256').update(value).digest('hex');
const pause = (ms) => new Promise((done) => setTimeout(done, ms).unref());

function installedManifest(name) {
  // runtime-core and SDK deliberately do not export package.json. Resolve the
  // supported public root, then inspect its owning manifest for provenance.
  let directory = dirname(require.resolve(name));
  while (true) {
    const manifestFile = join(directory, 'package.json');
    if (existsSync(manifestFile)) {
      const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
      if (manifest.name === name) {
        assert(
          directory.startsWith(`${root}/`),
          `${name} did not resolve inside the packed consumer`,
        );
        return manifest;
      }
    }
    const parent = dirname(directory);
    assert.notEqual(parent, directory, `No package owner for ${name}`);
    directory = parent;
  }
}

async function freePort() {
  const server = createServer();
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const port = server.address().port;
  await new Promise((done) => server.close(done));
  return port;
}

function prepare(role, options = {}) {
  const id = `${role}-${options.external ? 'external' : options.profile || 'default'}`;
  const directory = join(root, 'apps', id);
  mkdirSync(directory, { recursive: true });
  cpSync(join(root, 'app'), join(directory, 'src'), { recursive: true });
  const entry = role === 'remote' ? 'standalone' : role;
  writeFileSync(
    join(directory, 'index.html'),
    `<!doctype html><html><head><meta charset="UTF-8"><title>Federation packed consumer</title></head><body><script type="module" src="/src/${entry}.js"></script></body></html>`,
  );
  writeFileSync(
    join(directory, 'blank.html'),
    '<!doctype html><html><head><title>Provider lifecycle</title></head><body></body></html>',
  );
  const settings = { root: directory, role, ...options };
  writeFileSync(
    join(directory, 'settings.json'),
    `${JSON.stringify(settings, null, 2)}\n`,
  );
  return settings;
}

async function worker(command, settings) {
  const logFile = join(
    report,
    `${command}-${settings.role}-${settings.external ? 'external' : settings.profile || 'default'}.log`,
  );
  const output = [];
  const child = fork(
    join(root, 'vite-app.mjs'),
    [command, join(settings.root, 'settings.json')],
    {
      cwd: settings.root,
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      env: { ...process.env, MFE_VITE_NO_TEST_ENV_CHECK: 'true' },
    },
  );
  liveChildren.add(child);
  child.stdout.on('data', (chunk) => output.push(chunk));
  child.stderr.on('data', (chunk) => output.push(chunk));
  const completed = new Promise((resolveExit, rejectExit) => {
    child.once('error', rejectExit);
    child.once('exit', (code, signal) => {
      liveChildren.delete(child);
      writeFileSync(logFile, Buffer.concat(output));
      if (code === 0) resolveExit();
      else
        rejectExit(
          new Error(
            `${command} ${settings.role} exited ${code ?? signal}\n${Buffer.concat(output).toString()}`,
          ),
        );
    });
  });
  // Attach immediately: failed startup must not become an unhandled rejection.
  completed.catch(() => {});
  if (command === 'build') {
    await Promise.race([
      completed,
      pause(120_000).then(() => {
        throw new Error(`Build timed out: ${settings.role}`);
      }),
    ]);
    cpSync(
      join(settings.root, 'build-graph.json'),
      join(
        report,
        `graph-${settings.role}-${settings.external ? 'external' : settings.profile || 'default'}.json`,
      ),
    );
    cpSync(
      join(settings.root, 'dist'),
      join(
        report,
        `assets-${settings.role}-${settings.external ? 'external' : settings.profile || 'default'}`,
      ),
      { recursive: true },
    );
    return;
  }
  await Promise.race([
    new Promise((done) =>
      child.once('message', (message) => {
        assert.equal(message.ready, true);
        done();
      }),
    ),
    completed.then(() => {
      throw new Error('Dev server exited before ready');
    }),
    pause(60_000).then(() => {
      throw new Error(`Dev server timed out: ${settings.role}`);
    }),
  ]);
  return async () => {
    // Vite installs its own signal handler, which can exit with code 143 before
    // this fixture saves its graph. Ask our worker to close through IPC instead.
    if (child.connected) child.send({ close: true });
    await Promise.race([
      completed,
      pause(15_000).then(() => {
        child.kill('SIGKILL');
        throw new Error('Dev server did not close');
      }),
    ]);
  };
}

async function serve(directory, port) {
  const types = {
    '.html': 'text/html',
    '.js': 'text/javascript',
    '.json': 'application/json',
    '.css': 'text/css',
  };
  const server = createServer((request, response) => {
    const pathname = decodeURIComponent(
      new URL(request.url, 'http://localhost').pathname,
    );
    const path = resolve(
      directory,
      `.${pathname === '/' ? '/index.html' : pathname}`,
    );
    if (
      !path.startsWith(`${resolve(directory)}/`) ||
      !existsSync(path) ||
      !statSync(path).isFile()
    ) {
      response.writeHead(404).end('Not found');
      return;
    }
    response.writeHead(200, {
      'Content-Type': types[extname(path)] || 'application/octet-stream',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-store',
    });
    response.end(readFileSync(path));
  });
  await new Promise((done) => server.listen(port, '127.0.0.1', done));
  liveServers.add(server);
  return async () => {
    await new Promise((done) => server.close(done));
    liveServers.delete(server);
  };
}

async function visit(port, label, check, path = '/') {
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = [];
  const errorStacks = [];
  const failures = [];
  const consoleMessages = [];
  const httpErrors = [];
  page.on('pageerror', (error) => {
    errors.push(error.message);
    errorStacks.push(error.stack || error.message);
  });
  page.on('console', (message) =>
    consoleMessages.push({ type: message.type(), text: message.text() }),
  );
  page.on('response', (response) => {
    if (response.status() >= 400)
      httpErrors.push({ url: response.url(), status: response.status() });
  });
  page.on('requestfailed', (request) =>
    failures.push(`${request.url()}: ${request.failure()?.errorText}`),
  );
  let value;
  try {
    await page.goto(`http://127.0.0.1:${port}${path}`);
    await page.waitForFunction(
      () => globalThis.__MF_RESULT__ !== undefined,
      null,
      {
        timeout: 30_000,
      },
    );
    value = await page.evaluate(() => globalThis.__MF_RESULT__);
    await check(value, page);
    assert.deepEqual(errors, [], `${label}: browser errors`);
    assert.deepEqual(failures, [], `${label}: failed requests`);
    results.push({ label, result: value });
    console.log(
      `[${publishedRuntimeControl ? 'vite-runtime-control' : 'vite-runtime-compat'}] ${label} passed`,
    );
    return value;
  } catch (error) {
    writeFileSync(
      join(report, `failure-${label}.json`),
      `${JSON.stringify(
        {
          label,
          url: page.url(),
          error: error.stack || error.message,
          pageErrors: errors,
          pageErrorStacks: errorStacks,
          browserResult: value,
          failedRequests: failures,
          httpErrors,
          console: consoleMessages,
        },
        null,
        2,
      )}\n`,
    );
    throw new Error(
      `${label}: ${error.message}\nPage errors: ${JSON.stringify(errors)}\nRequests: ${JSON.stringify(failures)}\nHTTP errors: ${JSON.stringify(httpErrors)}\nConsole: ${JSON.stringify(consoleMessages)}`,
      { cause: error },
    );
  } finally {
    await context.close();
  }
}

function optimizerCache(settings) {
  const directory = join(settings.root, '.vite', 'deps');
  const metadata = JSON.parse(
    readFileSync(join(directory, '_metadata.json'), 'utf8'),
  );
  const runtime = Object.entries(metadata.optimized).filter(([name]) =>
    name.startsWith('@module-federation/runtime'),
  );
  assert(
    runtime.some(([name]) => name === '@module-federation/runtime'),
    'Runtime was not prebundled',
  );
  assert(
    runtime.some(([name]) => name === '@module-federation/runtime/helpers'),
    'Helpers were not prebundled',
  );
  return {
    hash: metadata.hash,
    browserHash: metadata.browserHash,
    runtime: Object.fromEntries(
      runtime.map(([name, item]) => {
        const file = resolve(directory, item.file);
        return [
          name,
          { sha256: hash(readFileSync(file)), mtimeMs: statSync(file).mtimeMs },
        ];
      }),
    ),
  };
}

function checkHost(external, hostExposes) {
  return async (value, page) => {
    assert.equal(value.remoteValue, 42);
    assert.equal(value.sharedValue, 40);
    assert.equal(
      value.sameShared,
      true,
      'Host and remote must consume the same shared object',
    );
    assert.equal(value.aliasValue, 7);
    assert.equal(value.helpers, true);
    assert.equal(value.sameInstance, true);
    assert.equal(value.core, true);
    assert.equal(value.capabilitiesMetadata, !publishedRuntimeControl);
    assert.deepEqual(value.capabilities, {
      remote: !publishedRuntimeControl,
      shared: !publishedRuntimeControl,
      snapshot: !publishedRuntimeControl,
    });
    if (external) {
      assert.equal(value.provider.name, 'host-external');
      assert.equal(
        value.constructors,
        1,
        'External containers must use the providing constructor',
      );
      assert(
        value.beforeInit.some(
          (event) => event.name === 'host-external' && event.published,
        ),
        'Vite provider must publish before beforeInit',
      );
      if (hostExposes) {
        const exposed = await page.evaluate(async () => {
          const entry = await import('/remoteEntry.js');
          await entry.init({});
          return (await entry.get('./host'))().value;
        });
        assert.equal(
          exposed,
          43,
          'An exposing Vite host remains a valid provider',
        );
      }
    }
  };
}

async function hostRemote(external, hostExposes = true) {
  const remotePort = await freePort();
  const hostPort = await freePort();
  const remote = prepare('remote', { external, port: remotePort, remotePort });
  const host = prepare('host', {
    external,
    hostExposes,
    port: hostPort,
    remotePort,
  });
  const label = external ? 'external' : 'full';
  let prior;
  for (const pass of ['cold', 'warm']) {
    const stopRemote = await worker('serve', remote);
    const stopHost = await worker('serve', host);
    try {
      await visit(
        hostPort,
        `${label}-dev-${pass}`,
        checkHost(external, hostExposes),
      );
      if (!external)
        await visit(remotePort, `standalone-dev-${pass}`, (value) =>
          assert.deepEqual(value, { remoteValue: 42, standalone: true }),
        );
    } finally {
      await stopHost();
      await stopRemote();
    }
    const cache = optimizerCache(host);
    if (prior)
      assert.deepEqual(
        cache,
        prior,
        `${label}: restarted dev must reuse the optimized runtime and helpers`,
      );
    prior = cache;
    writeFileSync(
      join(report, `${label}-${pass}-optimizer.json`),
      `${JSON.stringify(cache, null, 2)}\n`,
    );
    const graph = JSON.parse(
      readFileSync(join(host.root, 'serve-graph.json'), 'utf8'),
    );
    assert(
      graph.aliases.some(({ find }) => find === 'compat-local'),
      'Existing user alias was lost',
    );
    for (const suffix of ['runtime', 'runtime/helpers']) {
      assert(
        graph.aliases.some(
          ({ find, replacement }) =>
            find.includes(suffix.replace('/', '\\/')) &&
            replacement.startsWith(root),
        ),
        `Published ${suffix} alias did not select the packed consumer`,
      );
    }
    writeFileSync(
      join(report, `${label}-${pass}-graph.json`),
      `${JSON.stringify(graph, null, 2)}\n`,
    );
  }
  await worker('build', remote);
  await worker('build', host);
  const stopRemote = await serve(join(remote.root, 'dist'), remotePort);
  const stopHost = await serve(join(host.root, 'dist'), hostPort);
  try {
    await visit(
      hostPort,
      `${label}-production`,
      checkHost(external, hostExposes),
    );
    if (!external)
      await visit(remotePort, 'standalone-production', (value) =>
        assert.deepEqual(value, { remoteValue: 42, standalone: true }),
      );
  } finally {
    await stopHost();
    await stopRemote();
  }
  return remote;
}

async function legacyDefines(remote) {
  const stopRemote = await serve(join(remote.root, 'dist'), remote.port);
  try {
    for (const profile of ['all-off', 'no-snapshot']) {
      const port = await freePort();
      const settings = prepare('legacy', {
        profile,
        port,
        remotePort: remote.port,
      });
      const check = (value) => {
        const enabled = profile !== 'all-off';
        assert.deepEqual(value.capabilities, {
          remote: enabled,
          shared: enabled,
          snapshot: false,
        });
        assert(!value.plugins.includes('snapshot-plugin'));
        if (enabled) {
          assert.deepEqual(value.remote, { value: 42 });
          assert.deepEqual(value.shared, { value: 41 });
        } else {
          assert.match(value.remote.error, /Remote loading is disabled/);
          assert.match(
            value.shared.error,
            /Shared dependency loading is disabled/,
          );
        }
      };
      const stopDev = await worker('serve', settings);
      try {
        await visit(port, `legacy-${profile}-dev`, check);
      } finally {
        await stopDev();
      }
      await worker('build', settings);
      const stop = await serve(join(settings.root, 'dist'), port);
      try {
        await visit(port, `legacy-${profile}-production`, check);
      } finally {
        await stop();
      }
    }
  } finally {
    await stopRemote();
  }
}

async function externalProviderImages(remote) {
  const port = await freePort();
  const probe = prepare('external-probe', {
    external: true,
    port,
    remotePort: remote.port,
  });
  await worker('build', probe);
  // Libraries do not copy HTML entrypoints. Keep lifecycle pages script-free.
  cpSync(join(probe.root, 'blank.html'), join(probe.root, 'dist/blank.html'));
  const providers = {};
  for (const profile of ['default', 'all-off']) {
    const settings = prepare('provider', {
      profile,
      port,
      remotePort: remote.port,
    });
    await worker('build', settings);
    providers[profile] = settings;
    cpSync(
      join(settings.root, 'dist'),
      join(probe.root, `dist/provider-${profile}`),
      { recursive: true },
    );
  }
  // A second consumer build cannot re-enable capabilities removed when its
  // external provider was emitted. Likewise, consumer defines cannot prune an
  // already-built full provider. Exercise a real second bundling pass.
  const reshake = prepare('reshake', {
    profile: 'all-off',
    port,
    remotePort: remote.port,
    reshakeEntry: join(providers.default.root, 'dist/provider.js'),
  });
  await worker('build', reshake);
  cpSync(
    join(reshake.root, 'dist'),
    join(probe.root, 'dist/provider-reshake'),
    { recursive: true },
  );
  const stopProbe = await serve(join(probe.root, 'dist'), port);
  const stopRemote = await serve(join(remote.root, 'dist'), remote.port);
  try {
    for (const mode of [
      'early',
      'late',
      'missing-owner-metadata',
      'competing-provider',
      'reshake',
      'missing-provider',
      'reduced-provider',
    ]) {
      const context = await browser.newContext();
      const page = await context.newPage();
      const warnings = [];
      page.on('console', (message) => {
        if (message.type() === 'warning') warnings.push(message.text());
      });
      try {
        await page.goto(`http://127.0.0.1:${port}/blank.html`);
        const value = await page.evaluate(async (mode) => {
          const providerPath =
            mode === 'reshake'
              ? '/provider-reshake/reshake.js'
              : mode === 'reduced-provider'
                ? '/provider-all-off/provider.js'
                : '/provider-default/provider.js';
          let probe;
          if (mode === 'late') {
            probe = await import('/external-probe.js');
            if (globalThis._FEDERATION_RUNTIME_CORE !== undefined)
              throw new Error('Probe eagerly supplied its own external core');
          }
          if (mode !== 'missing-provider') {
            const provider = await import(providerPath);
            if (!globalThis._FEDERATION_RUNTIME_CORE)
              throw new Error('Provider did not publish on module evaluation');
            if (mode !== 'missing-owner-metadata') provider.provide();
            if (mode === 'competing-provider') {
              const first = globalThis._FEDERATION_RUNTIME_CORE;
              const competing = await import('/provider-reshake/reshake.js');
              if (competing.core.ModuleFederation === first.ModuleFederation)
                throw new Error(
                  'Competing provider fixture reused the same emitted image',
                );
              competing.provide('competing-provider');
              if (globalThis._FEDERATION_RUNTIME_CORE !== first)
                throw new Error(
                  'A competing labeled provider replaced the first provider',
                );
            }
          }
          try {
            probe ??= await import('/external-probe.js');
            return {
              result: await probe.consume(),
              metadata: globalThis._FEDERATION_RUNTIME_CORE_FROM ?? null,
            };
          } catch (error) {
            return {
              error: error.message,
              registered:
                globalThis.__FEDERATION__?.__INSTANCES__?.some(
                  (instance) => instance.name === 'external-probe',
                ) ?? false,
            };
          }
        }, mode);
        if (mode === 'missing-provider') {
          assert.match(
            value.error,
            /externalRuntime.*_FEDERATION_RUNTIME_CORE is missing/,
          );
          assert.equal(value.registered, false);
        } else if (mode === 'reduced-provider') {
          assert.match(
            value.error,
            /external runtime provider.*(remote|shared|snapshot)/i,
          );
          assert.equal(
            value.registered,
            false,
            'Reject an incompatible provider before registering the consumer',
          );
        } else {
          assert.equal(value.result.remoteValue, 42);
          assert.equal(value.result.sharedValue, 41);
          assert.equal(value.result.sameConstructor, true);
          assert.deepEqual(value.result.capabilities, {
            remote: true,
            shared: true,
            snapshot: true,
          });
          if (mode === 'missing-owner-metadata')
            assert.equal(value.metadata, null);
          if (mode === 'competing-provider') {
            assert.equal(value.metadata.name, 'separate-provider');
            assert(
              warnings.some((message) =>
                /multiple module federation runtime/i.test(message),
              ),
              'A competing provider must warn and retain the first provider',
            );
          }
        }
        results.push({ label: `provider-${mode}`, result: value });
        console.log(`[vite-runtime-compat] provider-${mode} passed`);
      } finally {
        await context.close();
      }
    }
  } finally {
    await stopProbe();
    await stopRemote();
  }
}

try {
  const engine =
    Number(installedManifest('vite').version.split('.')[0]) >= 8
      ? 'rolldown'
      : 'rollup';
  const versions = Object.fromEntries(
    [
      'vite',
      engine,
      '@module-federation/vite',
      '@module-federation/runtime',
      '@module-federation/runtime-core',
      '@module-federation/sdk',
    ].map((name) => [name, installedManifest(name).version]),
  );
  // The RFC-reviewed plugin explicitly rejects exposing providers. Exercise
  // its supported pure consumer while retaining the newer exposed-host check.
  const externalHostExposes = {
    '1.21.6': false,
    '1.25.1': true,
  }[versions['@module-federation/vite']];
  assert.equal(
    typeof externalHostExposes,
    'boolean',
    'Record the pinned Vite plugin support for exposing external providers',
  );
  if (publishedRuntimeControl) {
    assert.equal(versions['@module-federation/runtime'], '2.9.3');
    assert.equal(versions['@module-federation/runtime-core'], '2.9.3');
    // The published control has no capability metadata. It uses the identical
    // app bootstrap, cold/warm cache, production, and provider/value assertions.
    await hostRemote(true, externalHostExposes);
  } else {
    const remote = await hostRemote(false);
    await legacyDefines(remote);
    await hostRemote(true, externalHostExposes);
    await externalProviderImages(remote);
  }
  writeFileSync(
    join(report, 'results.json'),
    `${JSON.stringify({ versions, externalHostExposes, publishedRuntimeControl, results }, null, 2)}\n`,
  );
} finally {
  for (const child of liveChildren) child.kill('SIGKILL');
  for (const server of liveServers) server.closeAllConnections();
  for (const server of liveServers)
    await new Promise((done) => server.close(done));
  await browser.close();
}
