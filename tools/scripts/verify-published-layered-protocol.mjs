import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

// Arguments select existing installations. This runner neither installs nor
// rewrites the published compiler or the candidate runtime packages.
const [
  publishedDirectory,
  implementationPath,
  toolingDirectory,
  outputDirectory,
  label = 'candidate',
] = process.argv.slice(2);
assert.ok(
  publishedDirectory &&
    implementationPath &&
    toolingDirectory &&
    outputDirectory,
  'Usage: node verify-published-layered-protocol.mjs <published-enhanced-consumer-directory> <candidate-runtime-tools-entry> <webpack-and-jsdom-consumer-directory> <output-directory> [label]',
);
const publishedRoot = path.resolve(publishedDirectory);
const implementation = path.resolve(implementationPath);
const toolingRoot = path.resolve(toolingDirectory);
const outputRoot = path.resolve(outputDirectory);
const toolingRequire = createRequire(path.join(toolingRoot, 'package.json'));
const publishedRequire = createRequire(
  path.join(publishedRoot, 'package.json'),
);
process.env.FEDERATION_WEBPACK_PATH = toolingRequire.resolve('webpack');
const webpack = toolingRequire('webpack');
const { JSDOM, VirtualConsole } = toolingRequire('jsdom');
const { ModuleFederationPlugin } = publishedRequire(
  '@module-federation/enhanced',
);
const publishedEntry = publishedRequire.resolve('@module-federation/enhanced');
let publishedPackage = path.dirname(publishedEntry);
let publishedManifest;
while (publishedPackage !== path.dirname(publishedPackage)) {
  try {
    const manifest = JSON.parse(
      await fs.readFile(path.join(publishedPackage, 'package.json'), 'utf8'),
    );
    if (manifest.name === '@module-federation/enhanced') {
      publishedManifest = manifest;
      break;
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  publishedPackage = path.dirname(publishedPackage);
}
assert.ok(
  publishedManifest,
  'Selected compiler package metadata must be available',
);
assert.equal(publishedManifest.version, '2.9.5');
const variants = [
  ['Server', 'server'],
  ['Client', 'client'],
  ['Omitted', undefined],
];
const wireSource = `({
  dispatch: __webpack_require__.federation.shareScopeDispatch,
  scopes: __webpack_require__.federation.additionalShareScopeKeys,
  hasNewRecord: Object.prototype.hasOwnProperty.call(__webpack_require__.federation, 'declaredShareScopes'),
  supportsNewRecord: __webpack_require__.federation.bundlerRuntime.supportsDeclaredShareScopes
})`;
const records = [];
await fs.mkdir(outputRoot, { recursive: true });

function assertWire(wire, scopes) {
  assert.equal(wire.dispatch, 'declared');
  assert.deepEqual(Array.from(wire.scopes), scopes);
  assert.equal(
    wire.hasNewRecord,
    false,
    'published compiler must emit the actual older wire protocol',
  );
  assert.equal(
    wire.supportsNewRecord,
    true,
    'selected runtime must be the new capability-bearing family',
  );
}

async function compile(config) {
  const compiler = webpack(config);
  const stats = await new Promise((resolve, reject) => {
    compiler.run((error, stats) => {
      compiler.close((closeError) => {
        if (error || closeError) reject(error || closeError);
        else if (!stats || stats.hasErrors())
          reject(
            new Error(
              stats?.toString({ all: false, errors: true, errorDetails: true }),
            ),
          );
        else resolve(stats);
      });
    });
  });
  const errors = stats.toJson({ all: false, errors: true, warnings: true });
  assert.deepEqual(errors.errors, []);
  assert.deepEqual(errors.warnings, []);
  const resources = new Set();
  function collect(modules) {
    for (const module of modules) {
      if (module.resource) resources.add(module.resource);
      if (module.modules) collect(module.modules);
    }
  }
  collect(stats.compilation.modules);
  assert.ok(
    [...resources].some((resource) =>
      resource.endsWith(
        '/webpack-bundler-runtime/dist/getDeclaredShareScopes.js',
      ),
    ),
    'candidate compatibility reader must be in the emitted graph',
  );
  return [...resources]
    .filter((resource) =>
      /\/(runtime|runtime-core|runtime-tools|webpack-bundler-runtime)\//.test(
        resource,
      ),
    )
    .sort();
}

for (const scenario of [
  { name: 'same-scope', separate: false, scalar: true },
  { name: 'separate-scopes', separate: true, scalar: false },
  { name: 'scalar-container-extra-scopes', separate: true, scalar: true },
]) {
  const directory = path.join(outputRoot, `${label}-${scenario.name}`);
  await fs.mkdir(directory, { recursive: true });
  const requests = [];
  const browserErrors = [];
  let browser;
  const server = createServer(async (request, response) => {
    const pathname = new URL(request.url, 'http://localhost').pathname;
    requests.push(pathname);
    try {
      const filename = path.resolve(directory, `.${pathname}`);
      assert.ok(filename.startsWith(directory + path.sep));
      response.setHeader('Content-Type', 'text/javascript');
      response.end(await fs.readFile(filename));
    } catch (error) {
      response.writeHead(404).end(String(error));
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}/`;
  try {
    await fs.writeFile(
      path.join(directory, 'package.json'),
      JSON.stringify({
        name: 'published-enhanced-layer-compat',
        version: '1.0.0',
      }),
    );
    await fs.writeFile(
      path.join(directory, 'component.js'),
      `export { default } from './shared.js'; export const wire = ${wireSource};`,
    );
    await fs.writeFile(path.join(directory, 'shared.js'), 'export default {};');
    await fs.writeFile(
      path.join(directory, 'shared-loader.cjs'),
      'module.exports = function () { return "export default " + JSON.stringify({ source: this.getOptions().role, layer: this._module.layer ?? "default" }) + ";"; };',
    );
    for (const [name] of variants) {
      await fs.writeFile(
        path.join(directory, `bootstrap-${name}.js`),
        `import remote, { wire as remoteWire } from 'remote/${name}'; import local from './shared.js'; export default { remote, local, same: remote === local, remoteWire };`,
      );
    }
    await fs.writeFile(
      path.join(directory, 'host.js'),
      `window.protocol = ${wireSource}; Promise.all([${variants.map(([name]) => `import('./bootstrap-${name}.js').then(m => m.default)`).join(',')}]).then(results => window.complete({ protocol: window.protocol, results }), window.fail);`,
    );
    const graphs = {};
    for (const role of ['remote', 'host']) {
      const isHost = role === 'host';
      const shared = [undefined, 'server', 'client'].map((layer) => ({
        [layer ?? 'shared-value']: {
          request: path.join(directory, 'shared.js'),
          import: path.join(directory, 'shared.js'),
          shareKey: 'shared-value',
          shareScope: scenario.separate ? (layer ?? 'default') : 'default',
          ...(layer === undefined ? {} : { layer, issuerLayer: layer }),
          singleton: true,
          version: isHost ? '2.0.0' : '1.0.0',
          requiredVersion: '*',
        },
      }));
      graphs[role] = await compile({
        context: directory,
        mode: 'development',
        devtool: false,
        entry: isHost ? './host.js' : {},
        experiments: { layers: true },
        cache: false,
        module: {
          rules: [
            {
              test: path.join(directory, 'shared.js'),
              use: [
                {
                  loader: path.join(directory, 'shared-loader.cjs'),
                  options: { role },
                },
              ],
            },
            ...variants
              .filter(([, layer]) => layer !== undefined)
              .map(([name, layer]) => ({
                test: path.join(directory, `bootstrap-${name}.js`),
                layer,
              })),
          ],
        },
        output: {
          path: path.join(directory, role),
          publicPath: `${origin}${role}/`,
          uniqueName: `${label}-${scenario.name}-${role}`,
        },
        plugins: [
          new ModuleFederationPlugin({
            name: role,
            implementation,
            shareScope: scenario.scalar
              ? 'default'
              : ['default', 'server', 'client'],
            filename: 'remoteEntry.js',
            dts: false,
            manifest: false,
            bridge: { enableBridgeRouter: false },
            ...(isHost
              ? { remotes: { remote: `remote@${origin}remote/remoteEntry.js` } }
              : {
                  exposes: Object.fromEntries(
                    variants.map(([name, layer]) => [
                      `./${name}`,
                      {
                        import: './component.js',
                        ...(layer === undefined ? {} : { layer }),
                      },
                    ]),
                  ),
                }),
            shared,
          }),
        ],
      });
    }
    const value = await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () =>
          reject(
            new Error(
              `Published Enhanced scenario timed out: ${scenario.name}; ${browserErrors.join('; ')}`,
            ),
          ),
        15000,
      );
      const virtualConsole = new VirtualConsole();
      virtualConsole.on('jsdomError', (error) =>
        browserErrors.push(error.message),
      );
      virtualConsole.on('error', (...messages) =>
        browserErrors.push(messages.map(String).join(' ')),
      );
      browser = new JSDOM('<script src="host/main.js"></script>', {
        url: origin,
        runScripts: 'dangerously',
        resources: 'usable',
        virtualConsole,
        beforeParse(window) {
          window.fetch = fetch;
          window.complete = (value) => {
            clearTimeout(timer);
            resolve(value);
          };
          window.fail = (error) => {
            clearTimeout(timer);
            reject(error);
          };
        },
      });
    });
    await fs.writeFile(
      path.join(directory, 'observed.json'),
      JSON.stringify(value, null, 2) + '\n',
    );
    const scopes = scenario.separate
      ? ['client', 'default', 'server']
      : ['default'];
    assertWire(value.protocol, scopes);
    for (const [index, result] of value.results.entries()) {
      const layer = variants[index][1] ?? 'default';
      assert.equal(
        result.same,
        true,
        `${scenario.name}/${layer} shares one host/remote singleton`,
      );
      assert.deepEqual(JSON.parse(JSON.stringify(result.local)), {
        source: 'host',
        layer,
      });
      assert.deepEqual(JSON.parse(JSON.stringify(result.remote)), {
        source: 'host',
        layer,
      });
      assertWire(result.remoteWire, scopes);
    }
    assert.notEqual(
      value.results[0].remote,
      value.results[1].remote,
      'server/client shared layers must remain isolated',
    );
    assert.ok(requests.includes('/remote/remoteEntry.js'));
    assert.deepEqual(browserErrors, []);
    const record = {
      scenario,
      publishedPlugin: publishedManifest.version,
      webpack: webpack.version,
      implementation,
      protocol: value.protocol,
      results: value.results,
      requests,
      graphs,
    };
    records.push(record);
    await fs.writeFile(
      path.join(directory, 'result.json'),
      JSON.stringify(record, null, 2) + '\n',
    );
    console.log(
      JSON.stringify({
        scenario: scenario.name,
        status: 'pass',
        compiler: `Enhanced${publishedManifest.version}/Webpack${webpack.version}`,
        protocol: value.protocol,
        layers: value.results.map((result) => ({
          ...result.local,
          singleton: result.same,
        })),
      }),
    );
  } finally {
    browser?.window.close();
    await new Promise((resolve) => server.close(resolve));
  }
}
await fs.writeFile(
  path.join(outputRoot, `${label}-results.json`),
  JSON.stringify(
    {
      script: fileURLToPath(import.meta.url),
      publishedPluginEntry: publishedRequire.resolve(
        '@module-federation/enhanced',
      ),
      implementation,
      records,
    },
    null,
    2,
  ) + '\n',
);
