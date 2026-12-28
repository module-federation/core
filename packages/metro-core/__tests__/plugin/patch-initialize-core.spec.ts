import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import { afterEach, beforeEach, describe, expect, it } from '@rstest/core';
import { createBabelTransformer } from '../../src/plugin/babel-transformer';

const require = createRequire(import.meta.url);
const { transformSync } = require('@babel/core');
const patchInitializeCore = require('../../babel-plugin/patch-initialize-core');

function transform(filename: string) {
  const result = transformSync(
    `
      'use strict';
      require('./setUpGlobals');
    `,
    {
      babelrc: false,
      configFile: false,
      filename,
      plugins: [patchInitializeCore],
    },
  );

  return result?.code ?? '';
}

describe('patch-initialize-core babel plugin', () => {
  it.each([
    '/repo/node_modules/react-native/Libraries/Core/InitializeCore.js',
    'C:\\repo\\node_modules\\react-native\\Libraries\\Core\\InitializeCore.js',
    '/repo/node_modules/react-native/src/setup-env.js',
    'C:\\repo\\node_modules\\react-native\\src\\setup-env.js',
    'node_modules/react-native/src/setup-env.js',
    '/repo/node_modules/.pnpm/react-native@0.89.1/node_modules/react-native/src/setup-env.js',
  ])('injects init-host into %s', (filename) => {
    const code = transform(filename);

    expect(code).toMatch(/^'use strict';\s*require\("mf:init-host"\);/);
    expect(code.match(/mf:init-host/g)).toHaveLength(1);
  });

  it.each([
    '/repo/src/setup-env.js',
    '/repo/node_modules/my-react-native/src/setup-env.js',
    '/repo/node_modules/react-native/src/private/setup-env.js',
    '/repo/node_modules/react-native/src/setup-env.js.flow',
    '/repo/node_modules/react-native-macos/src/setup-env.js',
    '/repo/node_modules/react-native/Libraries/Core/InitializeCore.js.flow',
    '/repo/node_modules/react-native/Libraries/Core/setUpGlobals.js',
  ])('leaves %s unchanged', (filename) => {
    expect(transform(filename)).not.toContain('mf:init-host');
  });
});

// RN >= 0.87 runs `react-native/setup-env` before the main module. Its
// environment setup reaches `react` through LogBox and HMRClient, which the
// host only serves after `mf:init-host` registered the shared modules.
const SETUP_ENV = 'node_modules/react-native/src/setup-env.js';
const INITIALIZE_CORE =
  'node_modules/react-native/Libraries/Core/InitializeCore.js';
const SETUP_ENVIRONMENT =
  'node_modules/react-native/src/private/setup/setUpDefaultReactNativeEnvironment.js';

const SOURCES: Record<string, string> = {
  [SETUP_ENV]: `'use strict';
'use client';
require('./private/setup/setUpDefaultReactNativeEnvironment').default();
`,
  [SETUP_ENVIRONMENT]: `exports.default = function () {
  global.startup.push('environment');
  require('react');
};
`,
  [INITIALIZE_CORE]: `'use client';
'use strict';
require('../../src/setup-env');
`,
  'mf/init-host.js': `global.startup.push('init-host');
global.registry = { react: 'shared react' };
`,
  'mf/shared/react.js': `if (!global.registry) throw new Error('Module react not found in registry');
module.exports = global.registry.react;
`,
  'index.js': `require('react-native/Libraries/Core/InitializeCore');
global.startup.push('main');
`,
};

// RN <= 0.86 runs InitializeCore itself before the main module.
const LEGACY_SOURCES: Record<string, string> = {
  ...SOURCES,
  [INITIALIZE_CORE]: `'use strict';
global.startup.push('environment');
require('react');
`,
};

const DEPENDENCIES: Record<string, string> = {
  './private/setup/setUpDefaultReactNativeEnvironment': SETUP_ENVIRONMENT,
  '../../src/setup-env': SETUP_ENV,
  'react-native/Libraries/Core/InitializeCore': INITIALIZE_CORE,
  'mf:init-host': 'mf/init-host.js',
  react: 'mf/shared/react.js',
};

describe('host startup with unstable_patchInitializeCore', () => {
  const resolveFromMetro = (name: string) =>
    require.resolve(name, { paths: [require.resolve('metro')] });
  const worker = require(resolveFromMetro('metro-transform-worker'));
  const { addParamsToDefineCall } = require(
    resolveFromMetro('metro-transform-plugins'),
  );
  const metroRequire = fs.readFileSync(
    resolveFromMetro('metro-runtime/src/polyfills/require.js'),
    'utf8',
  );
  let tmpDirPath: string;

  beforeEach(() => {
    tmpDirPath = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-startup-'));
  });
  afterEach(() => {
    fs.rmSync(tmpDirPath, { recursive: true, force: true });
  });

  // Transforms the files like Metro does with the generated transformer, then
  // runs the pre-main modules and the main module with Metro's require.
  async function start(
    sources: Record<string, string>,
    runBeforeMain: string[],
    enableInitializeCorePatching = true,
  ) {
    const projectRoot = process.cwd();
    const { transformer } =
      await require('metro-config').getDefaultConfig(projectRoot);
    const config = {
      ...transformer,
      globalPrefix: '',
      babelTransformerPath: createBabelTransformer({
        blacklistedPaths: [],
        federationConfig: {
          name: 'host',
          filename: 'remoteEntry.js',
          remotes: {},
          exposes: {},
          shared: {},
          shareStrategy: 'loaded-first',
          plugins: [],
        },
        originalBabelTransformerPath: resolveFromMetro(
          'metro-babel-transformer',
        ),
        tmpDirPath,
        enableInitializeCorePatching,
        enableRuntimeRequirePatching: false,
      }),
    };
    const files = Object.keys(sources);
    const modules: string[] = [];
    const dependencies: Record<string, string[]> = {};
    for (const [id, file] of files.entries()) {
      const { output, dependencies: deps } = await worker.transform(
        config,
        projectRoot,
        file,
        Buffer.from(sources[file]),
        {
          dev: true,
          type: 'module',
          platform: 'android',
          minify: false,
          inlineRequires: false,
          experimentalImportSupport: false,
          unstable_transformProfile: 'default',
          customTransformOptions: {},
        },
      );
      dependencies[file] = deps.map((dep: { name: string }) => dep.name);
      const depIds = dependencies[file].map((name) =>
        files.indexOf(DEPENDENCIES[name]),
      );
      modules.push(addParamsToDefineCall(output[0].data.code, id, depIds));
    }
    const context: Record<string, any> = {
      __DEV__: true,
      __METRO_GLOBAL_PREFIX__: '',
      startup: [],
    };
    context.global = context;
    runInNewContext(
      [
        `(function (global) {${metroRequire}\n})(global);`,
        ...modules,
        ...[...runBeforeMain, 'index.js'].map(
          (file) => `__r(${files.indexOf(file)});`,
        ),
      ].join('\n'),
      context,
    );
    return { startup: context.startup as string[], dependencies };
  }

  it('initializes the host before react-native/setup-env (RN >= 0.87)', async () => {
    const { startup } = await start(SOURCES, [SETUP_ENV]);

    expect(startup).toEqual(['init-host', 'environment', 'main']);
  });

  it('initializes the host once when both startup modules run first', async () => {
    const { startup } = await start(SOURCES, [SETUP_ENV, INITIALIZE_CORE]);

    expect(startup).toEqual(['init-host', 'environment', 'main']);
  });

  it('initializes the host before InitializeCore (RN <= 0.86)', async () => {
    const { startup } = await start(LEGACY_SOURCES, [INITIALIZE_CORE]);

    expect(startup).toEqual(['init-host', 'environment', 'main']);
  });

  it('leaves startup modules unchanged when the flag is disabled', async () => {
    // withModuleFederation prepends init-host to the pre-main modules instead
    const { startup, dependencies } = await start(
      SOURCES,
      ['mf/init-host.js', SETUP_ENV],
      false,
    );

    expect(startup).toEqual(['init-host', 'environment', 'main']);
    expect(dependencies[SETUP_ENV]).not.toContain('mf:init-host');
    expect(dependencies[INITIALIZE_CORE]).not.toContain('mf:init-host');
  });
});
