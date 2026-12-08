import path from 'node:path';
import type { CustomResolutionContext, CustomResolver } from 'metro-resolver';
import { describe, expect, it, rs } from '@rstest/core';
import { createResolveRequest } from '../../src/plugin/resolver';
import type { ModuleFederationConfigNormalized } from '../../src/types';
import type { VirtualModuleManager } from '../../src/utils';

type SharedResolutionCase = {
  sharedName: string;
  importName: string;
  expectedFileName: string;
};

function createConfig(
  sharedName: string,
  importName: string,
): ModuleFederationConfigNormalized {
  return {
    name: 'mini',
    filename: 'mini.bundle',
    remotes: {},
    exposes: {},
    shared: {
      [sharedName]: {
        singleton: true,
        eager: false,
        import: importName,
        version: '0.80.0',
        requiredVersion: '0.80.0',
      },
    },
    shareStrategy: 'loaded-first',
    plugins: [],
    dts: false,
  };
}

function createPaths(projectDir: string, tmpDir: string) {
  return {
    asyncRequire: path.join(projectDir, 'asyncRequire.ts'),
    hostEntry: path.join(tmpDir, 'index.js'),
    initHost: path.join(tmpDir, 'init-host.js'),
    originalEntry: path.join(projectDir, 'index.js'),
    remoteEntry: path.join(tmpDir, 'mini.js'),
    remoteHMRSetup: path.join(tmpDir, 'remote-hmr.js'),
    remoteModuleRegistry: path.join(tmpDir, 'remote-module-registry.js'),
    projectDir,
    tmpDir,
    expoVirtualEnv: path.join(tmpDir, 'expo-virtual-env.js'),
    snapshotExpoDevEnv: false,
  };
}

function createResolverContext(
  originModulePath: string,
  resolveRequest: CustomResolver,
): CustomResolutionContext {
  return {
    assetExts: [],
    allowHaste: false,
    customResolverOptions: {},
    disableHierarchicalLookup: false,
    doesFileExist: () => false,
    fileSystemLookup: () => ({ exists: false }),
    getPackage: () => null,
    getPackageForModule: () => null,
    mainFields: [],
    nodeModulesPaths: [],
    originModulePath,
    preferNativePlatform: false,
    redirectModulePath: (modulePath) => modulePath,
    resolveAsset: () => undefined,
    resolveHasteModule: () => undefined,
    resolveHastePackage: () => undefined,
    resolveRequest,
    sourceExts: [],
    unstable_conditionNames: [],
    unstable_conditionsByPlatform: {},
    unstable_enablePackageExports: false,
    unstable_logWarning: () => undefined,
  };
}

function createSharedResolverFixture({
  sharedName,
  importName,
}: Omit<SharedResolutionCase, 'expectedFileName'>) {
  const projectDir = '/project';
  const tmpDir = path.join(projectDir, 'node_modules', '.mf-metro');
  const config = createConfig(sharedName, importName);
  const fallbackResolver = rs.fn<CustomResolver>(() => ({
    type: 'sourceFile',
    filePath: '/fallback.js',
  }));
  const context = createResolverContext(
    path.join(projectDir, 'src', 'App.tsx'),
    fallbackResolver,
  );
  const vmManager: Pick<VirtualModuleManager, 'registerVirtualModule'> = {
    registerVirtualModule: rs.fn(),
  };

  const resolveRequest = createResolveRequest({
    isRemote: false,
    hacks: {
      patchHMRClient: false,
      patchInitializeCore: false,
    },
    options: config,
    paths: createPaths(projectDir, tmpDir),
    vmManager,
  });

  return {
    context,
    fallbackResolver,
    resolveRequest,
    vmManager,
  };
}

function createBaseConfig(): ModuleFederationConfigNormalized {
  return {
    name: 'mini',
    filename: 'mini.bundle',
    remotes: {},
    exposes: {},
    shared: {},
    shareStrategy: 'loaded-first',
    plugins: [],
    dts: false,
  };
}

describe('createResolveRequest', () => {
  it('serves a build-scoped Expo development env snapshot', () => {
    const projectDir = '/project';
    const tmpDir = path.join(projectDir, 'node_modules', '.mf-metro');
    const vmManager: Pick<VirtualModuleManager, 'registerVirtualModule'> = {
      registerVirtualModule: rs.fn(),
    };
    const resolveRequest = createResolveRequest({
      isRemote: false,
      hacks: { patchHMRClient: false, patchInitializeCore: false },
      options: createBaseConfig(),
      paths: {
        ...createPaths(projectDir, tmpDir),
        snapshotExpoDevEnv: true,
      },
      vmManager,
    });
    const context = createResolverContext(
      path.join(projectDir, 'index.js'),
      rs.fn(),
    );

    expect(resolveRequest(context, 'expo/virtual/env', 'ios')).toEqual({
      type: 'sourceFile',
      filePath: path.join(tmpDir, 'expo-virtual-env.js'),
    });
    expect(vmManager.registerVirtualModule).toHaveBeenCalledWith(
      path.join(tmpDir, 'expo-virtual-env.js'),
      expect.any(Function),
    );
  });

  it.each([
    {
      sharedName: 'networking',
      importName: 'react-native/Libraries/Network/RCTNetworking',
      expectedFileName: 'networking.js',
    },
    {
      sharedName: 'lodash',
      importName: 'lodash',
      expectedFileName: 'lodash.js',
    },
    {
      sharedName: 'design/system',
      importName: '@acme/design-system',
      expectedFileName: 'design_system.js',
    },
  ])(
    'resolves $importName through the virtual shared module for $sharedName',
    ({ sharedName, importName, expectedFileName }) => {
      const expectedPath = path.join(
        '/project',
        'node_modules',
        '.mf-metro',
        'shared',
        expectedFileName,
      );

      const { context, fallbackResolver, resolveRequest, vmManager } =
        createSharedResolverFixture({ sharedName, importName });

      const resolved = resolveRequest(context, importName, 'ios');

      expect(resolved).toEqual({
        type: 'sourceFile',
        filePath: expectedPath,
      });

      // The resolver also registers the virtual module it returns. The path
      // must stay keyed by sharedName, while the generated code loads the
      // actual package import that Metro resolved.
      const [[registeredPath, registeredModule]] = rs.mocked(
        vmManager.registerVirtualModule,
      ).mock.calls;
      expect(registeredPath).toBe(expectedPath);
      expect(registeredModule()).toContain(
        `getModuleFromRegistry("${importName}")`,
      );
      expect(fallbackResolver).not.toHaveBeenCalled();
    },
  );

  it('patches HMRClient when Metro resolves it with Windows separators', () => {
    const projectDir = '/project';
    const tmpDir = path.join(projectDir, 'node_modules', '.mf-metro');
    const fallbackResolver = rs.fn<CustomResolver>(() => ({
      type: 'sourceFile',
      filePath:
        'C:\\project\\node_modules\\react-native\\Libraries\\Utilities\\HMRClient.js',
    }));
    const context = createResolverContext(
      path.join(projectDir, 'src', 'App.tsx'),
      fallbackResolver,
    );
    const vmManager: Pick<VirtualModuleManager, 'registerVirtualModule'> = {
      registerVirtualModule: rs.fn(),
    };

    const resolveRequest = createResolveRequest({
      isRemote: false,
      hacks: {
        patchHMRClient: true,
        patchInitializeCore: false,
      },
      options: createBaseConfig(),
      paths: createPaths(projectDir, tmpDir),
      vmManager,
      customResolver: fallbackResolver,
    });

    const resolved = resolveRequest(context, 'HMRClient', 'android');

    expect(resolved).toEqual({
      type: 'sourceFile',
      filePath: expect.stringContaining(path.join('modules', 'HMRClient.ts')),
    });
  });

  it.each([
    {
      label: "React Native's getDevServer",
      segments: ['react-native', 'Libraries', 'Core', 'Devtools'],
      file: 'getDevServer.js',
    },
    {
      label: "Expo's getDevServer source",
      segments: ['expo', 'src', 'utils'],
      file: 'getDevServer.native.ts',
    },
    {
      label: "Expo's getDevServer build",
      segments: ['expo', 'build', 'utils'],
      file: 'getDevServer.native.js',
    },
  ])('replaces $label in a remote', ({ segments, file }) => {
    const projectDir = '/project';
    const tmpDir = path.join(projectDir, 'node_modules', '.mf-metro');
    const fallbackResolver = rs.fn<CustomResolver>(() => ({
      type: 'sourceFile',
      filePath: path.join(projectDir, 'node_modules', ...segments, file),
    }));
    const context = createResolverContext(
      path.join(projectDir, 'src', 'App.tsx'),
      fallbackResolver,
    );
    const vmManager: Pick<VirtualModuleManager, 'registerVirtualModule'> = {
      registerVirtualModule: rs.fn(),
    };

    const resolveRequest = createResolveRequest({
      isRemote: true,
      hacks: {
        patchHMRClient: false,
        patchInitializeCore: false,
      },
      options: createBaseConfig(),
      paths: createPaths(projectDir, tmpDir),
      vmManager,
      customResolver: fallbackResolver,
    });

    const resolved = resolveRequest(context, '../utils/getDevServer', 'ios');

    expect(resolved).toEqual({
      type: 'sourceFile',
      filePath: expect.stringContaining(
        path.join('modules', 'getDevServer.ts'),
      ),
    });
  });

  it.each([
    {
      label: 'the host native dev server',
      isRemote: false,
      platform: 'ios',
      filePath: '/project/node_modules/expo/src/utils/getDevServer.native.ts',
      replace: false,
    },
    {
      label: 'the remote web dev server',
      isRemote: true,
      platform: 'web',
      filePath: '/project/node_modules/expo/src/utils/getDevServer.web.ts',
      replace: false,
    },
    {
      label: 'an unrelated package with the same module name',
      isRemote: true,
      platform: 'android',
      filePath: '/project/node_modules/other/src/utils/getDevServer.native.ts',
      replace: false,
    },
    {
      label: 'an application module with the same name',
      isRemote: true,
      platform: 'android',
      filePath: '/project/src/utils/getDevServer.native.ts',
      replace: false,
    },
    {
      label: 'the remote native dev server with Windows pnpm paths',
      isRemote: true,
      platform: 'android',
      filePath:
        'C:\\project\\node_modules\\.pnpm\\expo@58.1.0\\node_modules\\expo\\build\\utils\\getDevServer.native.js',
      replace: true,
    },
  ])(
    'keeps the replacement scoped for $label',
    ({ isRemote, platform, filePath, replace }) => {
      const projectDir = '/project';
      const tmpDir = path.join(projectDir, 'node_modules', '.mf-metro');
      const fallbackResolver = rs.fn<CustomResolver>(() => ({
        type: 'sourceFile',
        filePath,
      }));
      const context = createResolverContext(
        path.join(projectDir, 'src', 'App.tsx'),
        fallbackResolver,
      );
      const resolveRequest = createResolveRequest({
        isRemote,
        hacks: { patchHMRClient: false, patchInitializeCore: false },
        options: createBaseConfig(),
        paths: createPaths(projectDir, tmpDir),
        vmManager: { registerVirtualModule: rs.fn() },
        customResolver: fallbackResolver,
      });

      expect(
        resolveRequest(context, '../utils/getDevServer', platform),
      ).toEqual({
        type: 'sourceFile',
        filePath: replace
          ? expect.stringContaining(path.join('modules', 'getDevServer.ts'))
          : filePath,
      });
      expect(fallbackResolver).toHaveBeenCalledExactlyOnceWith(
        context,
        '../utils/getDevServer',
        platform,
      );
    },
  );
});
