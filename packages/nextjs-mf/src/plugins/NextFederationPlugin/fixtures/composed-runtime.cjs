const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  normalizeWebpackPath,
} = require('@module-federation/sdk/normalize-webpack-path');

const webpack = require(normalizeWebpackPath('webpack'));
const NextFederationPlugin = require('@module-federation/nextjs-mf');

async function compile(name) {
  const context = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-next-composed-'));
  let compiler;

  try {
    fs.writeFileSync(path.join(context, 'index.js'), 'export default 1;');
    compiler = webpack({
      name,
      context,
      mode: 'development',
      devtool: false,
      target: name === 'server' ? 'async-node' : 'web',
      entry: './index.js',
      output: {
        path: path.join(context, '.next', name),
        publicPath: 'auto',
      },
      optimization: { minimize: false },
      plugins: [
        new NextFederationPlugin({
          name: 'next_composed',
          filename: 'static/chunks/remoteEntry.js',
          exposes: { './index': './index.js' },
          dts: false,
          manifest: false,
          extraOptions: { skipSharingNextInternals: true },
        }),
      ],
    });

    const stats = await new Promise((resolve, reject) => {
      compiler.run((error, stats) => {
        if (error) reject(error);
        else if (stats) resolve(stats);
        else reject(new Error('Webpack returned no stats'));
      });
    });
    assert.deepEqual(stats.toJson({ all: false, errors: true }).errors, []);
    const runtimePlugins = [...stats.compilation.modules]
      .map((module) => module.resource)
      .filter((resource) =>
        /runtimePlugin\.(m?js)\?runtimePlugin$/.test(resource || ''),
      );
    assert.equal(runtimePlugins.length, name === 'server' ? 2 : 1);
    for (const resource of runtimePlugins)
      assert.match(resource, /runtimePlugin\.mjs\?runtimePlugin$/);
  } finally {
    try {
      if (compiler)
        await new Promise((resolve, reject) => {
          compiler.close((error) => (error ? reject(error) : resolve()));
        });
    } finally {
      fs.rmSync(context, { recursive: true, force: true });
    }
  }
}

async function main() {
  process.env.NEXT_PRIVATE_LOCAL_WEBPACK = 'true';
  await compile('server');
  await compile('client');
  console.log('Composed Next server and client runtimes compiled successfully');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
