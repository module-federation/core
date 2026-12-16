// Builds with the real, ESM-only @rspack/core and the built wrapper in a plain Node process.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FIXTURE = path.dirname(fileURLToPath(import.meta.url));
const { ModuleFederationPlugin } = createRequire(import.meta.url)(
  '../../dist/index.js',
);

const separateModuleClasses = {
  apply(compiler) {
    Object.defineProperty(compiler, 'webpack', {
      value: {
        ...compiler.webpack,
        NormalModule: class NormalModule {},
        ExternalModule: class ExternalModule {},
      },
    });
  },
};

const withoutVirtualModules = {
  apply(compiler) {
    const core = compiler.webpack;
    const value = {
      ...core,
      experiments: { ...core.experiments, VirtualModulesPlugin: undefined },
    };
    Object.defineProperty(compiler, 'rspack', { value });
    Object.defineProperty(compiler, 'webpack', { value });
  },
};

function config(
  outRoot,
  {
    out,
    target,
    mf,
    cacheDir,
    singleChunk,
    noVirtualModules,
    separateBinding,
    alias,
    ruleAlias,
    externalsPattern,
    referenceRemotes,
    provides,
    publicInstance,
    publicRoot,
    hostEntry,
  },
) {
  const isHost = Boolean(mf.remotes || referenceRemotes || hostEntry);
  return {
    mode: 'production',
    target: target === 'node' ? 'async-node' : 'web',
    context: FIXTURE,
    devtool: false,
    ...(provides && { experiments: { layers: true } }),
    entry: isHost
      ? {
          main:
            hostEntry ??
            (publicRoot
              ? './host/interop.js'
              : publicInstance
                ? './host/identity.js'
                : './host/index.js'),
        }
      : {},
    output: {
      path: path.join(outRoot, out),
      filename: '[name].js',
      clean: true,
      uniqueName: mf.name,
      publicPath: 'auto',
      ...(isHost &&
        target === 'node' && { library: { type: 'commonjs-module' } }),
    },
    resolve: {
      alias: { 'shared-lib': path.join(FIXTURE, 'shared-lib'), ...alias },
    },
    module: {
      rules: ruleAlias
        ? [{ test: /\.m?js$/, resolve: { alias: ruleAlias } }]
        : [],
    },
    optimization: { minimize: false },
    performance: false,
    infrastructureLogging: { level: 'error' },
    cache: cacheDir
      ? {
          type: 'persistent',
          storage: { type: 'filesystem', directory: cacheDir },
        }
      : false,
    plugins: [
      ...(separateBinding ? [separateModuleClasses] : []),
      ...(noVirtualModules ? [withoutVirtualModules] : []),
      ...(singleChunk
        ? [new rspack.optimize.LimitChunkCountPlugin({ maxChunks: 1 })]
        : []),
      ...(externalsPattern
        ? [
            new rspack.ExternalsPlugin('commonjs', [
              new RegExp(externalsPattern),
            ]),
          ]
        : []),
      ...(referenceRemotes
        ? [
            new rspack.container.ContainerReferencePlugin({
              remoteType: 'script',
              remotes: referenceRemotes,
            }),
          ]
        : []),
      ...(provides
        ? [
            new rspack.sharing.ProvideSharedPlugin({
              enhanced: true,
              provides,
            }),
          ]
        : []),
      new ModuleFederationPlugin({
        dts: false,
        manifest: false,
        ...mf,
        experiments: {
          ...mf.experiments,
          optimization: { target, ...mf.experiments?.optimization },
        },
      }),
    ],
  };
}

function summarize(stats) {
  const { chunkGraph, chunks } = stats.compilation;
  const modules = new Set();
  const bootstrapRequests = new Set();
  for (const chunk of chunks) {
    for (const module of chunkGraph.getChunkModulesIterable(chunk)) {
      for (const inner of [module, ...(module.modules ?? [])]) {
        const name = inner.nameForCondition?.();
        if (name) {
          const resource = name.split(path.sep).join('/');
          modules.add(resource);
          if (
            resource.includes('/.federation/rspack/') &&
            typeof inner.rawRequest === 'string'
          ) {
            bootstrapRequests.add(inner.rawRequest.split(path.sep).join('/'));
          }
        }
      }
    }
  }
  const json = stats.toJson({
    all: false,
    errors: true,
    warnings: true,
    modules: true,
  });
  return {
    errors: (json.errors ?? []).map((e) => e.message),
    warnings: (json.warnings ?? []).map((w) => w.message),
    built: (json.modules ?? []).filter((m) => m.built).length,
    modules: [...modules].sort(),
    bootstrapRequests: [...bootstrapRequests].sort(),
  };
}

function runOnce(compiler) {
  return new Promise((resolve, reject) =>
    compiler.run((err, stats) => {
      if (err) return reject(err);
      const result = stats.stats
        ? stats.stats.map(summarize)
        : [summarize(stats)];
      compiler.close(() => resolve(result));
    }),
  );
}

function watchTwice(compiler) {
  const results = [];
  return new Promise((resolve, reject) => {
    const watching = compiler.watch({}, (err, stats) => {
      if (err) return reject(err);
      results.push(summarize(stats));
      if (results.length < 2) watching.invalidate();
      else watching.close(() => resolve(results));
    });
  });
}

const { outRoot, builds, multi, watch, rspackCore } = JSON.parse(
  process.argv[2],
);
// rspackCore names another installed @rspack/core directory, such as a 1.x release.
// Resolve the package name so export-map-only compiler previews also load.
const { rspack } = rspackCore
  ? createRequire(path.join(rspackCore, 'package.json'))('@rspack/core')
  : await import('@rspack/core');
const results = [];
if (multi) {
  results.push(
    ...(await runOnce(rspack(builds.map((b) => config(outRoot, b))))),
  );
} else {
  for (const b of builds) {
    if (b.buildVersion) process.env.MF_BUILD_VERSION = b.buildVersion;
    else delete process.env.MF_BUILD_VERSION;
    const compiler = rspack(config(outRoot, b));
    results.push(...(await (watch ? watchTwice(compiler) : runOnce(compiler))));
  }
}
fs.writeSync(1, `RESULT ${JSON.stringify(results)}\n`);
