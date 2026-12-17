import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build, createServer } from 'vite';

const require = createRequire(import.meta.url);
const home = dirname(fileURLToPath(import.meta.url));
const [command, settingsPath] = process.argv.slice(2);
const settings = JSON.parse(readFileSync(settingsPath, 'utf8'));
const {
  root,
  role,
  port,
  remotePort,
  external = false,
  hostExposes = true,
  profile = 'default',
} = settings;
const { federation } = await import(
  role === 'host' && external
    ? '@module-federation/vite-provider'
    : '@module-federation/vite'
);
const flags =
  profile === 'all-off'
    ? { disableRemote: true, disableShared: true, disableSnapshot: true }
    : profile === 'no-snapshot'
      ? { disableRemote: false, disableShared: false, disableSnapshot: true }
      : { disableRemote: false, disableShared: false, disableSnapshot: false };
const name = `${role}-${external ? 'external' : profile}`;
const remoteEntry = `http://127.0.0.1:${remotePort}/remoteEntry.js`;
const runtimeManifestPath =
  require.resolve('@module-federation/runtime/package.json');
const runtimeManifest = JSON.parse(readFileSync(runtimeManifestPath, 'utf8'));
const importedEntry = runtimeManifest.exports['.'].import;
const runtimeEntry = resolve(
  dirname(runtimeManifestPath),
  typeof importedEntry === 'string' ? importedEntry : importedEntry.default,
);
assert(
  runtimeEntry.startsWith(home),
  `Runtime escaped the installed consumer: ${runtimeEntry}`,
);
const modules = new Set();
let resolvedConfig;
const observer = {
  name: 'record-packed-consumer-graph',
  configResolved(config) {
    resolvedConfig = config;
  },
  transform(_code, id) {
    modules.add(id);
  },
  generateBundle() {
    for (const id of this.getModuleIds()) modules.add(id);
  },
};
const lib = ['provider', 'external-probe', 'reshake'].includes(role);
const provider = role === 'provider' || role === 'reshake';
const entry =
  role === 'reshake'
    ? settings.reshakeEntry
    : join(root, 'src', provider ? 'provider.js' : `${role}.js`);
const federationPlugins = provider
  ? []
  : federation({
      name: role === 'remote' ? 'compatRemote' : name,
      filename: 'remoteEntry.js',
      dts: false,
      manifest: false,
      target: 'web',
      implementation: runtimeEntry,
      ...flags,
      ...(role === 'host'
        ? {
            remotes: {
              compatRemote: {
                type: 'module',
                name: 'compatRemote',
                entry: remoteEntry,
                entryGlobalName: 'compatRemote',
                shareScope: 'default',
              },
            },
          }
        : {}),
      ...(['host', 'remote'].includes(role)
        ? {
            shared: {
              'mf-compat-shared': { singleton: true, requiredVersion: '1.0.0' },
            },
            exposes:
              role === 'remote'
                ? { './value': './src/remote.js' }
                : hostExposes
                  ? { './host': './src/host-value.js' }
                  : {},
          }
        : {}),
      ...(external
        ? {
            experiments:
              role === 'host'
                ? { provideExternalRuntime: true }
                : { externalRuntime: true },
          }
        : {}),
      ...(role === 'host' && external
        ? { runtimePlugins: [join(root, 'src/observe-provider.js')] }
        : {}),
    });
// The app rows use the complete published integration. The separate library
// image probe isolates its actual lazy external-core shim, without inventing
// support for a generated federation library bootstrap.
const plugins =
  role === 'external-probe'
    ? federationPlugins.filter(
        (plugin) => plugin.name === 'module-federation-external-runtime-core',
      )
    : federationPlugins;
if (role === 'external-probe')
  assert.equal(plugins.length, 1, 'Published external-runtime shim missing');
const config = {
  root,
  configFile: false,
  logLevel: 'info',
  cacheDir: join(root, '.vite'),
  plugins: [...plugins, observer],
  resolve: { alias: { 'compat-local': join(root, 'src/local.js') } },
  define: {
    // Ordinary Vite dev defines are globals: a remote's client would overwrite
    // the host's fixture identity. import.meta.env remains local to each module.
    'import.meta.env.MF_APP_NAME': JSON.stringify(name),
    'import.meta.env.MF_REMOTE_ENTRY': JSON.stringify(remoteEntry),
    ...(provider || role === 'external-probe'
      ? {
          ENV_TARGET: JSON.stringify('web'),
          FEDERATION_OPTIMIZE_NO_REMOTE: String(flags.disableRemote),
          FEDERATION_OPTIMIZE_NO_SHARED: String(flags.disableShared),
          FEDERATION_OPTIMIZE_NO_SNAPSHOT_PLUGIN: String(flags.disableSnapshot),
        }
      : {}),
  },
  optimizeDeps: {
    include: [
      '@module-federation/runtime',
      '@module-federation/runtime/helpers',
      ...(!external ? ['@module-federation/runtime/core'] : []),
    ],
  },
  server: {
    host: '127.0.0.1',
    port,
    strictPort: true,
    cors: true,
    fs: { allow: [home] },
  },
  build: {
    outDir: join(root, 'dist'),
    emptyOutDir: true,
    target: 'esnext',
    minify: false,
    ...(lib
      ? { lib: { entry, formats: ['es'], fileName: () => `${role}.js` } }
      : {}),
  },
};
const save = () =>
  writeFileSync(
    join(root, `${command}-graph.json`),
    `${JSON.stringify(
      {
        modules: [...modules].sort(),
        define: resolvedConfig?.define,
        aliases: resolvedConfig?.resolve.alias.map(({ find, replacement }) => ({
          find: String(find),
          replacement,
        })),
        cacheDir: resolvedConfig?.cacheDir,
      },
      null,
      2,
    )}\n`,
  );

if (command === 'build') {
  await build(config);
  save();
} else {
  const server = await createServer(config);
  await server.listen();
  let closing = false;
  const close = async () => {
    if (closing) return;
    closing = true;
    await server.close();
    save();
    process.exit(0);
  };
  process.on('SIGTERM', close);
  process.on('SIGINT', close);
  process.on('message', (message) => {
    if (message?.close === true) void close();
  });
  process.send?.({ ready: true, port });
}
