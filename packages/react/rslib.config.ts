import fs from 'node:fs';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { defineConfig, type RsbuildPlugin } from '@rslib/core';
import { pluginReact } from '@rsbuild/plugin-react';
import { pluginPublint } from 'rsbuild-plugin-publint';
import packageJson from './package.json';

const require = createRequire(import.meta.url);
const swc = require('@swc/core') as typeof import('@swc/core');

function buildMinifiedBootstrapSource(): string {
  const raw = fs.readFileSync(
    path.resolve(__dirname, 'src/ssr-stream/bootstrap.ts'),
    'utf8',
  );
  const withoutModuleSyntax = raw
    .replace(/^import\s+type\s+[\s\S]*?;\s*/gm, '')
    .replace(/\bexport\s+(?=(?:interface|type|function)\b)/g, '');
  const code = swc
    .transformSync(withoutModuleSyntax, {
      isModule: false,
      jsc: {
        parser: { syntax: 'typescript' },
        target: 'es2020',
        minify: {
          compress: { unused: false },
          mangle: { topLevel: false },
        },
      },
      minify: true,
    })
    .code.trim()
    .replace(/;$/, '')
    .replace(/<\//g, '<\\/');
  if (!code.startsWith('function bridgeStreamBootstrap(')) {
    throw new Error(
      'Failed to pre-minify bridgeStreamBootstrap for SSR inline.',
    );
  }
  // Verify the pre-minified bootstrap parses cleanly as a classic inline script expression
  // (no stray ESM `export{}` tokens from stripped TypeScript exports).
  new Function(`return (${code});`);
  return code;
}

async function emitMtsWrappersRecursive(dir: string): Promise<void> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await emitMtsWrappersRecursive(fullPath);
      continue;
    }
    if (!entry.name.endsWith('.d.ts')) continue;
    const source = await readFile(fullPath, 'utf8');
    const target = `./${entry.name.replace(/\.d\.ts$/, '.js')}`;
    const lines = [`export * from '${target}';`];
    if (/export\s+(?:default|\{\s*default\s*\})/.test(source)) {
      lines.push(
        `declare const defaultExport: typeof import('${target}').default;`,
        'export default defaultExport;',
      );
    }
    await writeFile(
      fullPath.replace(/\.d\.ts$/, '.d.mts'),
      `${lines.join('\n')}\n`,
    );
  }
}

/**
 * Emit `.d.mts` wrappers sharing the canonical `.d.ts` declaration tree so
 * mixed ESM + CJS TypeScript compilations (`node16` / `nodenext`) never
 * duplicate `declare global` augmentations or nominal types.
 */
function pluginEsmDeclarationWrappers(): RsbuildPlugin {
  return {
    name: 'mf-react:esm-declaration-wrappers',
    setup(api) {
      api.onAfterBuild({
        order: 'post',
        handler: async () => {
          await emitMtsWrappersRecursive(path.resolve(__dirname, 'dist'));
        },
      });
    },
  };
}

const bundlelessEntry = {
  index: [
    './src/**/*.{ts,tsx}',
    '!./src/**/*.spec.*',
    '!./src/**/*.test.*',
    '!./src/**/__tests__/**',
    '!./src/ssr-stream/html-parser.ts',
  ],
};

const htmlParserEsmEntry = path.resolve(
  path.dirname(require.resolve('htmlparser2')),
  '../esm/Parser.js',
);

const commonDefines = {
  __APP_VERSION__: JSON.stringify(packageJson.version),
  __BRIDGE_STREAM_BOOTSTRAP_SOURCE__: JSON.stringify(
    buildMinifiedBootstrapSource(),
  ),
};

export default defineConfig({
  plugins: [
    pluginReact({
      swcReactOptions: {
        runtime: 'classic',
      },
    }),
    pluginEsmDeclarationWrappers(),
    pluginPublint(),
  ],
  source: {
    tsconfigPath: './tsconfig.json',
    define: commonDefines,
  },
  output: {
    target: 'node',
    cleanDistPath: true,
    minify: false,
    distPath: {
      root: './dist',
    },
  },
  lib: [
    {
      format: 'esm',
      syntax: 'node 20',
      bundle: false,
      outBase: 'src',
      autoExtension: true,
      dts: false,
      source: {
        entry: bundlelessEntry,
      },
    },
    {
      format: 'cjs',
      syntax: 'node 20',
      bundle: false,
      outBase: 'src',
      autoExtension: false,
      shims: {
        cjs: {
          'import.meta.url': false,
        },
      },
      dts: {
        bundle: false,
        autoExtension: false,
        distPath: './dist',
      },
      output: {
        filename: {
          js: '[name].cjs',
        },
      },
      source: {
        entry: bundlelessEntry,
      },
    },
    {
      format: 'esm',
      syntax: 'node 20',
      bundle: true,
      autoExtension: true,
      dts: false,
      source: {
        entry: {
          'ssr-stream/html-parser': './src/ssr-stream/html-parser.ts',
        },
      },
      output: {
        autoExternal: false,
      },
      tools: {
        rspack: {
          resolve: {
            alias: {
              htmlparser2$: htmlParserEsmEntry,
            },
            conditionNames: ['import', 'module', 'default'],
          },
          optimization: {
            usedExports: true,
            innerGraph: true,
            sideEffects: true,
            concatenateModules: true,
          },
        },
      },
    },
    {
      format: 'cjs',
      syntax: 'node 20',
      bundle: true,
      autoExtension: false,
      shims: {
        cjs: {
          'import.meta.url': false,
        },
      },
      dts: false,
      source: {
        entry: {
          'ssr-stream/html-parser': './src/ssr-stream/html-parser.ts',
        },
      },
      output: {
        autoExternal: false,
        filename: {
          js: '[name].cjs',
        },
      },
      tools: {
        rspack: {
          resolve: {
            alias: {
              htmlparser2$: htmlParserEsmEntry,
            },
            conditionNames: ['import', 'module', 'default'],
          },
          optimization: {
            usedExports: true,
            innerGraph: true,
            sideEffects: true,
            concatenateModules: true,
          },
        },
      },
    },
  ],
});
