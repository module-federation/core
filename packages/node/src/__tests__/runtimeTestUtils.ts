import { ModuleFederation as Runtime } from '../../../runtime-core/src';
import nodeRuntimePlugin from '../runtimePlugin';

export class ModuleFederation extends Runtime {
  constructor(options: ConstructorParameters<typeof Runtime>[0]) {
    super({
      ...options,
      plugins: [nodeRuntimePlugin(), ...(options.plugins || [])],
    });
  }
}

export function createMockBundlerRuntime(
  instance: Runtime,
  {
    remoteInfos = {},
    modules = {},
    factories = {},
    moduleIdToRemoteDataMapping = {},
    moduleIdToParentModuleIds = {},
  }: {
    remoteInfos?: Record<string, any[]>;
    modules?: Record<string, any>;
    factories?: Record<string, any>;
    moduleIdToRemoteDataMapping?: Record<string, any>;
    moduleIdToParentModuleIds?: Record<string, any>;
  } = {},
) {
  const runtime: any = {
    federation: {
      instance,
      bundlerRuntimeOptions: {
        remotes: {
          remoteInfos,
          idToRemoteMap: {},
          idToExternalAndNameMapping: {},
        },
      },
    },
    m: factories,
    c: modules,
  };
  runtime.remotesLoadingData = {
    moduleIdToRemoteDataMapping,
    cache: {
      moduleIdToParentModuleIds,
      modules: runtime.c,
      factories: runtime.m,
    },
  };
  return runtime;
}
