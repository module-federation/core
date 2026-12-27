import { defineConfig } from 'vite';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import packageJson from './package.json';

const require = createRequire(import.meta.url);
const esbuild = require('esbuild') as typeof import('esbuild');

function buildMinifiedBootstrapSource(): string {
  const raw = fs.readFileSync(
    path.resolve(__dirname, 'src/ssr-stream/bootstrap.ts'),
    'utf8',
  );
  // Strip type imports/exports and export keyword so esbuild emits a standalone
  // minified function expression safe to inline into SSR HTML <head>.
  const withoutExports = raw
    .replace(/^import\s+type\s+[\s\S]*?;\s*/gm, '')
    .replace(/^export\s+interface\s+\w+\s*\{[\s\S]*?\}\s*/gm, '')
    .replace(
      /\bexport\s+function\s+bridgeStreamBootstrap\b/,
      'function bridgeStreamBootstrap',
    );
  const code = esbuild
    .transformSync(withoutExports, {
      loader: 'ts',
      minify: true,
      target: 'es2020',
    })
    .code.trim()
    .replace(/;$/, '')
    .replace(/<\//g, '<\\/');
  if (!code.startsWith('function bridgeStreamBootstrap(')) {
    throw new Error(
      'Failed to pre-minify bridgeStreamBootstrap for SSR inline.',
    );
  }
  return code;
}

const peerDepsKeys = Object.keys(packageJson.peerDependencies);

export default defineConfig({
  build: {
    lib: {
      entry: {
        index: path.resolve(__dirname, 'src/index.ts'),
        'index.node': path.resolve(__dirname, 'src/index.node.ts'),
        'index.edge': path.resolve(__dirname, 'src/index.edge.ts'),
        ssr: path.resolve(__dirname, 'src/ssr.ts'),
        server: path.resolve(__dirname, 'src/server.ts'),
        'server.edge': path.resolve(__dirname, 'src/server.edge.ts'),
        'rsc-server': path.resolve(__dirname, 'src/rsc-server.ts'),
        'rsc-client': path.resolve(__dirname, 'src/rsc-client.ts'),
        service: path.resolve(__dirname, 'src/service.ts'),
        'service.node': path.resolve(__dirname, 'src/service.node.ts'),
        'service.edge': path.resolve(__dirname, 'src/service.edge.ts'),
        'service-plugin': path.resolve(
          __dirname,
          'src/service/runtime-plugin.ts',
        ),
        'service-plugin.node': path.resolve(
          __dirname,
          'src/service/runtime-plugin.node.ts',
        ),
        plugin: path.resolve(__dirname, 'src/provider/plugin.ts'),
        'data-loader': path.resolve(__dirname, 'src/data-loader.ts'),
        prefetch: path.resolve(__dirname, 'src/prefetch.ts'),
      },
      formats: ['cjs', 'es'],
      fileName: (format, entryName) =>
        `${entryName}.${format === 'es' ? 'mjs' : 'cjs'}`,
    },
    rollupOptions: {
      external: [
        /^node:/,
        'acorn',
        ...peerDepsKeys,
        /^@module-federation\/enhanced\//,
        /react-dom\/.*/,
      ],
      plugins: [
        {
          name: 'emit-build-modules-manifest',
          generateBundle(options, bundle) {
            this.emitFile({
              type: 'asset',
              fileName: `build-modules.${options.format}.json`,
              source: JSON.stringify(
                Object.fromEntries(
                  Object.entries(bundle)
                    .filter(([, chunk]) => chunk.type === 'chunk')
                    .map(([file, chunk]) => [
                      file,
                      chunk.type === 'chunk'
                        ? Object.fromEntries(
                            Object.entries(chunk.modules)
                              .filter(([, module]) => module.renderedLength > 0)
                              .map(([id, module]) => [
                                path
                                  .relative(__dirname, id)
                                  .replaceAll('\\', '/'),
                                {
                                  originalBytes: module.originalLength,
                                  renderedBytes: module.renderedLength,
                                },
                              ]),
                          )
                        : {},
                    ]),
                ),
                null,
                2,
              ),
            });
          },
        },
      ],
    },
    minify: false,
  },
  define: {
    __APP_VERSION__: JSON.stringify(packageJson.version),
    __BRIDGE_STREAM_BOOTSTRAP_SOURCE__: JSON.stringify(
      buildMinifiedBootstrapSource(),
    ),
  },
});
