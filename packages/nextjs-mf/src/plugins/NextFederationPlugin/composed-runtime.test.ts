import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Stats } from 'webpack';
import { normalizeWebpackPath } from '@module-federation/sdk/normalize-webpack-path';

const webpack = require(
  normalizeWebpackPath('webpack'),
) as typeof import('webpack');
// Exercise the same built CommonJS wrapper that next.config.js loads.
const NextFederationPlugin =
  require('@module-federation/nextjs-mf') as typeof import('./index').default;

jest.setTimeout(60000);

describe('CommonJS NextFederationPlugin with a composed runtime', () => {
  let context: string;
  let previousLocalWebpack: string | undefined;
  let previousWebpackPath: string | undefined;

  beforeEach(() => {
    context = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-next-composed-'));
    fs.writeFileSync(path.join(context, 'index.js'), 'export default 1;');
    previousLocalWebpack = process.env['NEXT_PRIVATE_LOCAL_WEBPACK'];
    previousWebpackPath = process.env['FEDERATION_WEBPACK_PATH'];
    process.env['NEXT_PRIVATE_LOCAL_WEBPACK'] = 'true';
  });

  afterEach(() => {
    fs.rmSync(context, { recursive: true, force: true });
    if (previousLocalWebpack === undefined)
      delete process.env['NEXT_PRIVATE_LOCAL_WEBPACK'];
    else process.env['NEXT_PRIVATE_LOCAL_WEBPACK'] = previousLocalWebpack;
    if (previousWebpackPath === undefined)
      delete process.env['FEDERATION_WEBPACK_PATH'];
    else process.env['FEDERATION_WEBPACK_PATH'] = previousWebpackPath;
  });

  it.each(['server', 'client'] as const)(
    'injects ESM runtime plugins into the %s compiler without duplicating the runtime',
    async (name) => {
      const compiler = webpack({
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

      try {
        const stats = await new Promise<Stats>((resolve, reject) => {
          compiler.run((error, stats) => {
            if (error) reject(error);
            else if (stats) resolve(stats);
            else reject(new Error('Webpack returned no stats'));
          });
        });
        expect(stats.toJson({ all: false, errors: true }).errors).toEqual([]);
        const runtimePlugins = [...stats.compilation.modules]
          .map((module) => (module as { resource?: string }).resource)
          .filter((resource) =>
            /runtimePlugin\.(m?js)\?runtimePlugin$/.test(resource || ''),
          );
        expect(runtimePlugins).toHaveLength(name === 'server' ? 2 : 1);
        for (const resource of runtimePlugins)
          expect(resource).toMatch(/runtimePlugin\.mjs\?runtimePlugin$/);
      } finally {
        await new Promise<void>((resolve, reject) => {
          compiler.close((error) => (error ? reject(error) : resolve()));
        });
      }
    },
  );
});
