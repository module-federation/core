import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';

const require = createRequire(import.meta.url);

export const PROFILES = {
  default: { remote: true, shared: true, snapshot: true, exposes: true },
  'all-off': { remote: false, shared: false, snapshot: false, exposes: false },
  'remotes-only': {
    remote: true,
    shared: false,
    snapshot: false,
    exposes: false,
  },
  'shared-only': {
    remote: false,
    shared: true,
    snapshot: false,
    exposes: false,
  },
  'exposes-only': {
    remote: false,
    shared: false,
    snapshot: false,
    exposes: true,
  },
};

const PARTS = {
  remote: /runtime-core\/dist\/remote\/(?!disabled\.)/,
  shared: /runtime-core\/dist\/(shared\/(?!disabled\.)|utils\/share\.)/,
  snapshot:
    /runtime-core\/dist\/plugins\/(snapshot\/(index|capability)\.|generate-preload-assets\.)/,
  node: /runtime-core\/dist\/platform\/(node|universal)\.|sdk\/dist\/node\./,
  fullRoot:
    /(?:runtime|runtime-core|webpack-bundler-runtime)\/dist\/index\.(?:c?js|mjs)$/,
  bootstrap:
    /\/\.federation\/(?:entry\.[^/]+\.[cm]?js|rspack\/[^/]+\.[cm]?js)$/,
  composition: /webpack-bundler-runtime\/dist\/compose\.[cm]?js$/,
};

export function assertCompositionGraph(modules, profile, target, bundler) {
  const found = Object.fromEntries(
    Object.entries(PARTS).map(([part, pattern]) => [
      part,
      modules.some((name) => pattern.test(name.replaceAll('\\', '/'))),
    ]),
  );
  assert.equal(
    found.bootstrap,
    true,
    'generated composition bootstrap is missing',
  );
  assert.equal(found.composition, true, 'composed runtime entry is missing');
  assert.equal(
    found.fullRoot,
    false,
    'composition imports a full runtime root',
  );
  for (const part of ['remote', 'shared', 'snapshot']) {
    assert.equal(
      found[part],
      profile[part],
      `${part} capability graph mismatch`,
    );
  }
  assert.equal(
    found.node,
    target !== 'web' && (profile.remote || profile.shared),
    'Node evaluator graph mismatch',
  );
  for (const [adapter, expected] of Object.entries({
    remotes: profile.remote,
    consumes: profile.shared,
    container: profile.exposes,
    'share-scope':
      bundler === 'rspack' ||
      profile.remote ||
      profile.shared ||
      profile.exposes,
  })) {
    const suffix = `/webpack-bundler-runtime/dist/adapters/${adapter}.js`;
    const present = modules.some((name) =>
      name.replaceAll('\\', '/').endsWith(suffix),
    );
    assert.equal(present, expected, `${adapter} adapter graph mismatch`);
  }
  return found;
}

export function assetMetrics(assets) {
  const files = assets
    .filter(({ name }) => /\.[cm]?js$/.test(name))
    .map(({ name, source }) => {
      const content = Buffer.isBuffer(source) ? source : Buffer.from(source);
      return {
        name,
        bytes: content.length,
        gzip: gzipSync(content, { level: 9 }).length,
      };
    });
  assert.ok(files.length, 'runtime scenario emitted no JavaScript');
  return {
    files,
    bytes: files.reduce((sum, file) => sum + file.bytes, 0),
    gzip: files.reduce((sum, file) => sum + file.gzip, 0),
  };
}

function manifest(packagesDir, name) {
  return JSON.parse(
    fs.readFileSync(path.join(packagesDir, name, 'package.json'), 'utf8'),
  );
}

export function supportsCompositionOption(schema) {
  return (
    Object.hasOwn(
      schema.properties?.experiments?.properties ?? {},
      'composedRuntime',
    ) ||
    Object.values(schema.definitions ?? {}).some((definition) =>
      Object.hasOwn(definition.properties ?? {}, 'composedRuntime'),
    )
  );
}

function compositionSupport(packagesDir, bundler) {
  const runtime = manifest(packagesDir, 'runtime');
  const bundlerRuntime = manifest(packagesDir, 'webpack-bundler-runtime');
  const integration =
    bundler === 'webpack'
      ? 'enhanced/dist/src/lib/container/runtime/FederationCompositionPlugin.js'
      : 'rspack/dist/ComposedRuntimePlugin.js';
  if (
    !runtime.exports?.['./compose'] ||
    !bundlerRuntime.exports?.['./compose'] ||
    !fs.existsSync(path.join(packagesDir, integration))
  ) {
    return {
      available: false,
      reason: 'this revision predates the composed compiler integration',
    };
  }
  const schema = JSON.parse(
    fs.readFileSync(
      path.join(
        packagesDir,
        'enhanced/src/schemas/container/ModuleFederationPlugin.json',
      ),
      'utf8',
    ),
  );
  return { available: true, optIn: supportsCompositionOption(schema) };
}

function graphModules(compilation) {
  const names = new Set();
  const visit = (module) => {
    const name = module.nameForCondition?.();
    if (name) names.add(name.replaceAll('\\', '/'));
    for (const child of module.modules ?? []) visit(child);
  };
  for (const module of compilation.modules) visit(module);
  return [...names].sort();
}

// Compiler sizes describe module sources before minification. Keep them and
// their import reasons for diagnosis without treating them as emitted bytes.
export function moduleAttribution(stats, roots = []) {
  const replacements = roots
    .map(([directory, label]) => [directory.replaceAll('\\', '/'), label])
    .sort(([a], [b]) => b.length - a.length);
  const normalize = (value) => {
    if (typeof value !== 'string') return value;
    let result = value.replaceAll('\\', '/');
    for (const [directory, label] of replacements)
      result = result.replaceAll(directory, label);
    return result;
  };
  const chunks = new Map(
    (stats.chunks ?? []).map((chunk) => [
      chunk.id,
      (chunk.files ?? []).filter((file) => /\.[cm]?js$/.test(file)),
    ]),
  );
  const reasons = (module) =>
    (module.reasons ?? []).map((reason) => ({
      module: normalize(reason.moduleIdentifier),
      request: normalize(reason.userRequest),
      type: reason.type,
      active: reason.active,
      loc: reason.loc,
    }));
  const unique = (values) => [
    ...new Map(values.map((value) => [JSON.stringify(value), value])).values(),
  ];
  const details = new Map();
  const visit = (module, inheritedChunks = [], containers = []) => {
    const chunkIds = module.chunks?.length ? module.chunks : inheritedChunks;
    if (module.modules?.length) {
      // Concatenated containers include their children's sizes. Record leaves
      // once, preserving their containers' incoming edges and emitted chunks.
      const parents = module.identifier
        ? [
            ...containers,
            {
              identifier: normalize(module.identifier),
              reasons: reasons(module),
            },
          ]
        : containers;
      for (const child of module.modules) visit(child, chunkIds, parents);
      return;
    }
    if (!module.identifier) return;
    const identifier = normalize(module.identifier);
    const previous = details.get(identifier);
    details.set(identifier, {
      identifier,
      name: normalize(module.name),
      moduleType: module.moduleType,
      sourceBytes: module.size,
      assets: [
        ...new Set([
          ...(previous?.assets ?? []),
          ...chunkIds.flatMap((id) => chunks.get(id) ?? []),
        ]),
      ].sort(),
      usedExports: module.usedExports,
      providedExports: module.providedExports,
      optimizationBailout: (module.optimizationBailout ?? []).map(normalize),
      reasons: unique([...(previous?.reasons ?? []), ...reasons(module)]),
      containers: unique([...(previous?.containers ?? []), ...containers]),
    });
  };
  for (const module of stats.modules ?? []) visit(module);
  return [...details.values()].sort((a, b) =>
    a.identifier.localeCompare(b.identifier),
  );
}

async function build(compile, config, packagesDir) {
  const compiler = compile(config);
  return new Promise((resolve, reject) => {
    compiler.run((error, stats) => {
      let result;
      try {
        if (error) throw error;
        assert.ok(stats, 'compiler returned no stats');
        if (stats.hasErrors())
          throw new Error(
            stats.toString({ all: false, errors: true, errorDetails: true }),
          );
        result = {
          ...assetMetrics(
            stats.compilation
              .getAssets()
              .filter(({ name }) => /\.[cm]?js$/.test(name))
              .map(({ name }) => ({
                name,
                source: fs.readFileSync(path.join(config.output.path, name)),
              })),
          ),
          modules: graphModules(stats.compilation),
          moduleDetails: moduleAttribution(
            stats.toJson({
              all: false,
              modules: true,
              nestedModules: true,
              dependentModules: true,
              orphanModules: true,
              runtimeModules: true,
              reasons: true,
              usedExports: true,
              providedExports: true,
              optimizationBailout: true,
              chunks: true,
              ids: true,
              modulesSpace: Infinity,
              nestedModulesSpace: Infinity,
            }),
            [
              [config.context, '<fixture>'],
              [path.dirname(packagesDir), '<workspace>'],
              [path.resolve(import.meta.dirname, '..'), '<tooling>'],
            ],
          ),
          warnings: (
            stats.toJson({ all: false, warnings: true }).warnings ?? []
          ).map((warning) => warning.message),
        };
      } catch (failure) {
        error = failure;
      }
      compiler.close((closeError) => {
        if (error || closeError) reject(error || closeError);
        else resolve(result);
      });
    });
  });
}

function createFixture(directory, profile) {
  fs.mkdirSync(path.join(directory, 'node_modules/size-shared'), {
    recursive: true,
  });
  fs.writeFileSync(
    path.join(directory, 'package.json'),
    JSON.stringify({
      name: 'mf-size-fixture',
      private: true,
      version: '1.0.0',
    }),
  );
  fs.writeFileSync(
    path.join(directory, 'node_modules/size-shared/package.json'),
    JSON.stringify({
      name: 'size-shared',
      version: '1.0.0',
      main: './index.js',
    }),
  );
  fs.writeFileSync(
    path.join(directory, 'node_modules/size-shared/index.js'),
    'module.exports = 42;\n',
  );
  fs.writeFileSync(
    path.join(directory, 'exposed.js'),
    'module.exports = 42;\n',
  );
  fs.writeFileSync(
    path.join(directory, 'index.js'),
    [
      'export async function runSizeFixture() {',
      profile.shared
        ? 'const shared = await import("size-shared"); return shared.default;'
        : 'return 42;',
      '}',
      ...(profile.remote
        ? ['export const loadRemoteFixture = () => import("sizeRemote/value");']
        : []),
    ].join('\n'),
  );
}

export async function measureRuntimeProfiles(
  packagesDir,
  { fullOnly = false } = {},
) {
  packagesDir = path.resolve(packagesDir);
  const runtime = manifest(packagesDir, 'runtime');
  const runtimeRoot = path.resolve(
    packagesDir,
    'runtime',
    runtime.module || runtime.main,
  );
  const esmAliases = Object.fromEntries(
    ['webpack-bundler-runtime', 'runtime', 'runtime-core'].map((name) => {
      const { main, module } = manifest(packagesDir, name);
      return [
        path.resolve(packagesDir, name, main) + '$',
        path.resolve(packagesDir, name, module || main),
      ];
    }),
  );
  const toolsRequire = createRequire(
    path.join(packagesDir, 'runtime-tools/package.json'),
  );
  const implementation = toolsRequire.resolve(
    '@module-federation/runtime-tools/bundler',
  );
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-runtime-size-'));
  const rows = [];
  const unavailable = [];
  const previousBuildVersion = process.env.MF_BUILD_VERSION;
  process.env.MF_BUILD_VERSION = 'runtime-size-fixture';
  try {
    for (const bundler of ['webpack', 'rspack']) {
      const compile =
        bundler === 'webpack'
          ? require('webpack')
          : (await import('@rspack/core')).rspack;
      const buildProfile = (config) => build(compile, config, packagesDir);
      const pluginEntry = path.join(
        packagesDir,
        bundler === 'webpack'
          ? 'enhanced/dist/src/index.js'
          : 'rspack/dist/index.js',
      );
      const { ModuleFederationPlugin } = require(pluginEntry);
      const support = compositionSupport(packagesDir, bundler);
      if (!support.available)
        unavailable.push({ bundler, reason: support.reason });
      const cases = [
        { mode: 'full', preset: 'default', profile: PROFILES.default },
        ...(support.available && !fullOnly
          ? [
              {
                mode: 'full-esm',
                preset: 'default',
                profile: PROFILES.default,
              },
              ...Object.entries(PROFILES).map(([preset, profile]) => ({
                mode: 'composed',
                preset,
                profile,
              })),
            ]
          : []),
      ];
      for (const { mode, preset, profile } of cases) {
        for (const target of ['web', 'node', 'universal']) {
          for (const variant of ['production', 'structural']) {
            const key = [bundler, target, mode, preset, variant].join('/');
            const directory = path.join(temp, key);
            createFixture(directory, profile);
            const output = path.join(directory, 'dist');
            const experiments = {
              optimization: {
                ...(target === 'universal' ? {} : { target }),
                disableRemote: !profile.remote,
                disableShared: !profile.shared,
                disableSnapshot: !profile.snapshot,
              },
              ...(mode !== 'full' && support.optIn
                ? { composedRuntime: mode === 'composed' }
                : {}),
            };
            const result = await buildProfile({
              mode: variant === 'production' ? 'production' : 'none',
              context: directory,
              target: target === 'node' ? 'async-node' : 'web',
              entry: './index.js',
              devtool: false,
              cache: false,
              infrastructureLogging: { level: 'error' },
              performance: false,
              output: {
                path: output,
                filename: 'main.js',
                chunkFilename: '[name].js',
                uniqueName: 'runtime_size_fixture',
                publicPath: '/',
                library: { type: 'commonjs-module' },
                clean: true,
              },
              resolve: {
                ...(mode !== 'composed'
                  ? {
                      alias: {
                        '@module-federation/runtime$': runtimeRoot,
                        ...(mode === 'full-esm' ? esmAliases : {}),
                      },
                    }
                  : {}),
              },
              optimization: {
                minimize: variant === 'production',
                moduleIds: variant === 'production' ? 'deterministic' : 'named',
                chunkIds: variant === 'production' ? 'deterministic' : 'named',
                ...(variant === 'structural'
                  ? {
                      usedExports: false,
                      sideEffects: false,
                      concatenateModules: false,
                      mangleExports: false,
                    }
                  : {}),
              },
              plugins: [
                new ModuleFederationPlugin({
                  name: 'runtime_size_fixture',
                  filename: 'remoteEntry.js',
                  implementation,
                  library: {
                    type: target === 'node' ? 'commonjs-module' : 'var',
                    name: 'runtime_size_fixture',
                  },
                  remoteType: 'script',
                  dts: false,
                  manifest: false,
                  shareStrategy: 'loaded-first',
                  experiments,
                  ...(profile.remote
                    ? {
                        remotes: {
                          sizeRemote:
                            'sizeRemote@http://127.0.0.1:3001/remoteEntry.js',
                        },
                      }
                    : {}),
                  ...(profile.shared
                    ? {
                        shared: {
                          'size-shared': {
                            singleton: true,
                            requiredVersion: '1.0.0',
                            version: '1.0.0',
                          },
                        },
                      }
                    : {}),
                  ...(profile.exposes
                    ? { exposes: { './value': './exposed.js' } }
                    : {}),
                }),
              ],
            });
            const bootstraps = result.modules.filter((name) =>
              PARTS.bootstrap.test(name),
            );
            const composedEntries = result.modules.filter((name) =>
              PARTS.composition.test(name),
            );
            if (mode === 'composed') {
              assert.equal(
                bootstraps.length,
                1,
                `${key}: expected one generated bootstrap`,
              );
              assert.equal(
                composedEntries.length,
                1,
                `${key}: expected one generated bootstrap`,
              );
              assert.equal(
                result.warnings.length,
                0,
                `${key}: unexpected compiler warning: ${result.warnings.join('\n')}`,
              );
              if (variant === 'structural')
                result.graph = assertCompositionGraph(
                  result.modules,
                  profile,
                  target,
                  bundler,
                );
            } else {
              if (mode === 'full-esm') {
                assert.deepEqual(
                  result.modules.filter((name) =>
                    /\/(?:runtime|runtime-core|webpack-bundler-runtime)\/dist\/.*\.cjs$/.test(
                      name,
                    ),
                  ),
                  [],
                  `${key}: expected ESM throughout the runtime family`,
                );
              }
              assert.equal(
                composedEntries.length,
                0,
                `${key}: full control unexpectedly composed`,
              );
              assert.ok(
                result.modules.some((name) => PARTS.fullRoot.test(name)),
                `${key}: full control has no legacy root`,
              );
            }
            if (target === 'node') {
              const code =
                'Promise.resolve(require(process.argv[1]).runSizeFixture()).then(value=>{if(value!==42)throw Error("unexpected fixture result "+value)},error=>{console.error(error);process.exitCode=1})';
              execFileSync(
                process.execPath,
                ['-e', code, path.join(output, 'main.js')],
                { timeout: 30_000, stdio: 'pipe' },
              );
            }
            rows.push({
              key,
              bundler,
              target,
              mode,
              preset,
              variant,
              ...result,
            });
            process.stdout.write(
              `[runtime-size] ${key}: ${result.bytes} B, ${result.gzip} B gzip, ${result.modules.length} modules\n`,
            );
          }
        }
      }
    }
    return {
      revision: execFileSync('git', ['-C', packagesDir, 'rev-parse', 'HEAD'], {
        encoding: 'utf8',
      }).trim(),
      compilerVersions: {
        webpack: require('webpack/package.json').version,
        rspack: require('@rspack/core/package.json').version,
      },
      rows,
      unavailable,
    };
  } finally {
    if (previousBuildVersion === undefined) delete process.env.MF_BUILD_VERSION;
    else process.env.MF_BUILD_VERSION = previousBuildVersion;
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

export function formatRuntimeProfiles(base, current) {
  if (!current?.rows?.length) return [];
  const before = new Map((base?.rows ?? []).map((row) => [row.key, row]));
  const delta = (now, previous) =>
    typeof previous === 'number'
      ? `${now >= previous ? '+' : ''}${now - previous} B`
      : 'new';
  const lines = [
    '### Runtime consumer profiles',
    '',
    `Current: \`${current.revision}\`; base: \`${base?.revision ?? 'unavailable'}\`. Compiler versions are held constant across the comparison.`,
    '',
    'These builds bundle runtime dependencies and sum every emitted JavaScript asset. Gzip is measured per asset, then summed. The full control uses the public runtime alias. The full-esm control resolves the same runtime roots to ESM and rejects CommonJS runtime modules. Composed rows use the compiler-generated bootstrap. Universal rows omit optimization.target and use a web compiler target. Node rows use async-node and also execute the shared-value fixture. Production IDs and the build version are fixed; content hashes can still introduce small gzip differences.',
    '',
    '| Bundler | Target | Mode / preset | Production JS | Gzip | Base delta | Versus full default |',
    '| --- | --- | --- | ---: | ---: | ---: | ---: |',
  ];
  for (const row of current.rows.filter(
    (row) => row.variant === 'production',
  )) {
    const full = current.rows.find(
      (candidate) =>
        candidate.key ===
        `${row.bundler}/${row.target}/full/default/production`,
    );
    lines.push(
      `| ${row.bundler} | ${row.target} | ${row.mode} / ${row.preset} | ${row.bytes} B | ${row.gzip} B | ${delta(row.gzip, before.get(row.key)?.gzip)} | ${full ? delta(row.gzip, full.gzip) : 'unavailable'} |`,
    );
  }
  lines.push(
    '',
    '### Composition graph with optimizations disabled',
    '',
    '| Bundler | Target | Preset | All JS | Modules | Exclusion |',
    '| --- | --- | --- | ---: | ---: | --- |',
  );
  for (const row of current.rows.filter(
    (row) => row.variant === 'structural' && row.mode === 'composed',
  )) {
    lines.push(
      `| ${row.bundler} | ${row.target} | ${row.preset} | ${row.bytes} B | ${row.modules.length} | passed |`,
    );
  }
  lines.push(
    '',
    'The structural builds disable minification, used-export analysis, side-effect pruning and module concatenation. Assertions check selected capability implementations, excluded full roots, the Node evaluator boundary, and the generated bootstrap. Omitting snapshot removes its automatic plugins; remote loading still retains its snapshot service.',
    '',
  );
  for (const item of base?.unavailable ?? [])
    lines.push(
      `Base ${item.bundler}: ${item.reason}; absent composition measurements are not treated as zero bytes.`,
    );
  for (const item of current.unavailable ?? [])
    lines.push(`Current ${item.bundler}: ${item.reason}.`);
  return lines;
}

export function formatRuntimeModuleAttribution(base, current) {
  const measured = (current?.rows ?? []).filter(
    (row) =>
      row.mode === 'full' &&
      row.variant === 'production' &&
      row.moduleDetails?.length,
  );
  if (!measured.length) return [];
  const lines = [
    '### Full-runtime module attribution',
    '',
    `Current: \`${current.revision}\`; baseline: \`${base?.revision ?? 'unavailable'}\`.`,
    '',
    'Module sizes below are compiler-reported source estimates before minification. They cannot be added up to attribute production or gzip bytes: export elimination, concatenation, shared wrappers, runtime code and copies across chunks affect emitted assets. The acceptance budget still uses every emitted production JavaScript asset. The JSON reports retain every module, emitted asset membership, import reason, used/provided exports and optimization bailout, including modules absent from output. Concatenated parents are excluded from the source totals to avoid counting their children twice.',
    '',
  ];
  const code = (value) =>
    '`' + String(value).replaceAll('|', '\\|').replaceAll('`', '\\`') + '`';
  for (const row of measured) {
    const previous = base?.rows?.find((candidate) => candidate.key === row.key);
    const hasBaseline = Array.isArray(previous?.moduleDetails);
    const emitted = (details) =>
      new Map(
        (details ?? [])
          .filter(
            (module) =>
              module.assets.length && Number.isFinite(module.sourceBytes),
          )
          .map((module) => [module.identifier, module]),
      );
    const before = emitted(previous?.moduleDetails);
    const after = emitted(row.moduleDetails);
    const changes = [...new Set([...before.keys(), ...after.keys()])]
      .map((identifier) => ({
        module: after.get(identifier) ?? before.get(identifier),
        bytes: after.get(identifier)?.sourceBytes ?? 0,
        delta: hasBaseline
          ? (after.get(identifier)?.sourceBytes ?? 0) -
            (before.get(identifier)?.sourceBytes ?? 0)
          : undefined,
        removed: !after.has(identifier),
      }))
      .sort(
        (a, b) =>
          Math.abs(b.delta ?? b.bytes) - Math.abs(a.delta ?? a.bytes) ||
          b.bytes - a.bytes,
      );
    lines.push(
      `#### ${row.bundler} / ${row.target}`,
      '',
      'Largest source-estimate changes among emitted modules; unchanged entries are ordered by size.',
      '',
      '| Module | Source estimate | Change | Emitted in | Active import reasons |',
      '| --- | ---: | ---: | --- | --- |',
    );
    for (const { module, bytes, delta, removed } of changes.slice(0, 12)) {
      const reasons = (module.reasons ?? [])
        .filter((reason) => reason.active !== false)
        .slice(0, 2)
        .map((reason) =>
          [reason.module, reason.type, reason.request]
            .filter(Boolean)
            .map(code)
            .join(' '),
        )
        .join('; ');
      lines.push(
        `| ${code(module.identifier)}${removed ? ' (removed)' : ''} | ${bytes} B | ${delta === undefined ? 'unavailable' : `${delta >= 0 ? '+' : ''}${delta} B`} | ${removed ? 'none' : module.assets.map(code).join(', ')} | ${reasons || 'no import reason recorded'} |`,
      );
    }
    lines.push('');
  }
  return lines;
}

// The RFC's legacy-path targets apply to production consumer output. Package
// root measurements externalize dependencies and are reported separately.
export function compareRuntimeBudget(base, current) {
  assert.deepEqual(
    current?.compilerVersions,
    base?.compilerVersions,
    'runtime budget comparisons require the same compiler versions',
  );
  const rows = [];
  const composed = [];
  for (const [bundler, percent] of [
    ['webpack', 1],
    ['rspack', 3],
  ]) {
    for (const target of ['web', 'node', 'universal']) {
      const key = `${bundler}/${target}/full/default/production`;
      const before = base?.rows?.find((row) => row.key === key);
      const after = current?.rows?.find((row) => row.key === key);
      assert.ok(before && after, `runtime budget is missing ${key}`);
      for (const metric of ['bytes', 'gzip']) {
        assert.ok(
          Number.isSafeInteger(before[metric]) &&
            before[metric] > 0 &&
            Number.isSafeInteger(after[metric]) &&
            after[metric] > 0,
          `${key}: invalid ${metric} measurement`,
        );
      }
      const candidate = current.rows.find(
        (row) => row.key === `${bundler}/${target}/composed/default/production`,
      );
      if (candidate) {
        composed.push({
          bundler,
          target,
          baseBytes: before.bytes,
          bytes: candidate.bytes,
          baseGzip: before.gzip,
          gzip: candidate.gzip,
        });
      }
      const limit = Math.floor(before.bytes * (1 + percent / 100));
      rows.push({
        key,
        bundler,
        target,
        percent,
        limit,
        baseBytes: before.bytes,
        bytes: after.bytes,
        baseGzip: before.gzip,
        gzip: after.gzip,
        passed: after.bytes <= limit,
      });
    }
  }
  return {
    baselineRevision: base.revision,
    revision: current.revision,
    compilerVersions: current.compilerVersions,
    metric: 'sum of emitted production JavaScript bytes',
    composed,
    passed: rows.every((row) => row.passed),
    rows,
  };
}

export function formatRuntimeBudget(budget) {
  const change = (after, before) =>
    `${after >= before ? '+' : ''}${((after / before - 1) * 100).toFixed(2)}%`;
  return [
    '### Full-runtime budget against main',
    '',
    `Baseline: \`${budget.baselineRevision}\`; current: \`${budget.revision}\`. The same default consumer workload and compiler versions are used on both revisions.`,
    '',
    'The RFC legacy-path limits are 1% for Webpack and 3% for Rspack, applied to the sum of emitted production JavaScript bytes. Gzip transfer size is shown separately. Composed presets do not offset a full-runtime regression. These checks cover the default workload on web, Node and universal targets.',
    '',
    '| Bundler | Target | Main JS | Current JS | JS change | Main gzip | Current gzip | Gzip change | JS budget |',
    '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |',
    ...budget.rows.map(
      (row) =>
        `| ${row.bundler} | ${row.target} | ${row.baseBytes} B | ${row.bytes} B | ${change(row.bytes, row.baseBytes)} | ${row.baseGzip} B | ${row.gzip} B | ${change(row.gzip, row.baseGzip)} | ${row.passed ? 'passed' : 'exceeded'} (${row.percent}%) |`,
    ),
    '',
    ...(budget.composed?.length
      ? [
          '### Composed default compared with the full runtime on main',
          '',
          'These measurements show the effect of changing the default. The RFC limits above apply to the full runtime.',
          '',
          '| Bundler | Target | Main JS | Composed JS | JS change | Main gzip | Composed gzip | Gzip change |',
          '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |',
          ...budget.composed.map(
            (row) =>
              `| ${row.bundler} | ${row.target} | ${row.baseBytes} B | ${row.bytes} B | ${change(row.bytes, row.baseBytes)} | ${row.baseGzip} B | ${row.gzip} B | ${change(row.gzip, row.baseGzip)} |`,
          ),
        ]
      : []),
    '',
  ];
}
