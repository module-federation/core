import { defineConfig } from 'vite';
import path from 'path';
import packageJson from './package.json';

const perDepsKeys = Object.keys(packageJson.peerDependencies);

export default defineConfig({
  build: {
    lib: {
      entry: {
        index: path.resolve(__dirname, 'src/index.ts'),
        base: path.resolve(__dirname, 'src/base.ts'),
        'base.node': path.resolve(__dirname, 'src/base.node.ts'),
        'base.edge': path.resolve(__dirname, 'src/base.edge.ts'),
        'index.node': path.resolve(__dirname, 'src/index.node.ts'),
        'index.edge': path.resolve(__dirname, 'src/index.edge.ts'),
        ssr: path.resolve(__dirname, 'src/ssr.ts'),
        'ssr-node': path.resolve(__dirname, 'src/ssr-node.ts'),
        'ssr-edge': path.resolve(__dirname, 'src/ssr-edge.ts'),
        server: path.resolve(__dirname, 'src/server.ts'),
        'server.edge': path.resolve(__dirname, 'src/server.edge.ts'),
        'rsc-server': path.resolve(__dirname, 'src/rsc-server.ts'),
        'rsc-client': path.resolve(__dirname, 'src/rsc-client.ts'),
        service: path.resolve(__dirname, 'src/service.ts'),
        'service-node': path.resolve(__dirname, 'src/service-node.ts'),
        'service-edge': path.resolve(__dirname, 'src/service-edge.ts'),
        'service-runtime-plugin': path.resolve(
          __dirname,
          'src/service/runtime-plugin.ts',
        ),
        'service-runtime-plugin.node': path.resolve(
          __dirname,
          'src/service/runtime-plugin.node.ts',
        ),
        plugin: path.resolve(__dirname, 'src/provider/plugin.ts'),
        router: path.resolve(__dirname, 'src/router/default.tsx'),
        'router-v5': path.resolve(__dirname, 'src/router/v5.tsx'),
        'router-v6': path.resolve(__dirname, 'src/router/v6.tsx'),
        'router-v7': path.resolve(__dirname, 'src/router/v7.tsx'),
        v18: path.resolve(__dirname, 'src/v18.ts'),
        v19: path.resolve(__dirname, 'src/v19.ts'),
        'lazy-load-component-plugin': path.resolve(
          __dirname,
          'src/plugins/lazy-load-component-plugin.ts',
        ),
        'data-fetch-server-middleware': path.resolve(
          __dirname,
          'src/lazy/data-fetch/data-fetch-server-middleware.ts',
        ),
        'lazy-utils': path.resolve(__dirname, 'src/lazy/utils.ts'),
        'data-fetch-utils': path.resolve(
          __dirname,
          'src/lazy/data-fetch/index.ts',
        ),
        'data-fetch': path.resolve(__dirname, 'src/data-fetch.ts'),
        'size-limited-cache': path.resolve(
          __dirname,
          'src/shared/size-limited-cache.ts',
        ),
      },
      formats: ['cjs', 'es'],
      fileName: (format, entryName) =>
        `${entryName}.${format === 'es' ? 'mjs' : 'cjs'}`,
    },
    rollupOptions: {
      external: [
        /^node:/,
        'acorn',
        // Bundle the public Parser export so Rollup removes htmlparser2's DOM
        // utilities and their second entities dependency before consumption.
        ...perDepsKeys,
        /^@module-federation\/enhanced\//,
        '@remix-run/router',
        /react-dom\/.*/,
        'react-router',
        'react-router/',
        'react-router/index.js',
        'react-router/dist/index.js',
        'react-router/dist/development/index.js',
        'react-router/dist/production/index.js',
        /^react-router\/.*/,
        'react-router-dom/',
        'react-router-dom/index.js',
        'react-router-dom/dist/index.js',
      ],
      plugins: [
        {
          name: 'modify-output-plugin',
          generateBundle(options, bundle) {
            // Older plugins and documented browser aliases address physical
            // filenames directly. Keep forwarding files without duplicating
            // the implementation or changing their browser/Node selection.
            for (const chunk of Object.values(bundle)) {
              if (chunk.type !== 'chunk' || !chunk.isEntry) continue;
              const esm = options.format === 'es';
              const lines = esm
                ? [`export * from './${chunk.fileName}';`]
                : [`module.exports = require('./${chunk.fileName}');`];
              if (esm && chunk.exports.includes('default')) {
                lines.push(`export { default } from './${chunk.fileName}';`);
              }
              this.emitFile({
                type: 'asset',
                fileName: `${chunk.name}.${esm ? 'es' : 'cjs'}.js`,
                source: `${lines.join('\n')}\n`,
              });
            }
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
            for (const fileName in bundle) {
              const chunk = bundle[fileName];
              if (fileName.includes('router-v6') && chunk.type === 'chunk') {
                chunk.code = chunk.code.replace(
                  // Match 'react-router-dom/' followed by single quotes, double quotes, or backticks, replacing only 'react-router-dom/' to react-router-v6 dist file structure
                  /react-router-dom\/(?=[\'\"\`])/g,
                  'react-router-dom/dist/index.js',
                );
              }

              if (fileName.includes('router-v7') && chunk.type === 'chunk') {
                // Replace 'react-router' with the correct v7 dist path based on environment
                const isProduction = process.env.NODE_ENV === 'production';
                const distPath = isProduction
                  ? 'react-router/dist/production/index.js'
                  : 'react-router/dist/development/index.js';

                chunk.code = chunk.code.replace(
                  /from\s+['"`]react-router['"`]/g,
                  `from '${distPath}'`,
                );
                chunk.code = chunk.code.replace(
                  /export\s+\*\s+from\s+['"`]react-router['"`]/g,
                  `export * from '${distPath}'`,
                );
              }

              if (fileName.includes('router-v5') && chunk.type === 'chunk') {
                chunk.code = chunk.code.replace(
                  // Match 'react-router-dom/' followed by single quotes, double quotes, or backticks, replacing only 'react-router-dom/' to react-router-v5 dist file structure
                  /react-router-dom\/(?=[\'\"\`])/g,
                  'react-router-dom/index.js',
                );
              }
            }
          },
        },
      ],
    },
    minify: false,
  },
  define: {
    __APP_VERSION__: JSON.stringify(packageJson.version),
  },
});
