import { pluginReactLynx } from '@lynx-js/react-rsbuild-plugin';
import { defineConfig } from '@lynx-js/rspeedy';

import {
  createWebRemoteFederationPlugin,
  resolveAliases,
  resolveOutputRoot,
} from './federation.config.mjs';

export const createWebRemote = (name, directory) =>
  defineConfig({
    plugins: [
      pluginReactLynx({
        defaultDisplayLinear: false,
        engineVersion: '3.9',
        experimental_isLazyBundle: true,
      }),
      createWebRemoteFederationPlugin(name),
    ],
    source: {
      entry: {
        bootstrap: './src/remote-ui/bootstrap.ts',
      },
    },
    environments: {
      web: {},
    },
    output: {
      assetPrefix: 'auto',
      cleanDistPath: false,
      distPath: {
        root: resolveOutputRoot(directory),
      },
      minify: false,
    },
    resolve: {
      alias: resolveAliases,
    },
    splitChunks: false,
  });

export default createWebRemote('catalog', 'remote-web');
