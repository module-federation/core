import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  createMockBridgeInstance,
  runStreamingSSRProbe,
} from './ssr-probe-helper.mjs';

const require = createRequire(import.meta.url);
const React = require('react');
const { renderToPipeableStream } = require('react-dom/server');

// Test each native loader in its own cold process, relying on Node 20.19+
// native exports resolution and global WinterTC Web Streams.
const modes = process.argv[2] === '--native-probe' ? [process.argv[3]] : [];
if (!modes.length) {
  for (const mode of ['require', 'import', 'cross-format']) {
    const result = spawnSync(
      process.execPath,
      [fileURLToPath(import.meta.url), '--native-probe', mode],
      { encoding: 'utf8', timeout: 15000 },
    );
    if (result.stderr) process.stderr.write(result.stderr);
    assert.equal(
      result.status,
      0,
      result.error?.message || result.stdout || result.stderr,
    );
    assert(
      !result.stderr.includes('MODULE_TYPELESS_PACKAGE_JSON'),
      `${mode} reparsed its native entry`,
    );
  }
  console.log(
    '@module-federation/react SSR ESM/CJS entries share their context (including same-process cross-format) and align all ./service exports.',
  );
}

const SERVICE_NODE_EXPORTS = [
  'serviceApp',
  'bridgeServicePlugin',
  'createBridgeServiceHandler',
  'createBridgeServiceProxyHandler',
  'fetchBridgeService',
  'prefetchBridgeService',
  'clearPrefetchedBridgeServices',
  'adoptEarlyBridgeServicePrefetches',
];

async function assertServiceModuleExports(mod, label) {
  for (const name of SERVICE_NODE_EXPORTS) {
    assert.equal(
      typeof mod[name],
      'function',
      `${label} is missing runtime function export '${name}'`,
    );
  }
  const prefetchOutcome = await mod.prefetchBridgeService({
    url: '/_modern/mf/service',
    moduleName: 'shop/Card',
  });
  assert.equal(
    prefetchOutcome,
    false,
    `${label}.prefetchBridgeService() must resolve to false on server runtimes`,
  );
  mod.clearPrefetchedBridgeServices();
  mod.adoptEarlyBridgeServicePrefetches();
}

async function runProbe({
  BridgeSSRContext,
  createBridgeSSRController,
  createBridgeComponent,
  createReactRemote,
  label,
}) {
  const encoder = new TextEncoder();
  let renders = 0;
  const factory = createBridgeComponent({
    rootComponent: () => null,
    async renderStream(_app, info) {
      renders++;
      assert.equal(info.basename, '/inventory');
      const html = `<button>built SSR content 世界 &amp; 🌿</button><script nonce="test">function $RC(a,b){document.getElementById(a)};$RC("${info.identifierPrefix}B:0","${info.identifierPrefix}S:0")</script>`;
      const bytes = encoder.encode(html);
      return {
        stream: new ReadableStream({
          start(controller) {
            for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
            controller.close();
          },
        }),
        snapshot: Promise.resolve({ loaderData: 'restored' }),
        abort() {},
      };
    },
  });
  const Remote = createReactRemote({
    remote: () => factory,
    instance: createMockBridgeInstance(factory),
    basename: '/inventory',
  });
  const { html, errors } = await runStreamingSSRProbe({
    React,
    renderToPipeableStream,
    BridgeSSRContext,
    createBridgeSSRController,
    Remote,
    requestUrl: 'https://host.test/inventory/detail/42',
  });
  assert.deepEqual(errors, []);
  assert.equal(renders, 1, `${label} did not share the SSR context`);
  assert.match(html, /built SSR content 世界 &amp; 🌿/);
  assert.match(html, /data-mf-react-transport/);
  assert.match(html, /function \$MF_[0-9a-f]+_RC/);
  assert(
    !html.includes('function $RC('),
    'Producer completion helper was not isolated',
  );
  assert.match(html, /"type":"done"/);
  const scripts = [
    ...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g),
  ].map((m) => m[1]);
  assert(
    scripts.length > 0,
    `${label} emitted no inline bootstrap/transport scripts`,
  );
  for (const script of scripts) {
    // Every emitted inline classic <script> must parse cleanly in non-module script mode.
    new Function(script);
  }
}

for (const mode of modes) {
  const manifest = JSON.parse(
    readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
  );
  assert.equal(manifest.engines?.node, '>=20.19.0');
  assert.equal(manifest.typesVersions, undefined);
  assert.equal(manifest.exports['./v18'], undefined);
  assert.equal(manifest.exports['./v19'], undefined);
  assert.equal(manifest.exports['./base'], undefined);
  assert.equal(manifest.exports['./router'], undefined);

  if (mode === 'cross-format') {
    const [esmRoot, esmSsr, esmServer, esmService] = await Promise.all([
      import('@module-federation/react'),
      import('@module-federation/react/ssr'),
      import('@module-federation/react/server'),
      import('@module-federation/react/service'),
    ]);
    const cjsRoot = require('@module-federation/react');
    const cjsSsr = require('@module-federation/react/ssr');
    const cjsServer = require('@module-federation/react/server');
    const cjsService = require('@module-federation/react/service');

    assert.equal(
      esmSsr.BridgeSSRContext,
      cjsSsr.BridgeSSRContext,
      'ESM and CJS @module-federation/react/ssr must share a single BridgeSSRContext in-process',
    );
    assert.equal(
      globalThis[Symbol.for('module-federation/bridge-ssr-context')],
      undefined,
      'BridgeSSRContext deduplication must not pollute globalThis',
    );

    await assertServiceModuleExports(esmService, 'ESM ./service');
    await assertServiceModuleExports(cjsService, 'CJS ./service');

    // ESM Provider + CJS Consumer
    await runProbe({
      BridgeSSRContext: esmSsr.BridgeSSRContext,
      createBridgeSSRController: esmSsr.createBridgeSSRController,
      createBridgeComponent: esmServer.createBridgeComponent,
      createReactRemote: cjsRoot.createReactRemote,
      label: 'ESM Provider + CJS Consumer',
    });

    // CJS Provider + ESM Consumer
    await runProbe({
      BridgeSSRContext: cjsSsr.BridgeSSRContext,
      createBridgeSSRController: cjsSsr.createBridgeSSRController,
      createBridgeComponent: cjsServer.createBridgeComponent,
      createReactRemote: esmRoot.createReactRemote,
      label: 'CJS Provider + ESM Consumer',
    });
    continue;
  }

  const load = (name) => (mode === 'require' ? require(name) : import(name));
  const [
    rootMod,
    { BridgeSSRContext, createBridgeSSRController },
    { createBridgeComponent },
    serviceMod,
    serviceEdgeMod,
  ] = await Promise.all([
    load('@module-federation/react'),
    load('@module-federation/react/ssr'),
    load('@module-federation/react/server'),
    load('@module-federation/react/service'),
    load('@module-federation/react/service/edge'),
  ]);

  assert.equal(typeof rootMod.createReactRemote, 'function');
  assert.equal(rootMod.createLazyComponent, undefined);
  assert.equal(rootMod.autoFetchDataPlugin, undefined);
  assert.equal(rootMod.prefetchBridgeService, undefined);
  await assertServiceModuleExports(serviceMod, `${mode} ./service`);
  await assertServiceModuleExports(serviceEdgeMod, `${mode} ./service/edge`);

  await runProbe({
    BridgeSSRContext,
    createBridgeSSRController,
    createBridgeComponent,
    createReactRemote: rootMod.createReactRemote,
    label: `${mode} entry`,
  });
}
