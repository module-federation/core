import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import os from 'node:os';
import { afterEach, beforeEach, describe, expect, it } from '@rstest/core';
import { createBabelTransformer } from '../../src/plugin/babel-transformer';
import type { ModuleFederationConfigNormalized } from '../../src/types';

const require = createRequire(import.meta.url);

function createConfig(): ModuleFederationConfigNormalized {
  return {
    name: 'test-app',
    filename: 'remote.js',
    remotes: {},
    exposes: {},
    shared: {},
    shareStrategy: 'loaded-first',
    plugins: [],
  };
}

describe('createBabelTransformer', () => {
  let tmpDirPath: string;
  beforeEach(() => {
    tmpDirPath = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-transform-'));
  });
  afterEach(() => {
    fs.rmSync(tmpDirPath, { recursive: true, force: true });
  });

  it('loads the configured transformer from a Windows path', async () => {
    const windowsPath =
      'C:\\Users\\someone\\project\\node_modules\\metro-babel-transformer\\src\\index.js';

    const outputPath = createBabelTransformer({
      blacklistedPaths: [],
      federationConfig: createConfig(),
      originalBabelTransformerPath: windowsPath,
      tmpDirPath,
      enableInitializeCorePatching: false,
      enableRuntimeRequirePatching: false,
    });

    const output = fs.readFileSync(outputPath, 'utf-8');
    const module = {
      exports: {} as { transform: (config: unknown) => unknown },
    };
    runInNewContext(output, {
      module,
      require(id: string) {
        if (id === windowsPath)
          return { transform: ({ src }: { src: string }) => src.toUpperCase() };
        if (id.endsWith('babel-plugin/patch-script-runtime.js')) {
          return require('../../babel-plugin/patch-script-runtime');
        }
        throw new Error(`Unknown transformer: ${id}`);
      },
    });
    await expect(
      module.exports.transform({ src: 'input', options: {}, plugins: [] }),
    ).resolves.toBe('INPUT');
  });

  it('uses the worker prefix for each transform with the same generated transformer', async () => {
    const resolveFromMetro = (name: string) =>
      require.resolve(name, { paths: [require.resolve('metro')] });
    const worker = require(resolveFromMetro('metro-transform-worker'));
    const projectRoot = process.cwd();
    const { transformer } =
      await require('metro-config').getDefaultConfig(projectRoot);
    const babelTransformerPath = createBabelTransformer({
      blacklistedPaths: [],
      federationConfig: createConfig(),
      tmpDirPath,
      originalBabelTransformerPath: resolveFromMetro('metro-babel-transformer'),
      enableInitializeCorePatching: false,
      enableRuntimeRequirePatching: false,
    });
    const source = Buffer.from('module.exports = __METRO_GLOBAL_PREFIX__;');
    const getConfig = (globalPrefix: string) => ({
      ...transformer,
      globalPrefix,
      babelTransformerPath,
    });
    expect(worker.getCacheKey(getConfig('host$$app'))).not.toBe(
      worker.getCacheKey(getConfig('remote')),
    );
    for (const prefix of ['host$$app', 'remote', 'host$$app']) {
      const { output } = await worker.transform(
        getConfig(prefix),
        projectRoot,
        'example.js',
        source,
        {
          dev: false,
          type: 'module',
          platform: 'ios',
          minify: false,
          inlineRequires: false,
          experimentalImportSupport: false,
          unstable_transformProfile: 'default',
          customTransformOptions: {},
        },
      );
      const module = { exports: undefined };
      runInNewContext(output[0].data.code, {
        __METRO_GLOBAL_PREFIX__: 'lastBundle',
        [prefix + '__d']: (factory: (...args: unknown[]) => void) =>
          factory(null, null, null, null, module),
      });
      expect(module.exports).toBe(prefix);
    }
  });
});
