import { defineConfig } from 'tsdown';
import {
  createDualFormatConfig,
  packageDirFromMetaUrl,
} from '../../tools/scripts/tsdown/config-helpers.mjs';

const packageDir = packageDirFromMetaUrl(import.meta.url);

export default defineConfig([
  {
    ...createDualFormatConfig({
      name: 'webpack-bundler-runtime-build',
      packageDir,
      entry: {
        index: 'src/index.ts',
        constant: 'src/constant.ts',
        bundler: 'src/bundler.ts',
        compose: 'src/compose.ts',
        'adapters/remotes': 'src/adapters/remotes.ts',
        'adapters/consumes': 'src/adapters/consumes.ts',
        'adapters/share-scope': 'src/adapters/share-scope.ts',
        'adapters/container': 'src/adapters/container.ts',
      },
      external: ['@module-federation/*', 'webpack'],
      dts: {
        resolver: 'tsc',
      },
      copyLicense: true,
      unbundle: true,
    }),
    outputOptions: {
      exports: 'named',
    },
  },
  {
    ...createDualFormatConfig({
      // Both output groups must match the package build script's filter.
      name: 'webpack-bundler-runtime-build',
      packageDir,
      // Preserve the deep entries shipped through the package's catchall export.
      entry: {
        'error-codes': 'src/compat/error-codes.ts',
        getShortErrorMsg: 'src/compat/getShortErrorMsg.ts',
      },
      outDir: 'dist/error-codes/dist',
      external: ['@module-federation/*'],
      dts: {
        resolver: 'tsc',
      },
      unbundle: true,
    }),
    outputOptions: {
      exports: 'named',
      // These published CommonJS helpers have ordinary data exports.
      esModule: false,
      generatedCode: { symbols: false },
    },
  },
]);
