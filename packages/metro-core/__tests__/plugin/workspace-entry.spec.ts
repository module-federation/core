import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { expect, it } from '@rstest/core';
import { withModuleFederation } from '../../src/plugin';

const localRequire = createRequire(import.meta.url);
const metroRequire = createRequire(localRequire.resolve('metro'));

it('runs Federation startup before the app for a workspace entry', async () => {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'metro-entry-')),
  );
  const project = path.join(root, 'apps/My App');
  const write = (name: string, contents: string) => {
    const file = path.join(project, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, contents);
  };
  const argv = [...process.argv];
  try {
    write('package.json', '{"name":"host","main":"index.js"}');
    write('index.js', 'globalThis.events.push("app")');
    write(
      'babel.config.json',
      JSON.stringify({
        presets: [localRequire.resolve('@babel/preset-typescript')],
        plugins: [
          localRequire.resolve('@babel/plugin-transform-modules-commonjs', {
            paths: [localRequire.resolve('@babel/preset-env')],
          }),
        ],
      }),
    );
    write('node_modules/react/index.js', 'module.exports = {}');
    write('node_modules/react-native/index.js', 'module.exports = {}');
    write(
      'node_modules/react-native/Libraries/Network/RCTNetworking.js',
      'module.exports = {}',
    );
    write(
      'node_modules/@module-federation/runtime/index.js',
      `
      exports.init = ({name}) => ({initializeSharing() {globalThis.events.push(name); return []}});
      exports.loadShareSync = () => () => ({});
    `,
    );
    write(
      'node_modules/@expo/metro-runtime/src/async-require/buildAsyncRequire.js',
      'exports.buildAsyncRequire = () => {}',
    );

    const config = await localRequire('metro-config').getDefaultConfig(project);
    const modules = path.dirname(
      localRequire.resolve('../../src/modules/metroCorePlugin.ts'),
    );
    config.watchFolders = [
      root,
      modules,
      path.dirname(metroRequire.resolve('metro-runtime/package.json')),
    ];
    config.maxWorkers = 1;
    config.resolver.useWatchman = false;
    config.resolver.nodeModulesPaths = [path.join(project, 'node_modules')];
    config.reporter = { update() {} };
    config.transformer.babelTransformerPath = metroRequire.resolve(
      config.transformer.babelTransformerPath,
    );
    config.transformer.asyncRequireModulePath = metroRequire.resolve(
      'metro-runtime/src/modules/asyncRequire',
    );
    config.server.unstable_serverRoot = root;
    config.server.port = 0;
    config.server.rewriteRequestUrl = (url: string) =>
      url.replace(
        '/.expo/.virtual-metro-entry.bundle',
        '/apps/My App/index.bundle',
      );
    process.argv[2] = 'start';
    const augmented = withModuleFederation(
      config,
      {
        name: 'host',
        shared: {
          react: { version: '19.0.0' },
          'react-native': { version: '0.80.0' },
        },
      },
      { flags: { unstable_patchRuntimeRequire: true } },
    );
    const server = await localRequire('metro').runServer(augmented, {
      host: '127.0.0.1',
      watch: false,
    });
    try {
      for (const entry of [
        '/.expo/.virtual-metro-entry.bundle',
        '/index.bundle',
      ]) {
        const response = await fetch(
          `http://127.0.0.1:${server.address().port}${entry}?platform=ios&dev=false`,
        );
        const body = await response.text();
        expect(response.status, body.slice(0, 1000)).toBe(200);
        const events: string[] = [];
        runInNewContext(body, { events, console, setTimeout, clearTimeout });
        expect(events).toEqual(['host', 'app']);
      }
    } finally {
      await new Promise<void>((resolve) => server.close(resolve));
    }
  } finally {
    process.argv = argv;
    fs.rmSync(root, { recursive: true, force: true });
  }
}, 30000);
