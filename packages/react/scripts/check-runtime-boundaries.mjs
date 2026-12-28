import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const directory = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const workspace = createRequire(resolve(directory, '../../package.json'));
const { build } = workspace('esbuild');

const SERVER_ONLY_DEP = /^(node:|acorn$|htmlparser2$|react-dom\/server)/;
const FORBIDDEN_FRAMEWORK_DEP =
  /^(react-router|react-router-dom|@remix-run\/|@tanstack\/|@modern-js\/|@module-federation\/bridge-react)($|\/)/;

// 1. Verify package.json dependency, engines, and export boundaries
const pkg = JSON.parse(
  readFileSync(resolve(directory, 'package.json'), 'utf8'),
);
assert.equal(
  pkg.engines?.node,
  '>=20.19.0',
  'package.json engines.node must declare >=20.19.0',
);
assert.equal(
  pkg.typesVersions,
  undefined,
  'package.json must not retain legacy node10 typesVersions',
);
for (const section of ['dependencies', 'peerDependencies']) {
  const deps = Object.keys(pkg[section] || {});
  const forbidden = deps.filter((name) => FORBIDDEN_FRAMEWORK_DEP.test(name));
  assert.deepEqual(
    forbidden,
    [],
    `package.json ${section} must not depend on router/framework/bridge-react packages: ${forbidden.join(', ')}`,
  );
}
assert.equal(pkg.peerDependencies.react, '^18.0.0 || ^19.0.0');
assert.equal(pkg.peerDependencies['react-dom'], '^18.0.0 || ^19.0.0');
const EXPECTED_SUBPATHS = [
  '.',
  './ssr',
  './server',
  './service',
  './service/edge',
  './service/plugin',
  './rsc-server',
  './rsc-client',
  './data-loader',
  './prefetch',
  './plugin',
  './package.json',
];
assert.deepEqual(
  Object.keys(pkg.exports).sort(),
  [...EXPECTED_SUBPATHS].sort(),
  'package.json exports subpaths mismatch expected contract',
);
function verifyExportLeafFiles(node, trail) {
  if (typeof node === 'string') {
    if (node === './package.json') return;
    const resolved = resolve(directory, node);
    const content = readFileSync(resolved, 'utf8');
    assert(content.length > 0, `Empty built artifact at ${trail} -> ${node}`);
    if (node.endsWith('.mjs') || node.endsWith('.cjs')) {
      const head = content.slice(0, 256);
      assert(
        !/^\s*['"]use (?:client|server(?:-entry)?)['"]\s*;?/m.test(head),
        `Unexpected RSC module directive in ${node} (${trail})`,
      );
    }
    return;
  }
  for (const [cond, child] of Object.entries(node)) {
    verifyExportLeafFiles(child, `${trail}.${cond}`);
  }
}
for (const [subpath, target] of Object.entries(pkg.exports)) {
  verifyExportLeafFiles(target, `exports[${subpath}]`);
}
// Verify dist/ssr-context.{mjs,cjs} keeps a direct ./ssr.{mjs,cjs} edge in dist/
// for bundler multi-copy BridgeSSRContext deduplication plugins.
assert.match(
  readFileSync(resolve(directory, 'dist/ssr-context.mjs'), 'utf8'),
  /from\s+['"]\.\/ssr\.mjs['"]/,
);
assert.match(
  readFileSync(resolve(directory, 'dist/ssr-context.cjs'), 'utf8'),
  /require\(['"]\.\/ssr\.cjs['"]\)/,
);
for (const forbiddenSubpath of [
  './v18',
  './v19',
  './base',
  './router',
  './router-v5',
  './router-v6',
  './router-v7',
  './lazy-utils',
  './data-fetch',
  './data-fetch-utils',
  './data-fetch-server-middleware',
  './size-limited-cache',
  './*',
]) {
  assert.equal(
    pkg.exports[forbiddenSubpath],
    undefined,
    `package.json exports must not expose legacy subpath ${forbiddenSubpath}`,
  );
}
console.log('package.json dependency, Node 20+, and export boundaries passed');

async function bundle({ entry, format = 'esm', platform, exportsSpec }) {
  const ext = format === 'esm' ? 'mjs' : 'cjs';
  const file = resolve(directory, `dist/${entry}.${ext}`);
  const contents = exportsSpec
    ? `export { ${exportsSpec} } from ${JSON.stringify(file)}`
    : `export * from ${JSON.stringify(file)};`;
  const result = await build({
    stdin: { resolveDir: directory, contents },
    bundle: true,
    write: false,
    metafile: true,
    treeShaking: true,
    platform,
    target: platform === 'node' ? 'node20' : 'es2022',
    format,
    packages: 'external',
  });
  const text = result.outputFiles[0].text;
  const imports = Object.values(result.metafile.outputs).flatMap((output) =>
    output.imports.map((item) => item.path),
  );
  const forbiddenImports = imports.filter((id) =>
    FORBIDDEN_FRAMEWORK_DEP.test(id),
  );
  assert.deepEqual(
    forbiddenImports,
    [],
    `${entry}/${format} imported forbidden router/framework dependency: ${forbiddenImports.join(', ')}`,
  );
  return { text, imports };
}

const checks = [
  ...['esm', 'cjs'].flatMap((format) =>
    ['server', 'index'].map((entry) => {
      const server = entry === 'server';
      return {
        label: `${entry}/${format}: provider runtime boundary passed`,
        entry,
        format,
        platform: server ? 'node' : 'browser',
        exportsSpec: 'createBridgeComponent',
        verify({ text, imports }) {
          if (server) {
            assert(
              !imports.some((p) => p.startsWith('react-dom/client')),
              `${entry}/${format} imported a DOM renderer`,
            );
            assert(
              !/hydrateRoot|rootMap/.test(text),
              `${entry}/${format} retained the browser Root lifecycle`,
            );
            assert(
              text.includes('normalizeBridgeSSR'),
              'Node provider lost stream normalization',
            );
          } else {
            assert(
              !imports.some((p) => SERVER_ONLY_DEP.test(p)),
              `${entry}/${format} imported Node rendering dependencies`,
            );
            assert(
              !text.includes('normalizeBridgeSSR') &&
                (format !== 'esm' ||
                  !text.includes('module-federation/bridge-ssr/producer/v1')),
              `${entry}/${format} retained producer stream processing`,
            );
            assert(
              !text.includes('bridgeInfo.renderStream'),
              `${entry}/${format} retained the Node lifecycle`,
            );
            assert(
              text.includes('hydrateRoot'),
              'Browser provider lost hydration',
            );
          }
        },
      };
    }),
  ),
  ...['esm', 'cjs'].flatMap((format) =>
    [false, true].map((server) => {
      const entry = `index${server ? '.node' : ''}`;
      return {
        label: `${entry}/${format}: consumer runtime boundary passed`,
        entry,
        format,
        platform: server ? 'node' : 'browser',
        exportsSpec:
          'createReactRemote, ReactRemote, createReactRemoteFactory, BridgeRouterProvider',
        verify({ text, imports }) {
          // Core consumer must never statically or dynamically reference ./service/* or legacy v2 lazy/data-fetch.
          assert(
            !/receiveBridgeService|loadServiceClient|resolveBrowserService|collectBrowserServicePreloadAssets|fetchBridgeService|bridge-service-client-snapshots|__MF_BRIDGE_PREFETCH__/.test(
              text,
            ),
            `${entry}/${format} retained Service App runtime code in core consumer`,
          );
          assert(
            !/createLazyComponent|autoFetchDataPlugin|SizeLimitedCache|DATA_FETCH_FUNCTION|FEDERATION_SSR/.test(
              text,
            ),
            `${entry}/${format} retained legacy lazy/data-fetch/cache code`,
          );
          if (server) {
            assert(
              !imports.some((p) => p.startsWith('react-dom/client')),
              `${entry}/${format} imported a DOM renderer`,
            );
            assert(
              !/claimRemoteHydration|hydrateRemoteRoot|ownerRef/.test(text),
              `${entry}/${format} retained the browser mount lifecycle`,
            );
            assert(
              text.includes('BridgeSSRContext'),
              'Node consumer lost request registration',
            );
          } else {
            assert(
              !imports.some((p) => SERVER_ONLY_DEP.test(p)),
              `${entry}/${format} imported Node rendering dependencies`,
            );
            assert(
              !text.includes('BridgeSSRContext'),
              `${entry}/${format} retained Node request registration`,
            );
            assert(
              text.includes('hydrateRemoteRoot'),
              'Browser consumer lost independent hydration',
            );
          }
        },
      };
    }),
  ),
  ...['esm', 'cjs'].map((format) => ({
    label: `service/${format}: browser service boundary passed`,
    entry: 'service',
    format,
    platform: 'browser',
    verify({ text, imports }) {
      assert(
        !imports.some((id) => SERVER_ONLY_DEP.test(id)),
        `service/${format} imported server-only dependencies: ${imports.join(', ')}`,
      );
      assert(
        !/createBridgeServiceProxyHandler|overrideBridgeServiceOrigin/.test(
          text,
        ),
        `service/${format} browser entry must not bundle server-only proxy handler`,
      );
    },
  })),
  ...[
    'index.edge',
    'server.edge',
    'rsc-server',
    'rsc-client',
    'ssr',
    'service',
    'service.edge',
    'service-plugin.node',
  ].map((entry) => ({
    label: `${entry}: WinterTC Edge runtime boundary passed`,
    entry,
    format: 'esm',
    platform: 'neutral',
    verify({ text, imports }) {
      assert(
        !imports.some((id) => id.startsWith('node:')),
        `${entry} imported Node built-ins: ${imports.filter((id) => id.startsWith('node:')).join(', ')}`,
      );
      assert(
        !/\bBuffer\b/.test(text),
        `${entry} referenced the Node Buffer global`,
      );
      if (entry === 'rsc-client') {
        assert(
          !imports.some((id) => SERVER_ONLY_DEP.test(id)),
          `${entry} imported server-only dependencies`,
        );
        assert(
          !text.includes('normalizeBridgeSSR'),
          `${entry} retained producer HTML framing code`,
        );
      }
    },
  })),
  ...['esm', 'cjs'].flatMap((format) =>
    ['data-loader', 'prefetch'].map((entry) => ({
      label: `${entry}/${format}: React-free and Service-free boundary passed`,
      entry,
      format,
      platform: 'browser',
      verify({ text, imports }) {
        assert(
          !imports.some(
            (id) =>
              id === 'react' ||
              id.startsWith('react/') ||
              id === 'react-dom' ||
              id.startsWith('react-dom/') ||
              SERVER_ONLY_DEP.test(id),
          ),
          `${entry}/${format} imported forbidden React/Node dependency: ${imports.join(', ')}`,
        );
        assert(
          !/resolveBrowserService|collectBrowserServicePreloadAssets|receiveBridgeService|fetchBridgeService|__MF_BRIDGE_PREFETCH__/.test(
            text,
          ),
          `${entry}/${format} must not reference Service App modules`,
        );
        if (entry === 'data-loader') {
          assert.equal(
            imports.length,
            0,
            `${entry}/${format} must be zero-dependency, found: ${imports.join(', ')}`,
          );
        }
      },
    })),
  ),
];

for (const check of checks) {
  check.verify(await bundle(check));
  console.log(check.label);
}

for (const format of ['esm', 'cjs']) {
  const ext = format === 'esm' ? 'mjs' : 'cjs';
  const parserEntry = resolve(directory, `dist/ssr-stream/html-parser.${ext}`);
  const { text, imports } = await bundle({
    entry: 'ssr-stream/html-parser',
    format,
    platform: 'neutral',
  });
  assert.deepEqual(
    imports,
    [],
    `ssr-stream/html-parser.${ext} must inline Parser without external imports, found: ${imports.join(', ')}`,
  );
  const raw = readFileSync(parserEntry, 'utf8');
  assert(
    /class Parser\b/.test(raw) && /htmlDecodeTree/.test(raw),
    `ssr-stream/html-parser.${ext} lost inlined Parser or HTML entity decoder`,
  );
  assert(
    !/domhandler|domutils|dom-serializer/.test(text),
    `ssr-stream/html-parser.${ext} retained unused DOM utilities`,
  );
  const mod =
    format === 'esm' ? await import(parserEntry) : workspace(parserEntry);
  assert.equal(typeof mod.Parser, 'function');
  let parsedText = '';
  const parser = new mod.Parser({
    ontext(chunk) {
      parsedText += chunk;
    },
  });
  parser.write('<p>A &amp; B &copy;</p>');
  parser.end();
  assert.equal(parsedText, 'A & B ©');
  console.log(`${format}: public Parser dependency boundary passed`);
}
