import path from 'node:path';
import type { CustomResolver, Resolution } from 'metro-resolver';
import type { ModuleFederationConfigNormalized } from '../types';
import type { VirtualModuleManager } from '../utils';
import {
  ASYNC_REQUIRE,
  EXPO_GET_DEV_SERVER_REGEX,
  EXPO_VIRTUAL_ENV,
  GET_DEV_SERVER_REGEX,
  HMR_CLIENT_REGEX,
  INIT_HOST,
  REMOTE_HMR_SETUP,
  REMOTE_MODULE_REGISTRY,
} from './constants';
import {
  getHostEntryModule,
  getInitHostModule,
  getRemoteEntryModule,
  getRemoteHMRSetupModule,
  getRemoteModule,
  getRemoteModuleRegistryModule,
} from './generators';
import {
  isUsingMFBundleCommand,
  removeExtension,
  toPosixPath,
} from './helpers';

interface CreateResolveRequestOptions {
  isRemote: boolean;
  hacks: {
    patchHMRClient: boolean;
    patchInitializeCore: boolean;
  };
  paths: {
    asyncRequire: string;
    hostEntry: string;
    initHost: string;
    originalEntry: string;
    remoteEntry: string;
    remoteHMRSetup: string;
    remoteModuleRegistry: string;
    projectDir: string;
    tmpDir: string;
    expoVirtualEnv: string;
    snapshotExpoDevEnv: boolean;
  };
  options: ModuleFederationConfigNormalized;
  vmManager: Pick<VirtualModuleManager, 'registerVirtualModule'>;
  customResolver?: CustomResolver;
}

export function createResolveRequest({
  vmManager,
  options,
  hacks,
  paths,
  isRemote,
  customResolver,
}: CreateResolveRequestOptions): CustomResolver {
  const hostEntry = removeExtension(paths.hostEntry);
  const remoteEntry = removeExtension(paths.remoteEntry);

  return function resolveRequest(context, moduleName, platform) {
    // Metro resolves bundle entries relative to the request's origin module.
    const entry = moduleName.startsWith('./')
      ? path.resolve(
          path.dirname(context.originModulePath),
          moduleName.replace(/\.js$/, ''),
        )
      : undefined;
    // virtual entrypoint for host
    if (entry === hostEntry) {
      const hostEntryGenerator = () =>
        getHostEntryModule(options, {
          originalEntry: paths.originalEntry,
          tmpDir: paths.tmpDir,
        });
      vmManager.registerVirtualModule(paths.hostEntry, hostEntryGenerator);
      return { type: 'sourceFile', filePath: paths.hostEntry };
    }

    // virtual entrypoint for remote containers
    if (entry === remoteEntry) {
      const remoteEntryGenerator = () =>
        getRemoteEntryModule(options, {
          tmpDir: paths.tmpDir,
          projectDir: paths.projectDir,
        });
      vmManager.registerVirtualModule(paths.remoteEntry, remoteEntryGenerator);
      return { type: 'sourceFile', filePath: paths.remoteEntry };
    }

    // virtual module: init-host
    if (moduleName === INIT_HOST) {
      const initHostGenerator = () => getInitHostModule(options);
      vmManager.registerVirtualModule(paths.initHost, initHostGenerator);
      return { type: 'sourceFile', filePath: paths.initHost };
    }

    // virtual module: remote-module-registry
    if (moduleName === REMOTE_MODULE_REGISTRY) {
      const registryGenerator = () => getRemoteModuleRegistryModule();
      vmManager.registerVirtualModule(
        paths.remoteModuleRegistry,
        registryGenerator,
      );
      return { type: 'sourceFile', filePath: paths.remoteModuleRegistry };
    }

    // virtual module: remote-hmr
    if (moduleName === REMOTE_HMR_SETUP) {
      const remoteHMRSetupGenerator = () => getRemoteHMRSetupModule();
      vmManager.registerVirtualModule(
        paths.remoteHMRSetup,
        remoteHMRSetupGenerator,
      );
      return { type: 'sourceFile', filePath: paths.remoteHMRSetup as string };
    }

    // module: async-require
    if (moduleName === ASYNC_REQUIRE) {
      return { type: 'sourceFile', filePath: paths.asyncRequire };
    }

    // Expo's development virtual env normally reads process.env at runtime.
    // In one-shot MF commands, serve a snapshot owned by this host/remote build
    // so shell-only values are present without mutating a shared realm env.
    if (paths.snapshotExpoDevEnv && moduleName === EXPO_VIRTUAL_ENV) {
      vmManager.registerVirtualModule(paths.expoVirtualEnv, () =>
        require('../commands/utils/expo').getExpoDevEnvModuleCode(),
      );
      return { type: 'sourceFile', filePath: paths.expoVirtualEnv };
    }

    // shared modules handling in init-host.js
    if ([paths.initHost].includes(context.originModulePath)) {
      // init-host contains definition of shared modules so we need to prevent
      // circular import of shared module, by allowing import shared dependencies directly
      return customResolver
        ? customResolver(context, moduleName, platform)
        : context.resolveRequest(context, moduleName, platform);
    }

    // shared modules handling in remote-entry.js
    if ([paths.remoteEntry].includes(context.originModulePath)) {
      const sharedModule = options.shared[moduleName];
      // import: false means that the module is marked as external
      if (sharedModule && sharedModule.import === false) {
        const sharedPath = getSharedPath(moduleName, paths.tmpDir);
        return { type: 'sourceFile', filePath: sharedPath };
      }
      return customResolver
        ? customResolver(context, moduleName, platform)
        : context.resolveRequest(context, moduleName, platform);
    }

    // remote modules
    for (const remoteName of Object.keys(options.remotes)) {
      if (moduleName.startsWith(remoteName + '/')) {
        const remotePath = getRemoteModulePath(moduleName, paths.tmpDir);
        const remoteGenerator = () => getRemoteModule(moduleName);
        vmManager.registerVirtualModule(remotePath, remoteGenerator);
        return { type: 'sourceFile', filePath: remotePath };
      }
    }

    // shared module handling
    for (const sharedName of Object.keys(options.shared)) {
      const importName = options.shared[sharedName].import || sharedName;
      // module import
      if (moduleName === importName) {
        // Resolve by the package that Metro is importing, but keep the virtual
        // file keyed by the shared config name. Manifest assets and bundle
        // hashes are indexed by sharedName, so using importName for the path
        // makes aliases like { sharedName: { import: importName } } miss their
        // manifest entry even though the generated module imports correctly.
        const sharedPath = getSharedPath(sharedName, paths.tmpDir);
        const sharedGenerator = () => getRemoteModule(importName);
        vmManager.registerVirtualModule(sharedPath, sharedGenerator);
        return { type: 'sourceFile', filePath: sharedPath };
      }
    }

    // replace getDevServer module in remote with our own implementation
    if (isRemote && moduleName.endsWith('getDevServer')) {
      const res = customResolver
        ? customResolver(context, moduleName, platform)
        : context.resolveRequest(context, moduleName, platform);
      const to = resolveModule('getDevServer.ts');
      // React Native's module, and Expo's own copy that its HMR client reads
      return [GET_DEV_SERVER_REGEX, EXPO_GET_DEV_SERVER_REGEX].reduce(
        (resolved, from) => replaceModule(from, to)(resolved),
        res,
      );
    }

    // replace HMRClient module with HMRClientShim when using bundle commands
    if (isUsingMFBundleCommand() && moduleName.endsWith('HMRClient')) {
      const res = customResolver
        ? customResolver(context, moduleName, platform)
        : context.resolveRequest(context, moduleName, platform);
      const from = HMR_CLIENT_REGEX;
      const to = resolveModule('HMRClientShim.ts');
      return replaceModule(from, to)(res);
    }

    // patch HMRClient module for older versions of React Native
    // this is needed for avoiding HMR errors between multiple dev servers
    if (
      hacks.patchHMRClient &&
      moduleName.endsWith('HMRClient') &&
      context.originModulePath !== resolveModule('HMRClient.ts')
    ) {
      const res = customResolver
        ? customResolver(context, moduleName, platform)
        : context.resolveRequest(context, moduleName, platform);
      const from = HMR_CLIENT_REGEX;
      const to = resolveModule('HMRClient.ts');
      // replace HMRClient with our own
      return replaceModule(from, to)(res);
    }

    return customResolver
      ? customResolver(context, moduleName, platform)
      : context.resolveRequest(context, moduleName, platform);
  };
}

function getSharedPath(name: string, dir: string) {
  const sharedModuleName = name.replaceAll('/', '_');
  const sharedModuleDir = path.join(dir, 'shared');
  return path.join(sharedModuleDir, `${sharedModuleName}.js`);
}

function getRemoteModulePath(name: string, dir: string) {
  const remoteModuleName = name.replaceAll('/', '_');
  const remoteModuleDir = path.join(dir, 'remote');
  return path.join(remoteModuleDir, `${remoteModuleName}.js`);
}

function resolveModule(moduleName: string): string {
  return path.resolve(__dirname, `../modules/${moduleName}`);
}

function replaceModule(from: RegExp, to: string | null) {
  return (resolved: Resolution): Resolution => {
    if (
      resolved.type === 'sourceFile' &&
      from.test(toPosixPath(resolved.filePath))
    ) {
      if (to === null) return { type: 'empty' };
      return { type: 'sourceFile', filePath: to };
    }
    return resolved;
  };
}
