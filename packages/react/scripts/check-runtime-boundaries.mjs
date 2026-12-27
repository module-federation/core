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

// 1. Verify package.json dependency boundaries
const pkg = JSON.parse(
  readFileSync(resolve(directory, 'package.json'), 'utf8'),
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
console.log('package.json dependency and export boundaries passed');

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
    verify({ imports }) {
      assert(
        !imports.some((id) => SERVER_ONLY_DEP.test(id)),
        `service/${format} imported server-only dependencies: ${imports.join(', ')}`,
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
      label: `${entry}/${format}: React-free boundary passed`,
      entry,
      format,
      platform: 'browser',
      verify({ imports }) {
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

for (const format of ['es', 'cjs']) {
  const graph = JSON.parse(
    readFileSync(
      resolve(directory, `dist/build-modules.${format}.json`),
      'utf8',
    ),
  );
  const modules = Object.values(graph).flatMap((chunk) => Object.keys(chunk));
  assert.equal(
    modules.filter((id) => /htmlparser2.*\/Parser\.js$/.test(id)).length,
    1,
  );
  assert(
    modules.some((id) => /entities@6.*decode-data-html/.test(id)),
    'Parser lost its entity decoder',
  );
  assert(
    !modules.some((id) =>
      /domhandler|domutils|dom-serializer|entities@4/.test(id),
    ),
    'Parser retained unused DOM utilities',
  );
  console.log(`${format}: public Parser dependency boundary passed`);
}
