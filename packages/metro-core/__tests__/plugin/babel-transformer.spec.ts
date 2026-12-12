import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import os from 'node:os';
import { afterEach, beforeEach, describe, expect, it } from '@rstest/core';
import { transformFromAstSync, transformSync } from '@babel/core';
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

  it("passes Metro's cache key options to the configured transformer", () => {
    const outputPath = createBabelTransformer({
      blacklistedPaths: [],
      federationConfig: createConfig(),
      originalBabelTransformerPath: 'fixture-transformer',
      tmpDirPath,
      enableInitializeCorePatching: false,
      enableRuntimeRequirePatching: false,
    });
    const babelConfigPath = path.join(tmpDirPath, 'babel.config.js');
    fs.writeFileSync(babelConfigPath, 'module.exports = { presets: [] };');
    const received: unknown[][] = [];
    const module = {
      exports: {} as { getCacheKey: (...args: unknown[]) => string },
    };
    runInNewContext(fs.readFileSync(outputPath, 'utf8'), {
      module,
      require(id: string) {
        if (id === 'fixture-transformer')
          return {
            transform: () => undefined,
            // like metro-babel-transformer 0.84 and Expo's transformer: hashes
            // the Babel config of the project root that Metro passes
            getCacheKey: (...args: unknown[]) => {
              received.push(args);
              const options = args[0] as { projectRoot?: string } | undefined;
              return options?.projectRoot
                ? fs.readFileSync(
                    path.join(options.projectRoot, 'babel.config.js'),
                    'utf8',
                  )
                : '';
            },
          };
        if (id.endsWith('patch-script-runtime.js'))
          return require('../../babel-plugin/patch-script-runtime');
        throw Error(id);
      },
    });
    const options = { projectRoot: tmpDirPath, enableBabelRCLookup: true };

    const firstKey = module.exports.getCacheKey(options);
    fs.writeFileSync(babelConfigPath, 'module.exports = { presets: ["x"] };');

    expect(received[0]).toEqual([options]);
    expect(module.exports.getCacheKey(options)).not.toBe(firstKey);
  });

  it.each(['script', 'module'])(
    'normalizes runtime helpers only for scripts (%s)',
    async (type) => {
      const outputPath = createBabelTransformer({
        blacklistedPaths: [],
        federationConfig: createConfig(),
        originalBabelTransformerPath: 'fixture-transformer',
        tmpDirPath,
        enableInitializeCorePatching: false,
        enableRuntimeRequirePatching: false,
      });
      const source = `
var helper = require('@babel/runtime/helpers/defineProperty');
var obj = helper({}, Symbol.iterator, function () { return this; });
if (obj[Symbol.iterator]() !== obj) throw Error('broken helper');
`;
      const parsed = transformSync(source, {
        babelrc: false,
        configFile: false,
        ast: true,
        code: false,
      });
      if (!parsed?.ast) throw new Error('Expected Babel AST');
      const metadata = { fixture: true };
      const module = {
        exports: {} as {
          transform: (
            config: unknown,
          ) => Promise<{ ast: typeof parsed.ast; metadata: typeof metadata }>;
          getCacheKey: () => string;
        },
      };
      const options = {
        type,
        enableBabelRuntime: true,
        globalPrefix: 'fixture',
      };
      const caller = { name: 'fixture' };
      let upstreamKey = 'upstream';
      let patchKey = 'patch';
      const patch = require('../../babel-plugin/patch-script-runtime');
      runInNewContext(fs.readFileSync(outputPath, 'utf8'), {
        module,
        require(id: string) {
          if (id === 'fixture-transformer')
            return {
              transform(config: { options: unknown; caller: unknown }) {
                expect(config.options).toBe(options);
                expect(config.caller).toBe(caller);
                return { ast: parsed.ast, metadata };
              },
              getCacheKey: () => upstreamKey,
            };
          if (id.endsWith('patch-script-runtime.js'))
            return Object.assign((ast: typeof parsed.ast) => patch(ast), {
              getCacheKey: () => patchKey,
            });
          throw Error(id);
        },
      });
      const firstKey = module.exports.getCacheKey();
      upstreamKey = 'updated upstream';
      expect(module.exports.getCacheKey()).not.toBe(firstKey);
      const secondKey = module.exports.getCacheKey();
      patchKey = 'updated patch';
      expect(module.exports.getCacheKey()).not.toBe(secondKey);
      const result = await module.exports.transform({
        options,
        caller,
        plugins: [],
      });
      expect(result.metadata).toBe(metadata);
      const code =
        transformFromAstSync(result.ast, source, {
          babelrc: false,
          configFile: false,
        })?.code ?? '';
      if (type === 'script') {
        expect(code).not.toContain('require(');
        expect(() => runInNewContext(code)).not.toThrow();
      } else {
        expect(code).toContain('require(');
      }
    },
  );
});
