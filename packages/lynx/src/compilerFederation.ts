import { createRequire } from 'node:module';

import type {
  Compiler,
  ModuleFederationPluginOptions,
  WebpackPluginInstance,
} from '@rspack/core';

const require = createRequire(import.meta.url);

interface CompilerModuleFederationPlugin extends WebpackPluginInstance {
  _options: ModuleFederationPluginOptions;
}

export const createCompilerModuleFederationPlugin = (
  options: ModuleFederationPluginOptions,
): CompilerModuleFederationPlugin => ({
  _options: options,
  apply(compiler: Compiler) {
    new compiler.webpack.container.ModuleFederationPlugin({
      ...options,
      implementation:
        options.implementation ??
        require.resolve('@module-federation/runtime-tools'),
    }).apply(compiler);
  },
});
