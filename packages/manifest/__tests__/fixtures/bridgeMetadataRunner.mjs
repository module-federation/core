import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const manifestEntry = require.resolve('../../dist/index.js');
const { StatsPlugin } = require(manifestEntry);

const [mode, bundler, directory, payloadJson] = process.argv.slice(2);
const payload = payloadJson ? JSON.parse(payloadJson) : {};
const build =
  bundler === 'webpack'
    ? require('webpack')
    : (await import(require.resolve('@rspack/core'))).rspack;
const bundlerType = bundler === 'webpack' ? 'webpack' : 'rspack';

function resolveAcorn() {
  try {
    return require(
      require.resolve('acorn', { paths: [path.dirname(manifestEntry)] }),
    );
  } catch {
    return require(
      require.resolve('acorn', {
        paths: [path.dirname(require.resolve('webpack'))],
      }),
    );
  }
}

function makeMfpPlugin(options) {
  const Plugin =
    bundler === 'rspack'
      ? build.container.ModuleFederationPluginV1
      : build.container.ModuleFederationPlugin;
  return new Plugin({
    ...options,
    ...(bundler === 'rspack-native'
      ? {
          implementation: require.resolve('../../../runtime-tools'),
          manifest: true,
        }
      : {}),
  });
}

function runCompiler(compiler) {
  return new Promise((resolve, reject) =>
    compiler.run((error, stats) => {
      if (error || stats?.hasErrors()) {
        reject(
          error || new Error(stats.toString({ all: false, errors: true })),
        );
      } else {
        resolve(stats);
      }
    }),
  );
}

const closeCompiler = (compiler) =>
  new Promise((resolve) => compiler.close(resolve));

if (mode === 'build') {
  const { exposes, remotes } = payload;
  const parser = resolveAcorn();
  const originalParse = parser.parse;
  let parseCalls = 0;
  parser.parse = (...args) => {
    if ((new Error().stack || '').includes('bridgeMetadata')) parseCalls++;
    return originalParse(...args);
  };

  const file = (name) => path.join(directory, name);
  const config = {
    mode: 'production',
    context: directory,
    entry: './entry.js',
    output: { path: file('dist'), publicPath: 'https://example.test/' },
    resolve: {
      byDependency: {
        esm: { alias: { '@dual': file('app.js') } },
        commonjs: { alias: { '@dual': file('card.js') } },
      },
      alias: {
        '@framework/bundled-provider': file('factory.js'),
        '@framework/wrapper': file('framework-wrapper.js'),
        '@entry-alias$': file('alias-chain.js'),
        '@barrel': file('barrel.js'),
        '@provider': file('provider.js'),
        '@choice': file('card.js'),
        '@loader-provider': file('app.js'),
        '@default-provider': file('app.js'),
        '@default-card': file('card.js'),
      },
    },
    module: {
      rules: [
        {
          test: /rule-entry\.js$/,
          resolve: { alias: { '@choice': file('app.js') } },
        },
        { test: /loader-bridge\.js$/, use: [file('provider-loader.cjs')] },
        { test: /loader-ordinary\.js$/, use: [file('ordinary-loader.cjs')] },
      ],
    },
    externals: { '@external-provider': 'commonjs external-provider' },
    plugins: [
      new build.NormalModuleReplacementPlugin(
        /replacement-target\.js$/,
        file('app.js'),
      ),
      new build.NormalModuleReplacementPlugin(
        /bridge-target\.js$/,
        file('card.js'),
      ),
      makeMfpPlugin({
        name: 'metadata_remote',
        filename: 'remoteEntry.js',
        exposes,
        remotes,
      }),
      new StatsPlugin(
        {
          name: 'metadata_remote',
          exposes,
          remotes,
          manifest: {
            collectBridgeMetadata: true,
            additionalData({ stats }) {
              const services = stats.exposes.filter((item) => item.isService);
              if (services.length !== 1 || services[0].name !== 'Service')
                throw new Error(
                  'Framework callback did not receive analyzed Service metadata',
                );
              stats.metaData.serviceBaseUrl =
                'https://renderer.example.test/weather/';
              for (const item of services)
                item.servicePath = `__mf/service/${item.name}`;
            },
          },
        },
        { pluginVersion: 'test', bundler: bundlerType },
      ),
    ],
  };

  const compiler = build(config);
  await runCompiler(compiler);
  await closeCompiler(compiler);
  const activeParseCalls = parseCalls;

  // Run bundler-agnostic defaultOff & unbound validation once (on webpack).
  if (bundler === 'webpack') {
    const defaultOffCompiler = build({
      ...config,
      output: { ...config.output, path: file('default-off-dist') },
      plugins: [
        ...config.plugins.slice(0, -1),
        new StatsPlugin(
          { name: 'metadata_remote', exposes, remotes },
          { pluginVersion: 'test', bundler: bundlerType },
        ),
      ],
    });
    await runCompiler(defaultOffCompiler);
    await closeCompiler(defaultOffCompiler);
    if (parseCalls !== activeParseCalls)
      throw new Error('Default-off manifest still invoked Bridge AST parser');
    const defaultOffManifest = JSON.parse(
      fs.readFileSync(file('default-off-dist/mf-manifest.json'), 'utf8'),
    );
    if (
      defaultOffManifest.exposes.some((item) => item.render || item.servicePath)
    )
      throw new Error(
        'Default-off manifest modified expose rendering metadata',
      );

    const unboundCompiler = build({
      ...config,
      output: { ...config.output, path: file('unbound-dist') },
      plugins: [
        ...config.plugins.slice(0, -1),
        new StatsPlugin(
          {
            name: 'metadata_remote',
            exposes,
            remotes,
            manifest: { collectBridgeMetadata: true },
          },
          { pluginVersion: 'test', bundler: bundlerType },
        ),
      ],
    });
    const diagnostic = await new Promise((resolve) =>
      unboundCompiler.run((error, stats) =>
        resolve(
          error?.message ||
            (stats.hasErrors()
              ? stats.toString({ all: false, errors: true })
              : ''),
        ),
      ),
    );
    await closeCompiler(unboundCompiler);
    if (!diagnostic.includes('Service expose Service:'))
      throw new Error(
        `Missing Service deployment did not fail compilation: ${diagnostic}`,
      );
  }

  fs.writeFileSync(
    file('parse-count.json'),
    JSON.stringify({
      parseCalls,
      version: build.rspackVersion || build.version,
    }),
  );
} else if (mode === 'watch') {
  const { rebuildTimeoutMs = 30_000 } = payload;
  const file = (name) => path.join(directory, name);
  const options = {
    name: 'watch_remote',
    exposes: { './App': './entry.js' },
    manifest: {
      collectBridgeMetadata: true,
      additionalData({ stats }) {
        stats.metaData.serviceBaseUrl = 'https://renderer.example.test/base/';
        for (const item of stats.exposes) {
          if (item.isService) item.servicePath = `render/${item.name}`;
        }
      },
    },
  };
  const config = {
    mode: 'development',
    context: directory,
    entry: {},
    cache:
      bundler === 'webpack'
        ? { type: 'filesystem', cacheDirectory: file('cache') }
        : true,
    output: { path: file('dist'), publicPath: 'https://example.test/' },
    resolve: {
      alias: {
        '@barrel': file('barrel.js'),
        '@bridge': file('bridge.js'),
        '@card': file('card.js'),
      },
    },
    plugins: [
      makeMfpPlugin({ name: options.name, exposes: options.exposes }),
      new StatsPlugin(options, { pluginVersion: 'test', bundler: bundlerType }),
    ],
  };
  const compiler = build(config);
  const revisions = [];
  await new Promise((resolve, reject) => {
    let watcher;
    let timer;
    const resetTimer = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        watcher?.close(() => {});
        reject(
          new Error(
            `Watch rebuild timed out after ${revisions.length} completed revisions`,
          ),
        );
      }, rebuildTimeoutMs);
    };
    resetTimer();
    watcher = compiler.watch(
      { aggregateTimeout: 10, poll: 100, ignored: /node_modules/ },
      (error, stats) => {
        if (error || stats.hasErrors()) {
          clearTimeout(timer);
          watcher.close(() =>
            reject(
              error || new Error(stats.toString({ all: false, errors: true })),
            ),
          );
          return;
        }
        const manifest = JSON.parse(
          fs.readFileSync(file('dist/mf-manifest.json'), 'utf8'),
        );
        const item = manifest.exposes.find((entry) => entry.path === './App');
        if ('isService' in item)
          throw new Error('Build-only isService leaked into the manifest');
        revisions.push(item?.servicePath || null);
        if (revisions.length === 3) {
          clearTimeout(timer);
          watcher.close((closeErr) =>
            closeErr ? reject(closeErr) : resolve(),
          );
        } else {
          resetTimer();
          fs.writeFileSync(
            file('barrel.js'),
            revisions.length === 1
              ? "export {default} from '@card';"
              : "export {default} from '@bridge';",
          );
        }
      },
    );
  });
  await closeCompiler(compiler);

  if (bundler === 'webpack') {
    const parser = resolveAcorn();
    const origParse = parser.parse;
    parser.parse = (...args) => {
      if ((new Error().stack || '').includes('bridgeMetadata'))
        throw new Error('Cached parser metadata was lost');
      return origParse(...args);
    };
    const cachedCompiler = build(config);
    let rebuiltEntry = false;
    let foundEntry = false;
    cachedCompiler.hooks.thisCompilation.tap('VerifyCache', (compilation) => {
      compilation.hooks.buildModule.tap('VerifyCache', (mod) => {
        if (mod.nameForCondition()?.endsWith('/entry.js')) rebuiltEntry = true;
      });
      compilation.hooks.finishModules.tap('VerifyCache', (mods) => {
        foundEntry = [...mods].some((mod) =>
          mod.nameForCondition()?.endsWith('/entry.js'),
        );
      });
    });
    await runCompiler(cachedCompiler);
    if (!foundEntry || rebuiltEntry)
      throw new Error(
        `Filesystem cache was not reused: ${JSON.stringify({ foundEntry, rebuiltEntry })}`,
      );
    const cachedManifest = JSON.parse(
      fs.readFileSync(file('dist/mf-manifest.json'), 'utf8'),
    );
    if (
      cachedManifest.exposes.find((entry) => entry.path === './App')
        ?.servicePath !== 'render/App'
    )
      throw new Error('Cached Service metadata was lost');
    await closeCompiler(cachedCompiler);
  }
  fs.writeFileSync(file('revisions.json'), JSON.stringify(revisions));
}
