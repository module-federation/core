import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';

import type { Compiler, ModuleFederationPluginOptions } from '@rspack/core';
import { describe, expect, it, rs } from '@rstest/core';

import { createCompilerModuleFederationPlugin } from './compilerFederation';

const runNode = promisify(execFile);
const adapterRequire = createRequire(import.meta.url);

describe('Lynx compiler federation runtime', () => {
  it('compiles layered exposes and shares outside a workspace without a top-level runtime dependency', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'lynx-layered-consumer-'));
    try {
      const stateDirectory = join(directory, 'node_modules/ui-lib');
      await mkdir(stateDirectory, { recursive: true });
      await Promise.all([
        writeFile(
          join(directory, 'component.js'),
          'import state from "ui-lib"; export { state }; export const layer = __webpack_layer__;',
        ),
        writeFile(
          join(stateDirectory, 'package.json'),
          JSON.stringify({
            name: 'ui-lib',
            version: '1.0.0',
            main: 'index.js',
          }),
        ),
        writeFile(
          join(stateDirectory, 'index.js'),
          'module.exports = { layer: __webpack_layer__ };',
        ),
      ]);
      const realms = ['background', 'main-thread'];
      const config = {
        context: directory,
        mode: 'development',
        devtool: false,
        target: 'node',
        entry: {},
        experiments: { layers: true },
        output: {
          path: join(directory, 'dist'),
          publicPath: '',
          chunkLoading: 'require',
          chunkFormat: 'commonjs',
        },
      };
      const federation = {
        name: 'isolated_lynx_layers',
        filename: 'remoteEntry.js',
        library: { type: 'commonjs-module' },
        manifest: true,
        experiments: { asyncStartup: true },
        shareScope: realms.map((realm) => `default:${realm}`),
        exposes: Object.fromEntries(
          realms.map((realm) => [
            `./${realm}`,
            { import: './component.js', layer: realm },
          ]),
        ),
        shared: realms.map((realm) => ({
          'ui-lib': {
            singleton: true,
            layer: realm,
            issuerLayer: realm,
            shareScope: `default:${realm}`,
          },
        })),
      };
      await writeFile(
        join(directory, 'compile.json'),
        JSON.stringify({ config, federation }),
      );
      // pnpm's test launcher adds workspace dependencies to NODE_PATH. Build
      // with the shipped CJS adapter in a clean process so that path cannot
      // hide an undeclared dependency in a real consuming application.
      await runNode(
        process.execPath,
        [
          '-e',
          `
            const assert = require('node:assert/strict');
            const { createRequire } = require('node:module');
            const { join } = require('node:path');
            const [rspackPath, adapterPath, directory] = process.argv.slice(1);
            const consumerRequire = createRequire(join(directory, 'package.json'));
            assert.throws(() => consumerRequire.resolve('@module-federation/runtime-tools'), { code: 'MODULE_NOT_FOUND' });
            const { rspack } = require(rspackPath);
            const { createCompilerModuleFederationPlugin } = require(adapterPath);
            const { config, federation } = consumerRequire('./compile.json');
            const compiler = rspack({ ...config, plugins: [createCompilerModuleFederationPlugin(federation)] });
            compiler.run((error, stats) => {
              compiler.close((closeError) => {
                if (error || closeError) throw error || closeError;
                assert.deepEqual(stats.toJson({ all: false, errors: true }).errors, []);
              });
            });
          `,
          adapterRequire.resolve('@rspack/core'),
          join(
            dirname(
              adapterRequire.resolve('@module-federation/lynx/package.json'),
            ),
            'dist/compilerFederation.js',
          ),
          directory,
        ],
        { env: { ...process.env, NODE_PATH: '' } },
      );

      const manifest = JSON.parse(
        await readFile(join(directory, 'dist/mf-manifest.json'), 'utf8'),
      );
      for (const realm of realms) {
        expect(
          manifest.exposes.find(
            (expose: { path: string }) => expose.path === `./${realm}`,
          ),
        ).toMatchObject({
          layer: realm,
          requiredShared: [
            { name: 'ui-lib', layer: realm, shareScope: `default:${realm}` },
          ],
        });
        expect(manifest.shared).toContainEqual(
          expect.objectContaining({
            name: 'ui-lib',
            layer: realm,
            shareScope: `default:${realm}`,
          }),
        );
      }

      const requireFromConsumer = createRequire(
        join(directory, 'package.json'),
      );
      const container = requireFromConsumer(
        join(directory, 'dist/remoteEntry.js'),
      );
      await container.init({});
      const background = (await container.get('./background'))();
      const mainThread = (await container.get('./main-thread'))();
      expect(background.layer).toBe('background');
      expect(mainThread.layer).toBe('main-thread');
      expect(background.state.layer).toBe('background');
      expect(mainThread.state.layer).toBe('main-thread');
      expect(background.state).not.toBe(mainThread.state);
      expect((await container.get('./background'))().state).toBe(
        background.state,
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }, 30_000);

  it('preserves an explicitly selected runtime implementation', () => {
    const options = {
      name: 'custom_runtime',
      implementation: '/custom/runtime-tools.js',
    };
    const apply = rs.fn();
    const constructor = rs.fn();
    const compiler = {
      webpack: {
        container: {
          ModuleFederationPlugin: class {
            constructor(options: ModuleFederationPluginOptions) {
              constructor(options);
            }
            apply = apply;
          },
        },
      },
    } as unknown as Compiler;

    createCompilerModuleFederationPlugin(options).apply(compiler);

    expect(constructor).toHaveBeenCalledWith(options);
    expect(apply).toHaveBeenCalledWith(compiler);
  });
});
