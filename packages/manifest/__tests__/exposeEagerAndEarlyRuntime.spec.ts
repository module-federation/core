/** @jest-environment node */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import webpack from 'webpack';
import { EarlyRuntimePlugin, ExposeEagerPlugin } from '../src/plugins';

jest.setTimeout(30000);

const nodeRequire = (
  process as unknown as {
    getBuiltinModule: (name: string) => {
      createRequire: (filename: string) => NodeRequire;
    };
  }
)
  .getBuiltinModule('module')
  .createRequire(__filename);

const { rspack } = nodeRequire('@rspack/core') as typeof import('@rspack/core');

function writeFile(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, 'utf8');
}

function runCompiler(compiler: any): Promise<any> {
  return new Promise((resolve, reject) => {
    compiler.run((err: Error | null, stats: any) => {
      if (err) return reject(err);
      compiler.close(() => resolve(stats));
    });
  });
}

describe('ExposeEagerPlugin (Rspack & Webpack 5)', () => {
  function setupProducerFixture(
    rootDir: string,
    mode: 'valid' | 'bad-react' | 'bad-css' = 'valid',
  ) {
    writeFile(
      path.join(rootDir, 'node_modules/react/package.json'),
      JSON.stringify({ name: 'react', version: '18.3.1', main: 'index.js' }),
    );
    writeFile(
      path.join(rootDir, 'node_modules/react/index.js'),
      'module.exports = { createElement: function(t) { return { tag: t }; } };',
    );
    writeFile(path.join(rootDir, 'src/style.css'), '.app { color: red; }\n');
    writeFile(
      path.join(rootDir, 'src/api.js'),
      mode === 'bad-react'
        ? `import React from 'react';
export const PAGE_SIZE = 20;
export const queryArticles = () => React.createElement('div');
`
        : mode === 'bad-css'
          ? `import './style.css';
export const PAGE_SIZE = 20;
export const queryArticles = () => ({ ok: true });
`
          : `export const PAGE_SIZE = 20;
export const MARKER = '__UNIQUE_EAGER_DATA_MARKER__';
const slots = new Map();
export function queryArticles(page) {
  if (slots.has(page)) {
    const val = slots.get(page);
    slots.delete(page);
    return val;
  }
  return { page, marker: MARKER };
}
queryArticles.prefetch = (page) => {
  slots.set(page, { page, marker: MARKER, prefetched: true });
};
`,
    );
    writeFile(
      path.join(rootDir, 'src/App.data.client.js'),
      `import { queryArticles, PAGE_SIZE } from './api';
export const fetchData = (params, ctx) => {
  if (ctx && ctx.isPrefetch) {
    queryArticles.prefetch(1);
  }
  return { pageSize: PAGE_SIZE };
};
`,
    );
    writeFile(
      path.join(rootDir, 'src/App.js'),
      `import React from 'react';
import { queryArticles, PAGE_SIZE } from './api';
export default function App() {
  return { el: React.createElement('div'), data: queryArticles(1), pageSize: PAGE_SIZE };
}
`,
    );
    writeFile(
      path.join(rootDir, 'src/utils.js'),
      `export const UTILS_MARKER = '__UNIQUE_EAGER_UTILS_MARKER__';\nexport const add = (a, b) => a + b;\n`,
    );
    writeFile(path.join(rootDir, 'src/index.js'), 'export {};\n');
  }

  it('Rspack: bundles eager .data.client into remoteEntry.js with 0 duplication in async chunks and preserves normal exports', async () => {
    const rootDir = fs.mkdtempSync(
      path.join(os.tmpdir(), 'mf-expose-eager-rspack-'),
    );
    try {
      setupProducerFixture(rootDir, 'valid');
      const distDir = path.join(rootDir, 'dist');
      const compiler = rspack({
        mode: 'development',
        devtool: false,
        context: rootDir,
        entry: { main: './src/index.js' },
        output: {
          path: distDir,
          publicPath: 'http://localhost:3001/',
        },
        plugins: [
          new rspack.container.ModuleFederationPluginV1({
            name: 'test_remote_rspack',
            filename: 'remoteEntry.js',
            exposes: {
              './App': './src/App.js',
              './App.data.client': './src/App.data.client.js',
            },
            shared: {
              react: { singleton: true, requiredVersion: false },
            },
          }),
          new ExposeEagerPlugin({
            containerName: 'test_remote_rspack',
            entries: [
              {
                exposeKey: './App.data.client',
                requests: ['./src/App.data.client.js'],
              },
            ],
            shared: { react: { singleton: true } },
          }) as any,
        ],
      });

      const stats = await runCompiler(compiler);
      expect(stats.hasErrors()).toBe(false);

      const jsFiles = fs.readdirSync(distDir).filter((f) => f.endsWith('.js'));
      const remoteEntry = fs.readFileSync(
        path.join(distDir, 'remoteEntry.js'),
        'utf8',
      );
      expect(remoteEntry).toContain('__UNIQUE_EAGER_DATA_MARKER__');
      expect(remoteEntry).toContain('PAGE_SIZE');

      // Other async chunks (like ./App) must NOT duplicate api.js
      const otherChunks = jsFiles.filter((f) => f !== 'remoteEntry.js');
      for (const file of otherChunks) {
        const content = fs.readFileSync(path.join(distDir, file), 'utf8');
        expect(content).not.toContain('__UNIQUE_EAGER_DATA_MARKER__');
      }
    } finally {
      fs.rmSync(rootDir, { recursive: true, force: true });
    }
  });

  it('Rspack: static guard rejects eager .data.client importing react/shared while allowing App.js to import react', async () => {
    const rootDir = fs.mkdtempSync(
      path.join(os.tmpdir(), 'mf-expose-eager-guard-rspack-'),
    );
    try {
      setupProducerFixture(rootDir, 'bad-react');
      const distDir = path.join(rootDir, 'dist');
      const compiler = rspack({
        mode: 'development',
        devtool: false,
        context: rootDir,
        entry: { main: './src/index.js' },
        output: { path: distDir },
        plugins: [
          new rspack.container.ModuleFederationPluginV1({
            name: 'test_remote_guard',
            filename: 'remoteEntry.js',
            exposes: {
              './App': './src/App.js',
              './App.data.client': './src/App.data.client.js',
            },
            shared: {
              react: { singleton: true, requiredVersion: false },
            },
          }),
          new ExposeEagerPlugin({
            containerName: 'test_remote_guard',
            entries: [
              {
                exposeKey: './App.data.client',
                requests: ['./src/App.data.client.js'],
              },
            ],
            shared: { react: { singleton: true } },
          }) as any,
        ],
      });

      const stats = await runCompiler(compiler);
      expect(stats.hasErrors()).toBe(true);
      const errorText = stats
        .toJson({ errors: true })
        .errors.map((e: any) => e.message)
        .join('\n');
      expect(errorText).toContain('[Module Federation ExposeEager]');
      expect(errorText).toContain('./App.data.client');
      expect(errorText).toContain('src/App.data.client.js -> src/api.js');
    } finally {
      fs.rmSync(rootDir, { recursive: true, force: true });
    }
  });

  it('Rspack: static guard rejects eager .data.client importing CSS', async () => {
    const rootDir = fs.mkdtempSync(
      path.join(os.tmpdir(), 'mf-expose-eager-css-rspack-'),
    );
    try {
      setupProducerFixture(rootDir, 'bad-css');
      const distDir = path.join(rootDir, 'dist');
      const compiler = rspack({
        mode: 'development',
        devtool: false,
        context: rootDir,
        entry: { main: './src/index.js' },
        output: { path: distDir },
        experiments: { css: true },
        plugins: [
          new rspack.container.ModuleFederationPluginV1({
            name: 'test_remote_css_guard',
            filename: 'remoteEntry.js',
            exposes: {
              './App': './src/App.js',
              './App.data.client': './src/App.data.client.js',
            },
            shared: {
              react: { singleton: true, requiredVersion: false },
            },
          }),
          new ExposeEagerPlugin({
            containerName: 'test_remote_css_guard',
            entries: [
              {
                exposeKey: './App.data.client',
                requests: ['./src/App.data.client.js'],
              },
            ],
            shared: { react: { singleton: true } },
          }) as any,
        ],
      });

      const stats = await runCompiler(compiler);
      expect(stats.hasErrors()).toBe(true);
      const errorText = stats
        .toJson({ errors: true })
        .errors.map((e: any) => e.message)
        .join('\n');
      expect(errorText).toContain('[Module Federation ExposeEager]');
      expect(errorText).toContain('style.css');
    } finally {
      fs.rmSync(rootDir, { recursive: true, force: true });
    }
  });

  it('Rspack: bundles non-data eager expose into remoteEntry.js without deduplication issues', async () => {
    const rootDir = fs.mkdtempSync(
      path.join(os.tmpdir(), 'mf-expose-eager-utils-rspack-'),
    );
    try {
      setupProducerFixture(rootDir, 'valid');
      const distDir = path.join(rootDir, 'dist');
      const compiler = rspack({
        mode: 'development',
        devtool: false,
        context: rootDir,
        entry: { main: './src/index.js' },
        output: { path: distDir, publicPath: 'http://localhost:3003/' },
        plugins: [
          new rspack.container.ModuleFederationPluginV1({
            name: 'test_remote_utils',
            filename: 'remoteEntry.js',
            exposes: {
              './App': './src/App.js',
              './Utils': './src/utils.js',
            },
          }),
          new ExposeEagerPlugin({
            containerName: 'test_remote_utils',
            entries: [
              {
                exposeKey: './Utils',
                requests: ['./src/utils.js'],
              },
            ],
          }) as any,
        ],
      });

      const stats = await runCompiler(compiler);
      expect(stats.hasErrors()).toBe(false);
      const remoteEntry = fs.readFileSync(
        path.join(distDir, 'remoteEntry.js'),
        'utf8',
      );
      expect(remoteEntry).toContain('__UNIQUE_EAGER_UTILS_MARKER__');
    } finally {
      fs.rmSync(rootDir, { recursive: true, force: true });
    }
  });

  it('Webpack 5: bundles eager .data.client into remoteEntry.js with 0 duplication', async () => {
    const rootDir = fs.mkdtempSync(
      path.join(os.tmpdir(), 'mf-expose-eager-webpack-'),
    );
    try {
      setupProducerFixture(rootDir, 'valid');
      const distDir = path.join(rootDir, 'dist');
      const compiler = webpack({
        mode: 'development',
        devtool: false,
        context: rootDir,
        entry: { main: './src/index.js' },
        output: {
          path: distDir,
          publicPath: 'http://localhost:3002/',
        },
        plugins: [
          new webpack.container.ModuleFederationPlugin({
            name: 'test_remote_webpack',
            filename: 'remoteEntry.js',
            exposes: {
              './App': './src/App.js',
              './App.data.client': './src/App.data.client.js',
            },
            shared: {
              react: { singleton: true, requiredVersion: false },
            },
          }),
          new ExposeEagerPlugin({
            containerName: 'test_remote_webpack',
            entries: [
              {
                exposeKey: './App.data.client',
                requests: ['./src/App.data.client.js'],
              },
            ],
            shared: { react: { singleton: true } },
          }),
        ],
      });

      const stats = await runCompiler(compiler);
      expect(stats.hasErrors()).toBe(false);

      const jsFiles = fs.readdirSync(distDir).filter((f) => f.endsWith('.js'));
      const remoteEntry = fs.readFileSync(
        path.join(distDir, 'remoteEntry.js'),
        'utf8',
      );
      expect(remoteEntry).toContain('__UNIQUE_EAGER_DATA_MARKER__');

      const otherChunks = jsFiles.filter((f) => f !== 'remoteEntry.js');
      for (const file of otherChunks) {
        const content = fs.readFileSync(path.join(distDir, file), 'utf8');
        expect(content).not.toContain('__UNIQUE_EAGER_DATA_MARKER__');
      }
    } finally {
      fs.rmSync(rootDir, { recursive: true, force: true });
    }
  });

  it('Webpack 5: static guard rejects eager .data.client importing react/shared', async () => {
    const rootDir = fs.mkdtempSync(
      path.join(os.tmpdir(), 'mf-expose-eager-guard-webpack-'),
    );
    try {
      setupProducerFixture(rootDir, 'bad-react');
      const distDir = path.join(rootDir, 'dist');
      const compiler = webpack({
        mode: 'development',
        devtool: false,
        context: rootDir,
        entry: { main: './src/index.js' },
        output: { path: distDir },
        plugins: [
          new webpack.container.ModuleFederationPlugin({
            name: 'test_remote_webpack_guard',
            filename: 'remoteEntry.js',
            exposes: {
              './App': './src/App.js',
              './App.data.client': './src/App.data.client.js',
            },
            shared: {
              react: { singleton: true, requiredVersion: false },
            },
          }),
          new ExposeEagerPlugin({
            containerName: 'test_remote_webpack_guard',
            entries: [
              {
                exposeKey: './App.data.client',
                requests: ['./src/App.data.client.js'],
              },
            ],
            shared: { react: { singleton: true } },
          }),
        ],
      });

      const stats = await runCompiler(compiler);
      expect(stats.hasErrors()).toBe(true);
      const errorText = stats
        .toJson({ errors: true })
        .errors.map((e: any) => e.message)
        .join('\n');
      expect(errorText).toContain('[Module Federation ExposeEager]');
      expect(errorText).toContain('./App.data.client');
      expect(errorText).toContain('src/App.data.client.js -> src/api.js');
    } finally {
      fs.rmSync(rootDir, { recursive: true, force: true });
    }
  });
});

describe('EarlyRuntimePlugin (Rspack & Webpack 5)', () => {
  function createEmitHtmlPlugin(htmlContent: string) {
    return {
      apply(compiler: any) {
        const RawSource = (compiler.rspack || compiler.webpack).sources
          .RawSource;
        compiler.hooks.thisCompilation.tap(
          'EmitTestHtml',
          (compilation: any) => {
            compilation.hooks.processAssets.tap(
              {
                name: 'EmitTestHtml',
                stage: (compiler.rspack || compiler.webpack).Compilation
                  .PROCESS_ASSETS_STAGE_ADDITIONAL,
              },
              () => {
                compilation.emitAsset('index.html', new RawSource(htmlContent));
              },
            );
          },
        );
      },
    };
  }

  function setupConsumerFixture(rootDir: string) {
    writeFile(
      path.join(rootDir, 'src/after-init.js'),
      `export default function afterInit({ instance, runtime }) {
  globalThis.__EARLY_AFTER_INIT_RAN__ = Boolean(instance && runtime);
}
`,
    );
    writeFile(
      path.join(rootDir, 'src/index.js'),
      `import { getInstance } from '@module-federation/runtime';
export const hostInstance = getInstance();
`,
    );
  }

  it('Rspack: emits single mf-early-runtime asset, externalizes runtime from main bundle, and injects <script defer> before entry', async () => {
    const rootDir = fs.mkdtempSync(
      path.join(os.tmpdir(), 'mf-early-runtime-rspack-'),
    );
    try {
      setupConsumerFixture(rootDir);
      const distDir = path.join(rootDir, 'dist');
      const compiler = rspack({
        mode: 'development',
        devtool: false,
        context: rootDir,
        entry: { index: './src/index.js' },
        output: {
          path: distDir,
          filename: 'static/js/[name].js',
          publicPath: '/',
        },
        plugins: [
          createEmitHtmlPlugin(
            '<!doctype html><html><head><script defer src="/static/js/index.js"></script></head><body></body></html>',
          ),
          new EarlyRuntimePlugin({
            name: 'test_host_rspack',
            afterInit: './src/after-init.js',
          }) as any,
        ],
      });

      const stats = await runCompiler(compiler);
      if (stats.hasErrors()) {
        throw new Error(
          stats
            .toJson({ errors: true })
            .errors.map((e: any) => e.message)
            .join('\n'),
        );
      }

      const html = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8');
      const match = html.match(
        /<script defer src="(\/static\/js\/mf-early-runtime\.[^"]+\.js)"><\/script><script defer src="\/static\/js\/index\.js"><\/script>/,
      );
      expect(match).not.toBeNull();

      const mainBundle = fs.readFileSync(
        path.join(distDir, 'static/js/index.js'),
        'utf8',
      );
      expect(mainBundle).toContain('__MF_EARLY_RUNTIME_');

      const earlyAssetPath = path.join(distDir, match![1].replace(/^\//, ''));
      const earlyCode = fs.readFileSync(earlyAssetPath, 'utf8');
      expect(earlyCode).toContain('__EARLY_AFTER_INIT_RAN__');
    } finally {
      fs.rmSync(rootDir, { recursive: true, force: true });
    }
  });

  it('Webpack 5: emits single mf-early-runtime asset, externalizes runtime, and replaces <template id="mf-early"> slot', async () => {
    const rootDir = fs.mkdtempSync(
      path.join(os.tmpdir(), 'mf-early-runtime-webpack-'),
    );
    try {
      setupConsumerFixture(rootDir);
      const distDir = path.join(rootDir, 'dist');
      const compiler = webpack({
        mode: 'development',
        devtool: false,
        context: rootDir,
        entry: { index: './src/index.js' },
        output: {
          path: distDir,
          filename: 'static/js/[name].js',
          publicPath: '/',
        },
        plugins: [
          createEmitHtmlPlugin(
            '<!doctype html><html><head><template id="mf-early"></template><script defer src="/static/js/index.js"></script></head><body></body></html>',
          ),
          new EarlyRuntimePlugin({
            name: 'test_host_webpack',
            afterInit: './src/after-init.js',
            htmlInjectId: 'mf-early',
          }),
        ],
      });

      const stats = await runCompiler(compiler);
      if (stats.hasErrors()) {
        throw new Error(
          stats
            .toJson({ errors: true })
            .errors.map((e: any) => e.message)
            .join('\n'),
        );
      }

      const html = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8');
      expect(html).not.toContain('<template id="mf-early">');
      expect(html).toMatch(
        /<script defer src="\/static\/js\/mf-early-runtime\.[^"]+\.js"><\/script><script defer src="\/static\/js\/index\.js"><\/script>/,
      );

      const mainBundle = fs.readFileSync(
        path.join(distDir, 'static/js/index.js'),
        'utf8',
      );
      expect(mainBundle).toContain('__MF_EARLY_RUNTIME_');
    } finally {
      fs.rmSync(rootDir, { recursive: true, force: true });
    }
  });

  it('Rspack & Webpack 5 (production): tree-shakes Node/deployment/error-desc dead code from mf-early-runtime.js', async () => {
    for (const bundlerName of ['rspack', 'webpack'] as const) {
      const rootDir = fs.mkdtempSync(
        path.join(os.tmpdir(), `mf-early-prod-${bundlerName}-`),
      );
      try {
        setupConsumerFixture(rootDir);
        const distDir = path.join(rootDir, 'dist');
        const compiler =
          bundlerName === 'rspack'
            ? rspack({
                mode: 'production',
                target: 'web',
                devtool: false,
                context: rootDir,
                entry: { index: './src/index.js' },
                output: {
                  path: distDir,
                  filename: 'static/js/[name].js',
                  publicPath: '/',
                },
                plugins: [
                  createEmitHtmlPlugin(
                    '<!doctype html><html><head><script defer src="/static/js/index.js"></script></head><body></body></html>',
                  ),
                  new EarlyRuntimePlugin({
                    name: `prod_host_${bundlerName}`,
                    afterInit: './src/after-init.js',
                  }) as any,
                ],
              })
            : webpack({
                mode: 'production',
                target: 'web',
                devtool: false,
                context: rootDir,
                entry: { index: './src/index.js' },
                output: {
                  path: distDir,
                  filename: 'static/js/[name].js',
                  publicPath: '/',
                },
                plugins: [
                  createEmitHtmlPlugin(
                    '<!doctype html><html><head><script defer src="/static/js/index.js"></script></head><body></body></html>',
                  ),
                  new EarlyRuntimePlugin({
                    name: `prod_host_${bundlerName}`,
                    afterInit: './src/after-init.js',
                  }),
                ],
              });

        const stats = await runCompiler(compiler);
        expect(stats.hasErrors()).toBe(false);

        const earlyFile = fs
          .readdirSync(path.join(distDir, 'static/js'))
          .find((f) => f.startsWith('mf-early-runtime.'))!;
        expect(earlyFile).toBeDefined();
        const earlyCode = fs.readFileSync(
          path.join(distDir, 'static/js', earlyFile),
          'utf8',
        );
        expect(earlyCode).not.toContain('createScriptNode');
        expect(earlyCode).not.toContain('getNodeEntryExports');
        expect(earlyCode).not.toContain('Failed to load Node.js entry');
        expect(earlyCode).not.toContain('createDiscoveryHandler');
        expect(earlyCode).not.toContain('createMemoryDeploymentStore');
        expect(earlyCode).not.toContain('Failed to get remoteEntry exports.');
      } finally {
        fs.rmSync(rootDir, { recursive: true, force: true });
      }
    }
  });
});
