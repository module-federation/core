import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import { vol } from 'memfs';
import { afterEach, beforeEach, describe, expect, it, rs } from '@rstest/core';
import { createBabelTransformer } from '../../src/plugin/babel-transformer';
import type { ModuleFederationConfigNormalized } from '../../src/types';

const { transformSync } = createRequire(import.meta.url)('@babel/core');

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
  const tmpDirPath = path.join('/virtual', '.mf');

  beforeEach(() => {
    const realReadFileSync = fs.readFileSync.bind(fs);
    rs.spyOn(fs, 'readFileSync').mockImplementation(((filePath, options) => {
      const targetPath = filePath.toString();
      if (vol.existsSync(targetPath)) {
        return vol.readFileSync(targetPath, options as never);
      }
      return realReadFileSync(filePath, options as never);
    }) as typeof fs.readFileSync);
    rs.spyOn(fs, 'writeFileSync').mockImplementation(((
      filePath,
      data,
      options,
    ) => {
      const targetPath = filePath.toString();
      vol.mkdirSync(path.dirname(targetPath), { recursive: true });
      vol.writeFileSync(targetPath, data, options as never);
    }) as typeof fs.writeFileSync);

    vol.mkdirSync(tmpDirPath, { recursive: true });
  });

  afterEach(() => {
    vol.reset();
    rs.restoreAllMocks();
  });

  it('escapes Windows paths for require()', () => {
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
    expect(output).toContain(`require(${JSON.stringify(windowsPath)})`);
  });

  it("gives the bundle's modules the config's name as the global prefix", () => {
    const originalBabelTransformerPath = '/project/babel-transformer.js';
    const outputPath = createBabelTransformer({
      blacklistedPaths: [],
      federationConfig: createConfig(),
      originalBabelTransformerPath,
      tmpDirPath,
      enableInitializeCorePatching: false,
      enableRuntimeRequirePatching: false,
    });
    // the project's transformer, running Babel with the plugins it is given
    const originalTransformer = {
      transform: ({ src, filename, plugins }: Record<string, any>) =>
        transformSync(src, {
          babelrc: false,
          configFile: false,
          cwd: process.cwd(),
          filename,
          plugins,
        }),
    };
    const transformer = { exports: {} as typeof originalTransformer };
    runInNewContext(fs.readFileSync(outputPath, 'utf-8'), {
      module: transformer,
      require: (id: string) => {
        expect(id).toBe(originalBabelTransformerPath);
        return originalTransformer;
      },
    });

    const { code } = transformer.exports.transform({
      src: '__METRO_GLOBAL_PREFIX__',
      filename: '/project/index.js',
      plugins: [],
    });

    expect(
      runInNewContext(code, { __METRO_GLOBAL_PREFIX__: 'another bundle' }),
    ).toBe('test-app');
  });
});
