const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  normalizeWebpackPath,
} = require('@module-federation/sdk/normalize-webpack-path');

async function compile(
  webpack,
  ModuleFederationPlugin,
  context,
  options,
  fullRuntime,
) {
  const compiler = webpack({
    context,
    mode: 'development',
    devtool: false,
    target: 'async-node',
    entry: './index.js',
    output: { path: path.join(context, options.name) },
    optimization: { minimize: false },
    // An explicit runtime-root alias selects the supported full-runtime path.
    resolve: fullRuntime
      ? {
          alias: {
            '@module-federation/runtime$': require.resolve(
              '@module-federation/runtime',
              { paths: [require.resolve('@module-federation/runtime-tools')] },
            ),
          },
        }
      : undefined,
    plugins: [
      new ModuleFederationPlugin({
        remotes: {},
        dts: false,
        manifest: false,
        // Data URL entries already use strict ESM and require full extensions.
        // Disk entries must preserve their existing extensionless resolution.
        runtimePlugins: [
          options.virtualRuntimeEntry
            ? './runtime-plugin.js'
            : './runtime-plugin',
        ],
        ...options,
      }),
    ],
  });

  try {
    const stats = await new Promise((resolve, reject) => {
      compiler.run((error, stats) => {
        if (error) reject(error);
        else if (stats) resolve(stats);
        else reject(new Error('Webpack returned no stats'));
      });
    });
    assert.deepEqual(stats.toJson({ all: false, errors: true }).errors, []);
    const { compilation } = stats;
    assert.equal(
      [...compilation.modules].some((module) =>
        /webpack-bundler-runtime[\\/]dist[\\/]compose\.js$/.test(
          module.resource || '',
        ),
      ),
      !fullRuntime,
    );
    const bootstrapDependencies =
      compilation.globalEntry.includeDependencies.filter(
        (dependency) => dependency.type === 'federation runtime dependency',
      );
    assert.equal(bootstrapDependencies.length, 1);
    if (!options.virtualRuntimeEntry)
      assert.equal(
        compilation.moduleGraph.getModule(bootstrapDependencies[0]).type,
        'javascript/auto',
      );

    const runtimePlugin = [...compilation.modules].find(
      (module) => module.resource === path.join(context, 'runtime-plugin.js'),
    );
    assert.ok(runtimePlugin, 'The extensionless runtime plugin must resolve');
    assert.equal(runtimePlugin.type, 'javascript/dynamic');
  } finally {
    await new Promise((resolve, reject) => {
      compiler.close((error) => (error ? reject(error) : resolve()));
    });
  }
}

async function main() {
  const previousCwd = process.cwd();
  // Webpack resolves symlinks, including macOS's /var temporary directory.
  const context = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'mf-commonjs-runtime-')),
  );
  try {
    fs.writeFileSync(
      path.join(context, 'package.json'),
      JSON.stringify({ name: 'commonjs-runtime-fixture', type: 'commonjs' }),
    );
    fs.writeFileSync(path.join(context, 'index.js'), 'module.exports = 1;');
    fs.writeFileSync(
      path.join(context, 'runtime-plugin.js'),
      'module.exports = () => ({ name: "extensionless-runtime-plugin" });',
    );
    // TEMP_DIR is captured when enhanced is loaded, just as in a consumer app.
    process.chdir(context);
    const webpack = require(normalizeWebpackPath('webpack'));
    const {
      ModuleFederationPlugin,
    } = require('@module-federation/enhanced/webpack');
    for (const fullRuntime of [false, true]) {
      for (const virtualRuntimeEntry of [false, true]) {
        await compile(
          webpack,
          ModuleFederationPlugin,
          context,
          {
            name: `commonjs_${fullRuntime}_${virtualRuntimeEntry}`,
            virtualRuntimeEntry,
          },
          fullRuntime,
        );
      }
    }
  } finally {
    process.chdir(previousCwd);
    fs.rmSync(context, { recursive: true, force: true });
  }
  console.log(
    'CommonJS package bootstraps and extensionless runtime plugins compiled successfully',
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
