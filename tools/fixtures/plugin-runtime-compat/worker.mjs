import assert from 'node:assert/strict';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const spec = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const fixture = dirname(fileURLToPath(import.meta.url));
const pluginRequire = createRequire(join(spec.pluginDirectory, 'package.json'));
const runtimeRequire = createRequire(
  join(spec.runtimeDirectory, 'package.json'),
);
const compilerName = spec.compiler === 'webpack' ? 'webpack' : '@rspack/core';
const pluginName =
  spec.compiler === 'webpack'
    ? '@module-federation/enhanced/webpack'
    : '@module-federation/rspack';
const remoteRequire = spec.remoteDirectory
  ? createRequire(join(spec.remoteDirectory, 'package.json'))
  : undefined;
const app = join(spec.runtimeDirectory, 'fixtures', spec.id);
mkdirSync(app, { recursive: true });
for (const file of ['entry.js', 'bootstrap.js', 'remote.js', 'shared.js']) {
  cpSync(join(fixture, file), join(app, file));
}

const familyNames = [
  '@module-federation/runtime-tools',
  '@module-federation/webpack-bundler-runtime',
  '@module-federation/runtime',
  '@module-federation/runtime-core',
  '@module-federation/sdk',
  '@module-federation/error-codes',
];
function resolveFamily(requireFrom) {
  return Object.fromEntries(
    familyNames.map((name) => {
      const owner = packageOwner(requireFrom.resolve(name));
      assert.equal(owner.name, name);
      return [name, owner];
    }),
  );
}
const family = resolveFamily(runtimeRequire);
const remoteFamily = remoteRequire ? resolveFamily(remoteRequire) : family;
const requests = [];
const server = createServer((req, res) => {
  const pathname = decodeURIComponent(
    new URL(req.url, 'http://localhost').pathname,
  );
  const file = resolve(app, `.${pathname}`);
  if (!file.startsWith(`${app}${sep}`) || !existsSync(file)) {
    res.writeHead(404).end();
    return;
  }
  requests.push(req.url);
  res.writeHead(200, { 'content-type': 'text/javascript' });
  res.end(readFileSync(file));
});
await new Promise((resolveListen) =>
  server.listen(0, '127.0.0.1', resolveListen),
);
const origin = `http://127.0.0.1:${server.address().port}`;

try {
  writeFileSync(
    join(app, 'expectations.json'),
    JSON.stringify({
      mode: spec.expectedMode,
      snapshot: spec.expectedSnapshot,
      replacementEntry: `${origin}/replacement/remoteEntry.cjs`,
    }),
  );
  const remote = await build('remote');
  const replacement = await build('replacement');
  const host = await build('host');
  const builds = [remote, replacement, host];
  for (const result of builds) {
    assert.deepEqual(result.errors, [], `${result.kind}: compilation errors`);
    assertRuntimeOwners(result, result.kind === 'host' ? family : remoteFamily);
    const composed = result.modules.some((file) =>
      /webpack-bundler-runtime\/dist\/compose\.js$/.test(file),
    );
    assert.equal(
      composed,
      (result.kind === 'host'
        ? spec.expectedMode
        : (spec.expectedRemoteMode ?? spec.expectedMode)) === 'composed',
      `${result.kind}: selected bootstrap`,
    );
    if (spec.expectFallbackWarning) {
      assert.match(
        result.warnings.join('\n'),
        /(?:full federation runtime|full runtime)/i,
      );
      assert.match(result.warnings.join('\n'), /(?:compose|subpath)/i);
    }
  }
  const module = runtimeRequire(join(app, 'host/main.cjs'));
  const result = await module.default;
  assert.equal(result.remote, 42);
  assert.equal(result.shared, 23);
  assert.equal(result.evaluations, 1);
  assert(
    requests.includes('/remote/remoteEntry.cjs'),
    'Real remote entry HTTP load',
  );
  assert(
    requests.includes('/replacement/remoteEntry.cjs'),
    'Replacement entry was fetched',
  );
  finish({ builds, result, requests, family });
} finally {
  await new Promise((resolveClose, reject) =>
    server.close((error) => (error ? reject(error) : resolveClose())),
  );
}

function finish(result) {
  const compiler = packageOwner(pluginRequire.resolve(compilerName));
  const plugin = packageOwner(pluginRequire.resolve(pluginName));
  writeFileSync(
    spec.resultFile,
    `${JSON.stringify({ ...spec, plugin, compiler, ...result }, null, 2)}\n`,
  );
  console.log(`[plugin-runtime-compat] ${spec.id}: passed`);
}

function config(kind, { ModuleFederationPlugin, implementation, compiler }) {
  const host = kind === 'host';
  return {
    mode: 'production',
    target: 'async-node',
    context: app,
    devtool: false,
    entry: host ? { main: './entry.js' } : {},
    output: {
      path: join(app, kind),
      filename: '[name].cjs',
      chunkFilename: '[id].cjs',
      publicPath: 'auto',
      uniqueName: host ? 'packed_host' : 'packed_remote',
      library: { type: 'commonjs-module' },
    },
    resolve: { alias: { 'packed-compat-shared': join(app, 'shared.js') } },
    optimization: { minimize: false, concatenateModules: false },
    performance: false,
    infrastructureLogging: { level: 'error' },
    plugins: [
      ...(!host
        ? [
            new compiler.optimize.LimitChunkCountPlugin({ maxChunks: 1 }),
            new compiler.DefinePlugin({
              DEPLOYMENT_VALUE: kind === 'remote' ? 42 : 43,
            }),
          ]
        : []),
      new ModuleFederationPlugin({
        name: host ? 'packed_host' : 'packed_remote',
        implementation,
        dts: false,
        manifest: false,
        ...(host
          ? {
              remotes: {
                packed_remote: `packed_remote@${origin}/remote/remoteEntry.cjs`,
              },
            }
          : {
              filename: 'remoteEntry.cjs',
              exposes: { './value': './remote.js' },
              library: { type: 'commonjs-module', name: 'packed_remote' },
            }),
        shared: {
          'packed-compat-shared': {
            singleton: true,
            version: '1.0.0',
            requiredVersion: '1.0.0',
          },
        },
        experiments: {
          ...spec.experiments,
          optimization: { target: 'node', ...spec.experiments?.optimization },
        },
      }),
    ],
  };
}

async function build(kind) {
  const remote = kind !== 'host' && remoteRequire;
  const fromPlugin = remote || pluginRequire;
  const fromRuntime = remote || runtimeRequire;
  const compilerModule = await import(
    pathToFileURL(fromPlugin.resolve(compilerName)).href
  );
  const compileWith = compilerModule[spec.compiler] || compilerModule.default;
  const compiler = compileWith(
    config(kind, {
      ModuleFederationPlugin: fromPlugin(pluginName).ModuleFederationPlugin,
      implementation: fromRuntime.resolve('@module-federation/runtime-tools'),
      compiler: compileWith,
    }),
  );
  try {
    const stats = await new Promise((resolveBuild, reject) =>
      compiler.run((error, result) =>
        error ? reject(error) : resolveBuild(result),
      ),
    );
    const json = stats.toJson({ all: false, errors: true, warnings: true });
    const modules = new Set();
    const visit = (module) => {
      const resource = module.nameForCondition?.();
      if (resource) modules.add(resource.split(sep).join('/'));
      for (const inner of module.modules || []) visit(inner);
    };
    for (const chunk of stats.compilation.chunks) {
      for (const module of stats.compilation.chunkGraph.getChunkModulesIterable(
        chunk,
      ))
        visit(module);
    }
    return {
      kind,
      plugin: packageOwner(fromPlugin.resolve(pluginName)),
      errors: (json.errors || []).map(({ message }) => message),
      warnings: (json.warnings || []).map(({ message }) => message),
      modules: [...modules].sort(),
    };
  } finally {
    await new Promise((resolveClose, reject) =>
      compiler.close((error) => (error ? reject(error) : resolveClose())),
    );
  }
}

function packageOwner(filename) {
  let directory = dirname(realpathSync(filename));
  while (true) {
    const manifestFile = join(directory, 'package.json');
    if (existsSync(manifestFile)) {
      const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
      if (manifest.name)
        return {
          name: manifest.name,
          version: manifest.version,
          root: directory,
        };
    }
    const parent = dirname(directory);
    assert.notEqual(parent, directory, `No package owner for ${filename}`);
    directory = parent;
  }
}

function assertRuntimeOwners(result, expectedFamily) {
  const seen = new Set();
  for (const filename of result.modules) {
    if (!existsSync(filename)) continue;
    const owner = packageOwner(filename);
    // Old build plugins can include their own stateless SDK helpers. The state
    // owners must always come from the family actually selected by implementation.
    if (!familyNames.slice(0, 4).includes(owner.name)) continue;
    assert.equal(
      owner.root,
      expectedFamily[owner.name].root,
      `${result.kind}: unexpected ${owner.name} at ${relative(app, filename)}`,
    );
    seen.add(owner.name);
  }
  for (const name of [
    '@module-federation/webpack-bundler-runtime',
    '@module-federation/runtime',
    '@module-federation/runtime-core',
  ]) {
    assert(seen.has(name), `${result.kind}: did not consume ${name}`);
  }
}
