import path from 'node:path';
import { defineConfig, defineProject } from '@rstest/core';
import { pluginReact } from '@rsbuild/plugin-react';

const sharedDefines = {
  __DEV__: true,
  __TEST__: true,
  __BROWSER__: false,
  __VERSION__: '"unknown"',
  __APP_VERSION__: '"0.0.0"',
};

const sharedExtensions = ['.mjs', '.js', '.ts', '.jsx', '.tsx', '.json'];

const nodeOnlySpecs = [
  path.resolve(__dirname, 'src/ssr-stream/**/*.spec.ts'),
  path.resolve(__dirname, 'src/service/**/*.spec.ts'),
  path.resolve(__dirname, '__tests__/reactRemote-host-hydration.spec.tsx'),
  path.resolve(__dirname, '__tests__/reactRemote-ssr.spec.tsx'),
  path.resolve(__dirname, '__tests__/service-runtime.spec.ts'),
];

export default defineConfig({
  projects: [
    defineProject({
      name: 'dom',
      plugins: [pluginReact()],
      source: {
        define: sharedDefines,
      },
      resolve: {
        extensions: sharedExtensions,
      },
      testEnvironment: 'jsdom',
      include: [
        path.resolve(__dirname, 'src/**/*.spec.ts'),
        path.resolve(__dirname, 'src/**/*.spec.tsx'),
        path.resolve(__dirname, '__tests__/**/*.spec.ts'),
        path.resolve(__dirname, '__tests__/**/*.spec.tsx'),
      ],
      exclude: nodeOnlySpecs,
      globals: true,
      testTimeout: 15000,
      setupFiles: [path.resolve(__dirname, '__tests__/setupTests.ts')],
    }),
    defineProject({
      name: 'node',
      plugins: [pluginReact()],
      source: {
        define: sharedDefines,
      },
      resolve: {
        extensions: sharedExtensions,
      },
      testEnvironment: 'node',
      include: nodeOnlySpecs,
      globals: true,
      testTimeout: 15000,
    }),
  ],
});
