import type {
  Chunk,
  Compiler,
  Compilation,
  WebpackPluginInstance,
  Module,
  Dependency,
} from 'webpack';
import { normalizeWebpackPath } from '@module-federation/sdk/normalize-webpack-path';
import FederationModulesPlugin from './runtime/FederationModulesPlugin';
import ContainerEntryDependency from './ContainerEntryDependency';
import FederationRuntimeDependency from './runtime/FederationRuntimeDependency';
import RemoteToExternalDependency from './RemoteToExternalDependency';
import FallbackDependency from './FallbackDependency';
import { WEBPACK_MODULE_TYPE_REMOTE } from '../Constants';

const { AsyncDependenciesBlock, ExternalModule } = require(
  normalizeWebpackPath('webpack'),
) as typeof import('webpack');

// ContainerReferencePlugin registers RemoteModule instances through the same
// hook that carries dependencies. Check the module type instead of
// `instanceof Module`, which fails when another copy of webpack or enhanced is
// involved.
function isRemoteModule(value: unknown): value is Module {
  return (
    !!value &&
    typeof value === 'object' &&
    (value as Module).type === WEBPACK_MODULE_TYPE_REMOTE &&
    typeof (value as Module).identifier === 'function'
  );
}

const PLUGIN_NAME = 'HoistContainerReferences';

/**
 * This plugin hoists container-related modules into runtime chunks when using runtimeChunk: single configuration.
 */
class HoistContainerReferences implements WebpackPluginInstance {
  apply(compiler: Compiler): void {
    compiler.hooks.thisCompilation.tap(
      PLUGIN_NAME,
      (compilation: Compilation) => {
        const logger = compilation.getLogger(PLUGIN_NAME);
        const hooks = FederationModulesPlugin.getCompilationHooks(compilation);
        const containerEntryDependencies = new Set<Dependency>();
        const federationRuntimeDependencies = new Set<Dependency>();
        const remoteDependencies = new Set<Dependency>();

        hooks.addContainerEntryDependency.tap(
          'HoistContainerReferences',
          (dep: ContainerEntryDependency) => {
            containerEntryDependencies.add(dep);
          },
        );
        hooks.addFederationRuntimeDependency.tap(
          'HoistContainerReferences',
          (dep: FederationRuntimeDependency) => {
            federationRuntimeDependencies.add(dep);
          },
        );
        hooks.addRemoteDependency.tap(
          'HoistContainerReferences',
          (dep: RemoteToExternalDependency | FallbackDependency) => {
            remoteDependencies.add(dep);
          },
        );

        // Hook into the optimizeChunks phase
        compilation.hooks.optimizeChunks.tap(
          {
            name: PLUGIN_NAME,
            // advanced stage is where SplitChunksPlugin runs.
            stage: 11, // advanced + 1
          },
          (chunks: Iterable<Chunk>) => {
            const runtimeChunks = this.getRuntimeChunks(compilation);
            this.hoistModulesInChunks(
              compilation,
              runtimeChunks,
              logger,
              containerEntryDependencies,
              federationRuntimeDependencies,
              remoteDependencies,
            );
          },
        );
      },
    );
  }

  // Method to hoist modules in chunks
  private hoistModulesInChunks(
    compilation: Compilation,
    runtimeChunks: Set<Chunk>,
    logger: ReturnType<Compilation['getLogger']>,
    containerEntryDependencies: Set<Dependency>,
    federationRuntimeDependencies: Set<Dependency>,
    remoteDependencies: Set<Dependency>,
  ): void {
    const { chunkGraph, moduleGraph } = compilation;
    const allModulesToHoist = new Set<Module>();

    // Process container entry dependencies (needed for nextjs-mf exposed modules)
    for (const dep of containerEntryDependencies) {
      const containerEntryModule = moduleGraph.getModule(dep);
      if (!containerEntryModule) continue;
      const referencedModules = getAllReferencedModules(
        compilation,
        containerEntryModule,
        'initial',
      );
      referencedModules.forEach((m: Module) => allModulesToHoist.add(m));
      const moduleRuntimes = chunkGraph.getModuleRuntimes(containerEntryModule);
      const runtimes = new Set<string>();
      for (const runtimeSpec of moduleRuntimes) {
        compilation.compiler.webpack.util.runtime.forEachRuntime(
          runtimeSpec,
          (runtimeKey) => {
            if (runtimeKey) {
              runtimes.add(runtimeKey);
            }
          },
        );
      }
      for (const runtime of runtimes) {
        const runtimeChunk = compilation.namedChunks.get(runtime);
        if (!runtimeChunk) continue;
        for (const module of referencedModules) {
          if (!chunkGraph.isModuleInChunk(module, runtimeChunk)) {
            chunkGraph.connectChunkAndModule(runtimeChunk, module);
          }
        }
      }
    }

    // Federation Runtime Dependencies: use 'initial' (not 'all')
    for (const dep of federationRuntimeDependencies) {
      const runtimeModule = moduleGraph.getModule(dep);
      if (!runtimeModule) continue;
      const referencedModules = getAllReferencedModules(
        compilation,
        runtimeModule,
        'initial',
      );
      referencedModules.forEach((m: Module) => allModulesToHoist.add(m));
      const moduleRuntimes = chunkGraph.getModuleRuntimes(runtimeModule);
      const runtimes = new Set<string>();
      for (const runtimeSpec of moduleRuntimes) {
        compilation.compiler.webpack.util.runtime.forEachRuntime(
          runtimeSpec,
          (runtimeKey) => {
            if (runtimeKey) {
              runtimes.add(runtimeKey);
            }
          },
        );
      }
      for (const runtime of runtimes) {
        const runtimeChunk = compilation.namedChunks.get(runtime);
        if (!runtimeChunk) continue;
        for (const module of referencedModules) {
          if (!chunkGraph.isModuleInChunk(module, runtimeChunk)) {
            chunkGraph.connectChunkAndModule(runtimeChunk, module);
          }
        }
      }
    }

    // Process remote dependencies. RemoteModule.build() registers the
    // RemoteToExternalDependency/FallbackDependency it creates, which resolves
    // to the external (or fallback) module. ContainerReferencePlugin's
    // factorize hook registers the RemoteModule itself, which is not a
    // dependency, so getModule() returns nothing for it. When a RemoteModule is
    // restored from the persistent cache, needBuild() is false and build() does
    // not run, so only the RemoteModule from factorize is registered. That
    // instance is a fresh one that webpack replaced with the cached module, so
    // look the cached module up by its identifier and hoist the modules it
    // references directly.
    const remoteModulesToHoistFrom: Module[] = [];
    for (const remoteDep of remoteDependencies) {
      const remoteModule = moduleGraph.getModule(remoteDep);
      if (remoteModule) {
        remoteModulesToHoistFrom.push(remoteModule);
      } else if (isRemoteModule(remoteDep)) {
        // Start from the modules the cached RemoteModule references (the
        // external or fallback module), the same modules the dependencies
        // registered by build() resolve to. The RemoteModule itself stays in
        // its own chunk.
        const cachedRemoteModule = compilation.modules.has(remoteDep)
          ? remoteDep
          : compilation.findModule(remoteDep.identifier());
        if (!cachedRemoteModule) continue;
        // Only the direct targets (the external or fallback module). Their own
        // closures are traversed once by the loop below.
        const moduleGraphModule =
          moduleGraph._getModuleGraphModule(cachedRemoteModule);
        for (const connection of moduleGraphModule?.outgoingConnections ?? []) {
          const referenced = connection.module;
          if (!referenced) continue;
          if (connection.getActiveState(undefined) === false) continue;
          if (
            connection.dependency &&
            moduleGraph.getParentBlock(connection.dependency) instanceof
              AsyncDependenciesBlock
          ) {
            continue;
          }
          remoteModulesToHoistFrom.push(referenced);
        }
      }
    }

    for (const remoteModule of remoteModulesToHoistFrom) {
      const referencedRemoteModules = getAllReferencedModules(
        compilation,
        remoteModule,
        'initial',
      );
      referencedRemoteModules.forEach((m: Module) => allModulesToHoist.add(m));
      const remoteModuleRuntimes = chunkGraph.getModuleRuntimes(remoteModule);
      const remoteRuntimes = new Set<string>();
      for (const runtimeSpec of remoteModuleRuntimes) {
        compilation.compiler.webpack.util.runtime.forEachRuntime(
          runtimeSpec,
          (runtimeKey) => {
            if (runtimeKey) remoteRuntimes.add(runtimeKey);
          },
        );
      }
      for (const runtime of remoteRuntimes) {
        const runtimeChunk = compilation.namedChunks.get(runtime);
        if (!runtimeChunk) continue;
        for (const module of referencedRemoteModules) {
          if (!chunkGraph.isModuleInChunk(module, runtimeChunk)) {
            chunkGraph.connectChunkAndModule(runtimeChunk, module);
          }
        }
      }
    }

    this.cleanUpChunks(compilation, allModulesToHoist);
  }

  // Method to clean up chunks by disconnecting unused modules
  private cleanUpChunks(compilation: Compilation, modules: Set<Module>): void {
    const { chunkGraph } = compilation;
    for (const module of modules) {
      for (const chunk of chunkGraph.getModuleChunks(module)) {
        if (!chunk.hasRuntime()) {
          chunkGraph.disconnectChunkAndModule(chunk, module);
        }
      }
    }
  }

  // Method to get runtime chunks
  private getRuntimeChunks(compilation: Compilation): Set<Chunk> {
    const runtimeChunks = new Set<Chunk>();
    for (const chunk of compilation.chunks) {
      if (chunk.hasRuntime()) {
        runtimeChunks.add(chunk);
      }
    }
    return runtimeChunks;
  }
}

// Helper method to collect all referenced modules recursively
export function getAllReferencedModules(
  compilation: Compilation,
  module: Module,
  type?: 'all' | 'initial' | 'external',
): Set<Module> {
  const collectedModules = new Set<Module>([module]);
  const visitedModules = new WeakSet<Module>([module]);
  const stack = [module];

  while (stack.length > 0) {
    const currentModule = stack.pop();
    if (!currentModule) continue;

    const mgm = compilation.moduleGraph._getModuleGraphModule(currentModule);
    if (!mgm?.outgoingConnections) continue;
    for (const connection of mgm.outgoingConnections) {
      const connectedModule = connection.module;

      // Skip if module has already been visited
      if (!connectedModule || visitedModules.has(connectedModule)) {
        continue;
      }

      // Connections webpack pruned (an unused import of a sideEffects:false
      // package) stay out of the runtime chunk. undefined means any runtime.
      if (connection.getActiveState(undefined) === false) {
        continue;
      }

      // Handle 'initial' type (skipping async blocks)
      if (type === 'initial' && connection.dependency) {
        const parentBlock = compilation.moduleGraph.getParentBlock(
          connection.dependency,
        );
        if (parentBlock instanceof AsyncDependenciesBlock) {
          continue;
        }
      }

      // Handle 'external' type (collecting only external modules)
      if (type === 'external') {
        if (connection.module instanceof ExternalModule) {
          collectedModules.add(connectedModule);
        }
      } else {
        // Handle 'all' or unspecified types
        collectedModules.add(connectedModule);
      }

      // Add connected module to the stack and mark it as visited
      visitedModules.add(connectedModule);
      stack.push(connectedModule);
    }
  }

  return collectedModules;
}

export default HoistContainerReferences;
