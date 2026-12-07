import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ConfigT } from 'metro-config';
import type { CustomResolver, Resolution } from 'metro-resolver';
import { afterAll, afterEach, describe, expect, it } from '@rstest/core';
import {
  loadExpoEnv,
  withExpoCliDefaults,
} from '../../../src/commands/utils/expo';

type ResolutionContext = Parameters<CustomResolver>[0];

function writeFile(filePath: string, contents: string) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, contents);
}

describe('Expo CLI defaults for the bundle commands', () => {
  const tmpDir = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'mf-metro-expo-')),
  );

  // pnpm layout: the project links to expo in the store, and the dependencies
  // of expo are only installed next to it there
  const storeModules = path.join(tmpDir, 'store/expo/node_modules');
  const expoDir = path.join(storeModules, 'expo');
  const streamsPolyfill = path.join(expoDir, 'virtual/streams.js');
  writeFile(
    path.join(expoDir, 'package.json'),
    JSON.stringify({
      name: 'expo',
      dependencies: { '@babel/runtime': '*', '@expo/env': '*' },
      peerDependencies: { react: '*', 'react-native-webview': '*' },
      peerDependenciesMeta: { 'react-native-webview': { optional: true } },
    }),
  );
  writeFile(streamsPolyfill, '');
  for (const name of ['@babel/runtime', 'react-native-webview', 'react']) {
    writeFile(path.join(storeModules, name, 'package.json'), '{}');
    writeFile(path.join(storeModules, name, 'index.js'), '');
  }
  writeFile(path.join(storeModules, '@babel/runtime/helpers/extends.js'), '');
  writeFile(path.join(storeModules, '@expo/env/package.json'), '{}');
  writeFile(
    path.join(storeModules, '@expo/env/index.js'),
    `exports.loadProjectEnv = (projectRoot, { mode }) => {
      process.env.EXPO_PUBLIC_FIXTURE = projectRoot + ':' + mode;
    };`,
  );

  const expoProject = path.join(tmpDir, 'project');
  fs.mkdirSync(path.join(expoProject, 'node_modules'), { recursive: true });
  fs.symlinkSync(
    expoDir,
    path.join(expoProject, 'node_modules/expo'),
    'junction',
  );

  const bareProject = path.join(tmpDir, 'bare');
  fs.mkdirSync(bareProject);

  afterAll(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  afterEach(() => {
    delete process.env.EXPO_PUBLIC_FIXTURE;
  });

  function createConfig(
    projectRoot: string,
    overrides: {
      polyfills?: string[];
      resolveRequest?: CustomResolver;
    } = {},
  ) {
    return {
      projectRoot,
      resolver: { resolveRequest: overrides.resolveRequest },
      serializer: {
        getPolyfills: () => overrides.polyfills ?? ['/polyfills/console.js'],
      },
      server: { unstable_serverRoot: tmpDir },
    } as unknown as ConfigT;
  }

  // Metro's own resolution, reduced to the node_modules lookup from the
  // importing module
  const resolveFromOrigin: CustomResolver = (context, moduleName) => {
    let dir = path.dirname(context.originModulePath);
    while (dir.startsWith(tmpDir)) {
      const base = path.join(dir, 'node_modules', moduleName);
      const filePath = [`${base}.js`, path.join(base, 'index.js')].find(
        (candidate) => fs.existsSync(candidate),
      );
      if (filePath) {
        return { type: 'sourceFile', filePath };
      }
      dir = path.dirname(dir);
    }
    throw new Error(`Cannot find module '${moduleName}'`);
  };

  function resolve(config: ConfigT, moduleName: string) {
    const context = {
      originModulePath: path.join(expoProject, 'index.js'),
      resolveRequest: resolveFromOrigin,
    } as unknown as ResolutionContext;
    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    return config.resolver.resolveRequest!(context, moduleName, 'ios');
  }

  it('resolves the dependencies of expo that the project cannot resolve', () => {
    const config = withExpoCliDefaults(createConfig(expoProject));

    expect(resolve(config, '@babel/runtime/helpers/extends')).toEqual({
      type: 'sourceFile',
      filePath: path.join(storeModules, '@babel/runtime/helpers/extends.js'),
    });
    // an optional peer dependency can be installed next to expo only
    expect(resolve(config, 'react-native-webview')).toEqual({
      type: 'sourceFile',
      filePath: path.join(storeModules, 'react-native-webview/index.js'),
    });
  });

  it('reports the original failure for a module that expo does not depend on', () => {
    const config = withExpoCliDefaults(createConfig(expoProject));

    // a required peer dependency has to be installed by the project
    expect(() => resolve(config, 'react')).toThrow(
      /Cannot find module 'react'/,
    );
    expect(() => resolve(config, 'left-pad')).toThrow(
      /Cannot find module 'left-pad'/,
    );
  });

  it("prefers the resolution of the project's own resolver", () => {
    const resolution: Resolution = {
      type: 'sourceFile',
      filePath: '/shared/runtime.js',
    };
    const config = withExpoCliDefaults(
      createConfig(expoProject, {
        resolveRequest: () => resolution,
      }),
    );

    expect(resolve(config, '@babel/runtime/helpers/extends')).toBe(resolution);
  });

  it("adds Expo's streams polyfill to a host once", () => {
    const getPolyfills = (polyfills: string[]) =>
      withExpoCliDefaults(
        createConfig(expoProject, { polyfills }),
      ).serializer.getPolyfills({ platform: 'ios' });

    expect(getPolyfills(['/polyfills/console.js'])).toEqual([
      '/polyfills/console.js',
      streamsPolyfill,
    ]);
    expect(getPolyfills(['/polyfills/console.js', streamsPolyfill])).toEqual([
      '/polyfills/console.js',
      streamsPolyfill,
    ]);
    // the plugin removes the polyfills of a remote
    expect(getPolyfills([])).toEqual([]);
  });

  it('serves from the project, where the bundle expects its assets', () => {
    const config = withExpoCliDefaults(createConfig(expoProject));

    expect(config.server.unstable_serverRoot).toBe(expoProject);
  });

  it('leaves the config of a project without expo as is', () => {
    const config = createConfig(bareProject);

    expect(withExpoCliDefaults(config)).toBe(config);
  });

  it('loads the env files of the mode that is bundled', () => {
    loadExpoEnv(expoProject, false);
    expect(process.env.EXPO_PUBLIC_FIXTURE).toBe(`${expoProject}:production`);

    loadExpoEnv(expoProject, true);
    expect(process.env.EXPO_PUBLIC_FIXTURE).toBe(`${expoProject}:development`);
  });
});
