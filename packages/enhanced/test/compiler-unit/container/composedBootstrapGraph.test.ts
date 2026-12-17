import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { resolveRuntimeFamily } from '@module-federation/managers';
import { normalizeWebpackPath } from '@module-federation/sdk/normalize-webpack-path';

const webpack = require(
  normalizeWebpackPath('webpack'),
) as typeof import('webpack');
const { default: ModuleFederationPlugin } = createRequire(__filename)(
  '../../../dist/src/lib/container/ModuleFederationPlugin',
) as typeof import('../../../src/lib/container/ModuleFederationPlugin');

const { members } = resolveRuntimeFamily(__dirname);
const bundlerRoot = members['@module-federation/webpack-bundler-runtime']!.root;
const remotesAdapter = path.join(bundlerRoot, 'dist/adapters/remotes.js');

async function compile(alias: Record<string, string | false> = {}) {
  const context = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-bootstrap-graph-'));
  try {
    fs.writeFileSync(path.join(context, 'index.js'), 'export default 1;');
    return await new Promise<string[]>((resolve, reject) => {
      webpack(
        {
          context,
          entry: './index.js',
          mode: 'production',
          target: 'async-node',
          output: { path: path.join(context, 'dist') },
          resolve: { alias },
          optimization: { minimize: false },
          plugins: [
            new ModuleFederationPlugin({
              name: 'bootstrap_graph',
              experiments: { composedRuntime: true },
              remotes: { remote: 'remote@http://localhost/remoteEntry.js' },
              dts: false,
              manifest: false,
            }),
          ],
        },
        (error, stats) => {
          if (error) return reject(error);
          resolve(
            (stats!.toJson({ all: false, errors: true }).errors ?? []).map(
              ({ message }) => message,
            ),
          );
        },
      );
    });
  } finally {
    fs.rmSync(context, { recursive: true, force: true });
  }
}

describe('composed bootstrap graph', () => {
  it('builds a bootstrap with the selected imports', async () => {
    expect(await compile()).toEqual([]);
  });

  it('rejects an ignored adapter import', async () => {
    const errors = await compile({ [remotesAdapter]: false });
    expect(errors).toContainEqual(
      expect.stringContaining(
        'bootstrap import "@module-federation/webpack-bundler-runtime/adapters/remotes" did not resolve',
      ),
    );
  });

  it('rejects an adapter replaced by a file in the same runtime package', async () => {
    const errors = await compile({
      [remotesAdapter]: path.join(bundlerRoot, 'dist/remotes.js'),
    });
    expect(errors).toContainEqual(
      expect.stringContaining(
        'bootstrap import "@module-federation/webpack-bundler-runtime/adapters/remotes" did not resolve',
      ),
    );
  });
});
