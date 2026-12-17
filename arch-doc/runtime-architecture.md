# Module Federation Runtime Architecture

This document details the current runtime architecture of Module Federation, explaining how runtime-core, the singleton runtime package, webpack-bundler-runtime, runtime plugins, and platform adapters cooperate to preserve the container contract across browser, Node, Next.js, Modern.js, Rsbuild/Rspress, Esbuild, Metro, and bridge-based rendering flows.

## Table of Contents

- [Runtime Package Structure](#runtime-package-structure)
- [Runtime Core Architecture](#runtime-core-architecture)
- [Runtime Convenience Layer](#runtime-convenience-layer)
- [Webpack Bundler Runtime Bridge](#webpack-bundler-runtime-bridge)
- [Global Instance Management](#global-instance-management)
- [Hook System Implementation](#hook-system-implementation)
- [Runtime Loading and Container Contract](#runtime-loading-and-container-contract)
- [Runtime Boundaries](#runtime-boundaries)

## Runtime Boundaries

Runtime code is intentionally split by responsibility:

Use `architecture-overview.md` for the canonical repo-wide package taxonomy. This section only defines runtime ownership boundaries and the contract each runtime-facing layer must preserve.

| Boundary | Primary package(s) | Owns | Does not own |
| --- | --- | --- | --- |
| Core loading semantics | `@module-federation/runtime-core` | `ModuleFederation`, `RemoteHandler`, `SharedHandler`, optional `SnapshotHandler`, plugin hooks, share scopes, module cache, global federation state. | Bundler module factories, framework routing, filesystem chunk loading, or build-time config parsing. |
| Convenience API | `@module-federation/runtime` | Singleton/global APIs such as `init`, `loadRemote`, `loadShare`, `registerRemotes`, and instance discovery by name and version. | Bundler-specific runtime glue. |
| Webpack bridge | `@module-federation/webpack-bundler-runtime` | `__webpack_require__.federation`, remote and consume chunk handlers, share scope attachment, initial consumes, and container entry initialization. | Build-time plugin orchestration. |
| Runtime helper layer | `@module-federation/runtime-tools` and runtime plugins | Additional runtime adapters and cross-package helpers layered over `runtime` and `webpack-bundler-runtime`. | Core policy that belongs in runtime-core. |
| Platform runtimes | `@module-federation/node`, `nextjs-mf`, `modern-js`, `rsbuild-plugin`, `metro`, bridge packages | Environment-specific loading, SSR/server concerns, router/render bridges, filesystem or Metro request behavior. | Redefining the container contract. |

The invariant across all layers is the remote container interface: a remote entry must be loadable, initialized with a share scope, and queried with `get(expose)`. Build integrations can generate different assets, but runtime-core sees normalized remote/share/snapshot data.

## Runtime Package Structure

Module Federation's runtime consists of three distinct packages that build upon each other:

```mermaid
graph TB
    subgraph "Layer 3: Bundler Bridge"
        WebpackBR[webpack-bundler-runtime<br/>Webpack-specific integration]
        OtherBR[Platform bridges<br/>Node, Next.js, Modern.js, Esbuild, Metro]
    end

    subgraph "Layer 2: Convenience Layer"
        Runtime[runtime<br/>Singleton management & APIs]
    end

    subgraph "Layer 1: Core Foundation"
        RuntimeCore[runtime-core<br/>Bundler-agnostic core logic]
        SDK[SDK<br/>Types & utilities]
    end

    WebpackBR --> Runtime
    OtherBR --> Runtime
    Runtime --> RuntimeCore
    RuntimeCore --> SDK

    style RuntimeCore fill:#bbf,stroke:#333,stroke-width:4px
    style Runtime fill:#9ff,stroke:#333,stroke-width:2px
    style WebpackBR fill:#f9f,stroke:#333,stroke-width:2px
```

### Package Dependencies

```typescript
// @module-federation/webpack-bundler-runtime depends on runtime
import * as runtime from '@module-federation/runtime';

// @module-federation/runtime depends on runtime-core
import { ModuleFederation, type UserOptions } from '@module-federation/runtime-core';

// @module-federation/runtime-core depends on SDK
import { loadScript, loadScriptNode } from '@module-federation/sdk';
```

## Runtime Core Architecture

### Core ModuleFederation Class

The foundation of the runtime system is the `ModuleFederation` class in `@module-federation/runtime-core`:

### Capabilities

`ModuleFederation` and `FederationKernel` share a `FederationCore` base. By default, the public root supplies the full capabilities and universal platform; the kernel supplies the caller's explicit `shared`, `remote`, `snapshot`, and `platform` implementations, with disabled handlers for omitted capabilities. This keeps the kernel from importing the full constructor. The shared base still references disabled handlers, so their complete absence from the full-runtime ESM graph is not guaranteed. The public root retains deprecated capability-define readers for integrations that have not migrated yet, including Vite.

A generated bootstrap imports only the capabilities its build uses from the `@module-federation/runtime-core` ESM subpaths and passes them to `@module-federation/runtime/compose`:

```typescript
import { init } from '@module-federation/runtime/compose';
import { remote } from '@module-federation/runtime-core/remote';
import { web } from '@module-federation/runtime-core/platform/web';

const host = init({ name: 'host', remotes }, { remote, platform: web });
```

A capability that is not passed gets a disabled handler. The snapshot plugins (`snapshotPlugin()` and `generatePreloadAssetsPlugin()`) are registered only with the `snapshot` capability, and `snapshot` needs `remote`. The remote capability still constructs the snapshot service used by its handler. Omitting the snapshot capability excludes automatic manifest discovery and preload plugin wiring; it does not promise that every snapshot-related implementation disappears from a remote-enabled graph.

Structural exclusion applies to the ESM entries. CommonJS subpaths preserve compatibility, and some intentionally resolve to the public root. Importing a full root elsewhere in a bundle also includes its dependencies. Validate the emitted graph and measure sizes with the application's actual settings.

### Measuring compositions

The bundle-size workflow runs for stacked PRs as well as PRs targeting main. Its runtime consumer matrix builds the full runtime with standard resolution and with ESM resolution. It compares both controls with the default, all-off, remotes-only, shared-only, and exposes-only compositions with both Webpack and Rspack. It covers explicit web and Node evaluators and the omitted-target universal evaluator. Each revision uses its own built runtime family with the same compiler versions.

Production measurements include every emitted JavaScript asset, including asynchronous chunks, with raw bytes and the sum of per-asset gzip sizes. Separate structural builds disable minification, used-export analysis, side-effect pruning, and module concatenation, then assert the actual capability graph and absence of full runtime roots. Node rows execute a local/shared-value fixture; remote-network execution remains covered by the compiler integration suites.

Run `node scripts/bundle-size-report.mjs --output current.json` after building packages, or use `pnpm run ci:local --only=bundle-size` for the comparison workflow. CI retains both JSON inputs and the Markdown report. The historical package metrics externalize bare imports and remain useful for package-level changes; they are not complete consumer-runtime sizes. A revision without a composition integration is reported as unavailable, rather than compared as a zero-byte baseline.

The workflow also measures the full default consumer against `origin/main`, independently of a stacked PR's immediate base. The legacy-path budget is 1% growth in emitted production JavaScript for Webpack and 3% for Rspack, on web, Node and universal targets. Per-asset gzip totals are reported alongside that budget. A smaller composition cannot conceal a full-runtime regression. CI retains `main.json` and `runtime-budget.json`, including when the budget fails.

### Legacy bundler compatibility

`pnpm run ci:local --only=runtime-compat` builds and packs the actual packages, then installs isolated consumers. The plugin matrix pairs pinned published older Enhanced/Rspack plugins with the new runtime family, and new plugins with the older family. It also tests each host against a remote built by the other version and checks that both use the same shared singleton. The plugins check the installed exports to decide whether the packages support composition.

The Vite matrix uses the published integration with Vite 7/Rollup and Vite 8/Rolldown. It exercises cold and warm dependency prebundling, production browser execution, public runtime helpers, legacy defines, and external-provider lifecycles. These checks cover compatibility with the existing Vite integration; they do not introduce a Vite composition generator.

The `@module-federation/webpack-bundler-runtime` root retains the full runtime namespace in both its named `runtime` export and the default federation object's `runtime` property. The `@module-federation/runtime-tools/webpack-bundler-runtime` default export preserves that object shape. Older plugins can continue using the existing roots; generated compositions import the separate `webpack-bundler-runtime/compose` entry and selected adapters, so retaining the legacy exports does not reconnect the full root to that graph.

Both the full and composed federation objects provide `runtime.init(options)` for older supported Rspack native runtimes. On a composed object, this is a narrow shim around the same composition initializer used by `bundlerRuntime.init`; it preserves the selected capabilities and build identity. The generated `runtime` also exposes `createInstance` with the selected capabilities and the methods from `@module-federation/runtime/instance`. Public imports and generated calls share the same initialized instance. Use the full bootstrap for integrations that need constructors on the generated object.

Node loaders use `instance.platform.loadScriptNode` when the instance has a platform. Older initialized instances without a platform use the legacy `federation.runtime.loadScriptNode` fallback. A present platform without Node loading support remains authoritative and produces the missing-loader error instead of falling back to another evaluator.

Shared fallback and secondary re-shake entry loading also preserve the owning `federation.runtime.getRemoteEntry` provider for older instances without a platform. The public runtime-core root supplies its universal evaluator when loading through an older globally registered instance. Explicit instance platforms remain authoritative, and the ESM kernel still requires a platform.

### Forced remote replacement

When `registerRemotes` replaces a remote with `force: true`, cleanup removes the retiring remote from each of its loaded or loading shares' `useIn` lists. A share survives if another consumer remains on the list. Holding an exposed module does not register its caller as a consumer of that module's dependencies.

If the host needs to preserve a remote-provided singleton, let the host finish importing it in the same share scope before replacement. A host waiting on a load started by the remote joins `useIn` only after the factory resolves. Replacing the remote sooner can leave the old screen and its replacement using different objects.

### Instance and evaluator contracts

Capabilities are fixed at construction. Composed `init` validates the requested capabilities and platform before applying new options to an existing name/version instance. A compatible superset can satisfy a narrower request. If a page already registered an older instance under the same name and version, it may lack capability metadata. Use the full bootstrap during the rollout when that instance must be reused. Independently named hosts and remotes can upgrade separately. An incompatible request reports the conflicting capability or evaluator; use a distinct name or `createInstance` for an independent composition.

Built-in capabilities have stable contract identifiers so equivalent installed copies can cooperate. A custom capability can provide an `id` only when it promises interchangeable behavior. Custom platforms are isolated by object identity unless they provide an `entryCacheKey`, which promises compatible evaluation and realm semantics. When overriding a built-in `loadEntry`, remove its inherited key or choose a new one. Change identities when changing these contracts.

The entry cache shares promises across hosts with the same stable platform key. Each custom platform without a key and each host-specific evaluation pipeline has a weakly keyed cache. The cache records its creator weakly so a resolved promise cannot keep a discarded host alive through its metadata. Changing a `loadEntry`, `createScript`, `fetch`, or `loadEntryError` listener selects a new pipeline. A retry must delete the supplied key from the supplied cache.

The built-in Node and web loaders serialize scripts that publish to the same global name. A cached promise returns the exports its evaluator loaded. A different evaluator runs its own script even when another evaluator left exports in the global slot. Legacy preloads and globals supplied by plugins remain available to all hosts. Use different global names when those providers need isolation.

A host without the snapshot capability can load direct script entries. A manifest or version-only remote requires a snapshot implementation or an explicit resolver. A plugin can supply a resolver directly or return one from `apply()`. The runtime validates the resolved entries before replacing a registration. If initialization fails, it removes newly installed listeners. It cannot undo external side effects of `apply()`.

### Compiler composition contract

Enhanced and Rspack use the same planner and resolve the ESM exports of the selected runtime packages. The export checks establish that each required entry exists. Keep the packages aligned and verify custom providers against the runtime contracts. Recreate a watch compiler if aliases or dynamic externals change the selected runtime.

Webpack and Rspack compose the runtime by default. Set `experiments.composedRuntime: false` to use the full runtime and skip composition export checks. A pre-composition runtime family triggers a warning and uses the full runtime. An incomplete composition contract still fails the build.

An explicit federation plugin supplies the compiler target, runtime plugins, build ID, and external-runtime policy. Standalone plugins contribute adapter requirements in any registration order. They supply a fallback owner only if no explicit owner registers. Explicit owners must agree on the runtime family, platform, and policy.

Rspack forwards `__webpack_init_sharing__` to `federation.bundlerRuntime.I`. Its bootstrap includes the share-scope adapter even when no static imports require it. Leave sharing enabled if a dynamic container needs the default share scope.

Each composed build must have one bootstrap. Its outgoing dependencies must resolve to the selected implementation files. Ignored imports, replacement files, missing adapters, and foreign runtime packages fail the build. A separate import of an adapter elsewhere in the application cannot satisfy the bootstrap check.

```mermaid
classDiagram
    class ModuleFederation {
        +options: Options
        +hooks: PluginSystem
        +version: string
        +name: string
        +moduleCache: Map~string,Module~
        +snapshotHandler: SnapshotHandler
        +sharedHandler: SharedHandler
        +remoteHandler: RemoteHandler
        +shareScopeMap: ShareScopeMap
        +loaderHook: PluginSystem
        +bridgeHook: PluginSystem

        +loadRemote~T~(id: string): Promise~T~
        +loadShare~T~(pkgName: string): Promise~Function~
        +loadShareSync~T~(pkgName: string): Function
        +preloadRemote(options: Array): Promise~void~
        +initializeSharing(scope: string): Array~Promise~
        +registerRemotes(remotes: Remote[]): void
        +registerShared(shared: UserOptions.shared): void
    }

    class SharedHandler {
        +host: ModuleFederation
        +shareScopeMap: ShareScopeMap
        +hooks: PluginSystem
        +initTokens: InitTokens

        +registerShared(globalOptions, userOptions): void
        +loadShare~T~(pkgName: string): Promise~Function~
        +loadShareSync~T~(pkgName: string): Function
        +initializeSharing(scopeName: string): Array~Promise~
        +initShareScopeMap(scope, shareScope): void
    }

    class RemoteHandler {
        +host: ModuleFederation
        +idToRemoteMap: Record
        +hooks: PluginSystem

        +loadRemote~T~(id: string): Promise~T~
        +preloadRemote(options: Array): Promise~void~
        +registerRemotes(remotes: Remote[]): void
        +formatAndRegisterRemote(global, user): void
        +getRemoteModuleAndOptions(options): Promise~Object~
    }

    class SnapshotHandler {
        +HostInstance: ModuleFederation
        +manifestCache: Map~string, Manifest~
        +hooks: PluginSystem
        +loadingHostSnapshot: Promise~GlobalModuleInfo | void~ | null
        +manifestLoading: Record~string, Promise~ModuleInfo~~

        +loadRemoteSnapshotInfo(options): Promise~Object~
        +getGlobalRemoteInfo(moduleInfo): Object
        -getManifestJson(url, moduleInfo, extraOptions): Promise~Manifest~
    }

    note "Snapshot plugins are registered only with the snapshot capability"

    ModuleFederation --> SharedHandler
    ModuleFederation --> RemoteHandler
    ModuleFederation --> SnapshotHandler
```

### Handler Responsibilities

#### SharedHandler - Dependency Resolution
```typescript
class SharedHandler {
  // 1. Register shared dependencies in global share scope
  registerShared(globalOptions: Options, userOptions: UserOptions) {
    // Maps shared configs to shareScopeMap
    // Handles version resolution strategies
    // Sets up eager/singleton constraints
  }

  // 2. Load shared modules with version negotiation
  async loadShare<T>(pkgName: string, extraOptions = {}): Promise<false | (() => T)> {
    // Resolves best version from available providers
    // Handles singleton conflicts
    // Supports fallback mechanisms
    // Implements both version-first and loaded-first strategies
  }

  // 3. Synchronous loading for build-time scenarios
  loadShareSync<T>(pkgName: string, extraOptions = {}): () => T | never {
    // Synchronous version of loadShare
    // Throws errors instead of returning Promise rejections
    // Used for server-side rendering and build-time resolution
  }

  // 4. Initialize sharing across multiple containers
  initializeSharing(shareScopeName = 'default', extraOptions = {}): Array<Promise<void>> {
    // Sets up share scope coordination
    // Handles cross-container sharing
    // Returns array of initialization promises
  }
}
```

#### Shared Tree-Shaking Resolution

Runtime-core does not analyze the module graph. It receives normalized shared records with optional `treeShaking` metadata and decides whether a tree-shaken candidate is valid for a specific `loadShare` request. The build layer may have produced `usedExports`, fallback factories, or manifest snapshot fields, but the runtime decision still happens inside the same shared resolver that enforces version, singleton, and strategy rules.

The runtime-specific invariant is small: `formatShare` defaults tree-shaking mode to `server-calc` when tree-shaking metadata exists, rejects `eager: true` with tree-shaking mode, and falls back to the normal shared candidate search when a tree-shaken candidate cannot satisfy the requested version or export subset. For the full decision diagram and mode semantics, see [Shared Tree-Shaking Architecture](./shared-tree-shaking-architecture.md).

#### RemoteHandler - Module Loading
```typescript
class RemoteHandler {
  // 1. Load remote modules with proper resolution
  async loadRemote<T>(id: string, options = {}): Promise<T | null> {
    // Parses remote ID (remoteName/modulePath)
    // Loads remote entry if not cached
    // Initializes container with share scope
    // Returns module factory or actual module
  }

  // 2. Preload remote assets for performance
  async preloadRemote(preloadOptions: Array<PreloadRemoteArgs>): Promise<void> {
    // Loads remote entries in parallel
    // Preloads specified modules
    // Handles preload failures gracefully
  }

  // 3. Register and validate remote configurations
  registerRemotes(remotes: Remote[], options = { force: false }): void {
    // Normalizes remote configurations
    // Validates remote entry URLs
    // Updates idToRemoteMap for resolution
  }

  // 4. Format remotes during initialization
  formatAndRegisterRemote(globalOptions: Options, userOptions: UserOptions) {
    // Processes raw remote configuration
    // Handles different remote formats (URL, alias, etc.)
    // Sets up remote metadata for loading
  }

  // 5. Remove registered remote (private method)
  private removeRemote(remote: Remote): void {
    // Removes remote from host.options.remotes array
    // Clears module cache entries for the remote
    // Handles cleanup of loaded remote modules
    // Used internally when force-registering existing remotes
  }
}
```

## Runtime Convenience Layer

The `@module-federation/runtime` package provides singleton management and simplified APIs:

The last successful `init` selects the default instance for that runtime module, even when it reuses a registered host. `createInstance` registers a separate host. Resetting the registry clears access to the old default. Use the same module format for `runtime/compose` and `runtime/instance`. ESM and CommonJS have separate defaults. Across formats, pass a finder such as `getInstance(host => host.name === 'shop')` and call methods on the returned host.

### Singleton Pattern Implementation
```typescript
import { ModuleFederation, getGlobalFederationConstructor, setGlobalFederationInstance } from '@module-federation/runtime-core';

let FederationInstance: ModuleFederation | null = null;

export function createInstance(options: UserOptions) {
  const ModuleFederationConstructor = getGlobalFederationConstructor() || ModuleFederation;
  const instance = new ModuleFederationConstructor({
    id: `${options.name}@${options.version || Date.now()}`,
    ...options,
  });
  setGlobalFederationInstance(instance);
  return instance;
}

export function init(options: UserOptions): ModuleFederation {
  const instance = getGlobalFederationInstance(options.name, options.version);
  const normalizedOptions = { ...options, id: options.id || '' };
  if (!instance) {
    FederationInstance = createInstance(normalizedOptions);
    return FederationInstance;
  } else {
    instance.initOptions(normalizedOptions);
    if (!FederationInstance) {
      FederationInstance = instance;
    }
    return instance;
  }
}

// Convenience methods that delegate to singleton
export function loadRemote<T>(...args: Parameters<ModuleFederation['loadRemote']>): Promise<T | null> {
  assert(FederationInstance, 'Federation instance not initialized');
  return FederationInstance.loadRemote<T>(...args);
}

export function loadShare<T>(...args: Parameters<ModuleFederation['loadShare']>): Promise<false | (() => T | undefined)> {
  assert(FederationInstance, 'Federation instance not initialized');
  return FederationInstance.loadShare<T>(...args);
}
```

### Build Identifier Integration

The plugins pass `name:version` as `options.id` when a build has one `ModuleFederationPlugin`. The composed bootstrap passes it through `createFederation({ buildId })`, and the full-runtime bootstrap sets `initOptions.id`. The full runtime also accepts `FEDERATION_BUILD_IDENTIFIER` from older plugins when no id is supplied. The instance registers its share scope in `__FEDERATION__.__SHARE__` under that id.

`init()` reuses the instance this bundle already created. Otherwise it looks for a page-global instance with the same name and version:

```typescript
export function getGlobalFederationInstance(
  name: string,
  version: string | undefined,
  preferred?: ModuleFederation | null,
): ModuleFederation | undefined {
  return [preferred, ...CurrentGlobal.__FEDERATION__.__INSTANCES__].find(
    (GMInstance): GMInstance is ModuleFederation => {
      if (!GMInstance) return false;
      if (GMInstance.options.name === name && !GMInstance.options.version && !version) {
        return true;
      }
      return Boolean(GMInstance.options.name === name && version && GMInstance.options.version === version);
    },
  );
}
```

## Webpack Bundler Runtime Bridge

The `@module-federation/webpack-bundler-runtime` creates a bridge between webpack's runtime and Module Federation:

### Federation Object Structure
```typescript
const federation: Federation = {
  instance: undefined,        // Will hold the ModuleFederation instance
  initOptions: undefined,     // Initialization options
  bundlerRuntime: {          // Webpack-specific implementations
    remotes,                 // Remote module loading
    consumes,                // Shared module consumption
    I: initializeSharing,    // Share scope initialization
    S: {},                   // Share scope registry
    installInitialConsumes,  // Initial consumption setup
    initContainerEntry,      // Container initialization
    init,                    // Bundler runtime init
    getSharedFallbackGetter, // Shared fallback getter resolution
  },
  attachShareScopeMap,       // Share scope attachment
  bundlerRuntimeOptions: {}, // Bundler-specific options
};
```

### Webpack Integration Functions

```typescript
// webpack-bundler-runtime/src/remotes.ts
export const remotes = (options: RemotesOptions) => {
  const { chunkId, promises, chunkMapping, idToExternalAndNameMapping, webpackRequire, idToRemoteMap } = options;

  // Handle webpack's chunk mapping system
  if (webpackRequire.o(chunkMapping, chunkId)) {
    chunkMapping[chunkId].forEach((id: string) => {
      let getScope = webpackRequire.R;
      if (!getScope) getScope = [];

      const data = idToExternalAndNameMapping[id];
      const remoteInfos = idToRemoteMap[id] || [];

      // Integration with Module Federation runtime
      const loadRemoteWithWebpackContext = async () => {
        // data[1] is the expose path (e.g. './Button')
        const remoteName = decodeName(remoteInfos[0].name, ENCODE_NAME_PREFIX);
        const remoteModuleName = remoteName + data[1].slice(1);
        const module = await webpackRequire.federation.instance.loadRemote(remoteModuleName, {
          loadFactory: false,
          from: 'build'
        });
        return module;
      };

      promises.push(loadRemoteWithWebpackContext());
    });
  }
};

// webpack-bundler-runtime/src/consumes.ts
export const consumes = (options: ConsumesOptions) => {
  const { chunkId, chunkMapping, installedModules, moduleToHandlerMapping, webpackRequire } = options;

  chunkMapping[chunkId].forEach((moduleId) => {
    const { shareKey, getter, shareInfo } = moduleToHandlerMapping[moduleId];

    // Use Module Federation runtime for shared module loading
    const loadSharedModule = async () => {
      const factory = await webpackRequire.federation.instance.loadShare(shareKey, {
        customShareInfo: shareInfo,
      });
      if (factory === false) {
        // Fallback to getter
        return getter();
      }
      return factory;
    };

    installedModules[moduleId] = loadSharedModule();
  });
};
```

## Global Instance Management

### Federation Global Object
```typescript
// Global federation state structure
export interface Federation {
  __GLOBAL_PLUGIN__: Array<ModuleFederationRuntimePlugin>;
  __DEBUG_CONSTRUCTOR_VERSION__?: string;
  __DEBUG_CONSTRUCTOR__?: typeof ModuleFederation;
  __INSTANCES__: Array<ModuleFederation>;
  __SHARE__: GlobalShareScopeMap;
  __MANIFEST_LOADING__: Record<string, Promise<ModuleInfo>>;
  __PRELOADED_MAP__: Map<string, boolean>;
  moduleInfo: GlobalModuleInfo;
}

// Global access patterns
export const CurrentGlobal = typeof globalThis === 'object' ? globalThis : window;

// Initialize global federation object
if (!CurrentGlobal.__FEDERATION__) {
  CurrentGlobal.__FEDERATION__ = {
    __GLOBAL_PLUGIN__: [],
    __INSTANCES__: [],
    moduleInfo: {},
    __SHARE__: {},
    __MANIFEST_LOADING__: {},
    __PRELOADED_MAP__: new Map(),
  };
}
```

### Instance Resolution Strategy
```mermaid
flowchart TD
    Request[Request Instance<br/>name, version]

    BuildIdCheck{Build ID Available?}
    BuildIdMatch{Build ID Match?}
    UseInstance1[Use Matched Instance]

    NameVersionCheck{Name + Version Match?}
    UseInstance2[Use Matched Instance]

    NameOnlyCheck{Name Only Match?}
    UseInstance3[Use Matched Instance]

    CreateNew[Create New Instance]

    Request --> BuildIdCheck
    BuildIdCheck -->|Yes| BuildIdMatch
    BuildIdMatch -->|Yes| UseInstance1
    BuildIdMatch -->|No| NameVersionCheck
    BuildIdCheck -->|No| NameVersionCheck

    NameVersionCheck -->|Yes| UseInstance2
    NameVersionCheck -->|No| NameOnlyCheck

    NameOnlyCheck -->|Yes| UseInstance3
    NameOnlyCheck -->|No| CreateNew

    style UseInstance1 fill:#9f9,stroke:#333,stroke-width:2px
    style UseInstance2 fill:#9f9,stroke:#333,stroke-width:2px
    style UseInstance3 fill:#9f9,stroke:#333,stroke-width:2px
    style CreateNew fill:#f99,stroke:#333,stroke-width:2px
```

## Hook System Implementation

### Hook Types and Implementation
```typescript
export class SyncHook<T, K> {
  listeners = new Set<Callback<T, K>>();

  emit(...data: ArgsType<T>): void | K | Promise<any> {
    let result;
    if (this.listeners.size > 0) {
      this.listeners.forEach((fn) => {
        const nextResult = fn(...data);
        if (nextResult !== undefined) {
          result = nextResult;
        }
      });
    }
    return result;
  }

  on(fn: Callback<T, K>): void {
    if (typeof fn === 'function') {
      this.listeners.add(fn);
    }
  }
}

export class AsyncHook<T, ExternalEmitReturnType = CallbackReturnType> extends SyncHook<T, ExternalEmitReturnType> {
  override emit(...data: ArgsType<T>): Promise<void | false | ExternalEmitReturnType> {
    let result;
    const ls = Array.from(this.listeners);
    if (ls.length > 0) {
      let i = 0;
      const call = (prev?: unknown): unknown => {
        if (prev === false) {
          return false; // Abort process
        } else if (i < ls.length) {
          return Promise.resolve(ls[i++].apply(null, data)).then((result) => {
            // undefined (or echoing back the single input) keeps the previous result
            if (result === undefined || (data.length === 1 && result === data[0])) {
              return call(prev);
            }
            return call(result);
          });
        } else {
          return prev;
        }
      };
      result = call();
    }
    return Promise.resolve(result);
  }
}

// Waterfall hooks take a single object payload and validate plugin returns
export class SyncWaterfallHook<T extends Record<string, any>> extends SyncHook<[T], T | void> {
  onerror: (errMsg: string | Error | unknown) => void = error;

  override emit(data: T): T {
    for (const fn of this.listeners) {
      try {
        const tempData = fn(data);
        if (tempData === undefined) {
          continue;
        }
        // Returned object must retain the original keys
        if (checkReturnData(data, tempData)) {
          data = tempData;
        } else {
          this.onerror(`A plugin returned an unacceptable value for the "${this.type}" type.`);
          break;
        }
      } catch (e) {
        warn(e);
        this.onerror(e);
      }
    }
    return data;
  }
}

export class AsyncWaterfallHook<T extends object> extends SyncHook<[T], CallbackReturnType<T>> {
  onerror: (errMsg: string | Error | unknown) => void = error;

  override emit(data: T): Promise<T> {
    const ls = Array.from(this.listeners);
    if (ls.length > 0) {
      let i = 0;
      const processError = (e: unknown): T => {
        warn(e);
        this.onerror(e);
        return data;
      };
      const call = (prevData?: T | void): T | Promise<T> => {
        if (prevData !== undefined && checkReturnData(data, prevData)) {
          data = prevData as T;
        } else if (prevData !== undefined) {
          this.onerror(`A plugin returned an incorrect value for the "${this.type}" type.`);
          return data;
        }
        if (i < ls.length) {
          try {
            return Promise.resolve(ls[i++](data)).then(call, processError);
          } catch (e) {
            return processError(e);
          }
        }
        return data;
      };
      return Promise.resolve(call(data));
    }
    return Promise.resolve(data);
  }
}
```

### Complete Hook Lifecycle

#### Core ModuleFederation Hooks
```typescript
hooks = new PluginSystem({
  beforeInit: new SyncWaterfallHook<[{
    userOptions: UserOptions;
    options: Options;
    origin: ModuleFederation;
    shareInfo: ShareInfos;
  }]>('beforeInit'),

  init: new SyncHook<[{ options: Options; origin: ModuleFederation; }], void>('init'),

  beforeInitContainer: new AsyncWaterfallHook<[{
    shareScope: ShareScopeMap[string];
    initScope: InitScope;
    remoteEntryInitOptions: RemoteEntryInitOptions;
    remoteInfo: RemoteInfo;
    origin: ModuleFederation;
  }]>('beforeInitContainer'),

  initContainer: new AsyncWaterfallHook<[{
    shareScope: ShareScopeMap[string];
    initScope: InitScope;
    remoteEntryInitOptions: RemoteEntryInitOptions;
    remoteInfo: RemoteInfo;
    remoteEntryExports: RemoteEntryExports;
    origin: ModuleFederation;
    id?: string;
    remoteSnapshot?: ModuleInfo;
  }]>('initContainer'),
});
```

#### Loader Hook System
```typescript
loaderHook = new PluginSystem({
  getModuleInfo: new SyncHook<[{ target: Record<string, any>; key: any; }], { value: any | undefined; key: string } | void>('getModuleInfo'),
  createScript: new SyncHook<[{
    url: string;
    attrs?: Record<string, any>;
    remoteInfo?: RemoteInfo;
    resourceContext?: ResourceLoadContext;
  }], CreateScriptHookReturn>('createScript'),
  createLink: new SyncHook<[{
    url: string;
    attrs?: Record<string, any>;
    remoteInfo?: RemoteInfo;
    resourceContext?: ResourceLoadContext;
  }], CreateLinkHookReturnDom>('createLink'),
  fetch: new AsyncHook<[string, RequestInit, RemoteInfo?, ResourceLoadContext?], Promise<Response> | void | false>('fetch'),
  loadEntryError: new AsyncHook<[{
    getRemoteEntry: typeof getRemoteEntry;
    origin: ModuleFederation;
    remoteInfo: RemoteInfo;
    remoteEntryExports?: RemoteEntryExports;
    globalLoading: Record<string, Promise<void | RemoteEntryExports> | undefined>;
    uniqueKey: string;
  }], Promise<Promise<RemoteEntryExports | undefined> | undefined>>('loadEntryError'),
  afterLoadEntry: new AsyncHook<[{
    origin: ModuleFederation;
    remoteInfo: RemoteInfo;
    remoteEntryExports?: RemoteEntryExports | false | void;
    error?: unknown;
    recovered?: boolean;
  }], void>('afterLoadEntry'),
  beforeInitRemote: new AsyncHook<[{ id?: string; remoteInfo: RemoteInfo; remoteSnapshot?: ModuleInfo; origin: ModuleFederation; }], void>('beforeInitRemote'),
  afterInitRemote: new AsyncHook<[{ id?: string; remoteInfo: RemoteInfo; remoteSnapshot?: ModuleInfo; remoteEntryExports?: RemoteEntryExports; error?: unknown; cached?: boolean; origin: ModuleFederation; }], void>('afterInitRemote'),
  getModuleFactory: new AsyncHook<[{
    remoteEntryExports: RemoteEntryExports;
    expose: string;
    moduleInfo: RemoteInfo;
  }], RemoteModuleFactory | Promise<RemoteModuleFactory | undefined> | undefined>('getModuleFactory'),
});
```

`remoteInfo` and `resourceContext` let plugins distinguish a manifest fetch from a remote-entry/script/css load and whether the request came from `loadRemote` or `preloadRemote`. Recovery is split across `loadEntryError`, which can supply a replacement remote-entry promise, and `afterLoadEntry`, which observes success, failure, and recovered entry-load states.

#### Bridge Hook System
```typescript
bridgeHook = new PluginSystem({
  beforeBridgeRender: new SyncHook<[Record<string, any>], void | Record<string, any>>('beforeBridgeRender'),
  afterBridgeRender: new SyncHook<[Record<string, any>], void | Record<string, any>>('afterBridgeRender'),
  beforeBridgeDestroy: new SyncHook<[Record<string, any>], void | Record<string, any>>('beforeBridgeDestroy'),
  afterBridgeDestroy: new SyncHook<[Record<string, any>], void | Record<string, any>>('afterBridgeDestroy'),
});
```

#### SharedHandler Hooks
```typescript
hooks = new PluginSystem({
  beforeLoadShare: new AsyncWaterfallHook<{
    pkgName: string;
    shareInfo?: Partial<Shared>;
    shared: Options['shared'];
    origin: ModuleFederation;
  }>('beforeLoadShare'),

  // not emitted by the runtime yet
  loadShare: new AsyncHook<[ModuleFederation, string, ShareInfos]>(),

  // Receives the remote match result (LoadRemoteMatch)
  afterResolve: new AsyncWaterfallHook<{
    id: string;
    pkgNameOrAlias: string;
    expose: string;
    remote: Remote;
    options: Options;
    origin: ModuleFederation;
    remoteInfo: RemoteInfo;
    remoteSnapshot?: ModuleInfo;
  }>('afterResolve'),

  resolveShare: new SyncWaterfallHook<{
    shareScopeMap: ShareScopeMap;
    scope: string;
    pkgName: string;
    version: string;
    shareInfo: Shared;
    GlobalFederation: Federation;
    resolver: () => { shared: Shared; useTreesShaking: boolean } | undefined;
  }>('resolveShare'),

  initContainerShareScopeMap: new SyncWaterfallHook<{
    shareScope: ShareScopeMap[string];
    options: Options;
    origin: ModuleFederation;
    scopeName: string;
    hostShareScopeMap?: ShareScopeMap;
  }>('initContainerShareScopeMap'),
});
```

#### RemoteHandler Hooks
```typescript
hooks = new PluginSystem({
  beforeRegisterRemote: new SyncWaterfallHook<{ remote: Remote; origin: ModuleFederation; }>('beforeRegisterRemote'),
  registerRemote: new SyncWaterfallHook<{ remote: Remote; origin: ModuleFederation; }>('registerRemote'),
  beforeRequest: new AsyncWaterfallHook<{ id: string; options: Options; origin: ModuleFederation; }>('beforeRequest'),

  onLoad: new AsyncHook<[{
    id: string;
    expose: string;
    pkgNameOrAlias: string;
    remote: Remote;
    options: ModuleOptions;
    origin: ModuleFederation;
    exposeModule: any;
    exposeModuleFactory: any;
    moduleInstance: Module;
  }], unknown>('onLoad'),

  handlePreloadModule: new SyncHook<[{
    id: string;
    name: string;
    remote: Remote;
    remoteSnapshot: ModuleInfo;
    preloadConfig: PreloadRemoteArgs;
    origin: ModuleFederation;
  }], void>('handlePreloadModule'),

  errorLoadRemote: new AsyncHook<[{
    id: string;
    error: unknown;
    options?: any;
    from: CallFrom;
    lifecycle: 'beforeRequest' | 'beforeLoadShare' | 'afterResolve' | 'onLoad';
    remote?: RemoteInfo;
    expose?: string;
    origin: ModuleFederation;
  }], void | unknown>('errorLoadRemote'),

  beforePreloadRemote: new AsyncHook<[{ preloadOps: Array<PreloadRemoteArgs>; options: Options; origin: ModuleFederation; }]>('beforePreloadRemote'),

  generatePreloadAssets: new AsyncHook<[{
    origin: ModuleFederation;
    preloadOptions: PreloadOptions[number];
    remote: Remote;
    remoteInfo: RemoteInfo;
    remoteSnapshot: ModuleInfo;
    globalSnapshot: GlobalModuleInfo;
  }], Promise<PreloadAssets>>('generatePreloadAssets'),

  afterPreloadRemote: new AsyncHook<[{
    preloadOps: Array<PreloadRemoteArgs>;
    options: Options;
    origin: ModuleFederation;
    results: PreloadRemoteResult[];
    error?: unknown;
  }]>('afterPreloadRemote'),

  loadEntry: new AsyncHook<[{
    origin: ModuleFederation;
    loaderHook: ModuleFederation['loaderHook'];
    remoteInfo: RemoteInfo;
    remoteEntryExports?: RemoteEntryExports;
  }], Promise<RemoteEntryExports | void> | RemoteEntryExports | void>(),
});
```

#### SnapshotHandler Hooks

The remote capability owns this snapshot service even when the automatic snapshot plugins are omitted.
```typescript
hooks = new PluginSystem({
  beforeLoadRemoteSnapshot: new AsyncHook<[{
    options: Options;
    moduleInfo: Remote;
    origin: ModuleFederation;
  }], void>('beforeLoadRemoteSnapshot'),

  // plugin key is `loadSnapshot` (hook type string is 'loadGlobalSnapshot')
  loadSnapshot: new AsyncWaterfallHook<{
    options: Options;
    moduleInfo: Remote;
    hostGlobalSnapshot: GlobalModuleInfo[string] | undefined;
    globalSnapshot: ReturnType<typeof getGlobalSnapshot>;
    remoteSnapshot?: GlobalModuleInfo[string] | undefined;
  }>('loadGlobalSnapshot'),

  loadRemoteSnapshot: new AsyncWaterfallHook<{
    options: Options;
    moduleInfo: Remote;
    manifestJson?: Manifest;
    manifestUrl?: string;
    remoteSnapshot: ModuleInfo;
    from: 'global' | 'manifest';
  }>('loadRemoteSnapshot'),

  afterLoadSnapshot: new AsyncWaterfallHook<{
    id?: string;
    host: ModuleFederation;
    options: Options;
    moduleInfo: Remote;
    remoteSnapshot: ModuleInfo;
  }>('afterLoadSnapshot'),
});
```

### Plugin System Architecture
```typescript
// Plugin system manages different hook types
export class PluginSystem<T extends Record<string, any>> {
  lifecycle: T;
  lifecycleKeys: Array<keyof T>;
  registerPlugins: Record<string, Plugin<T>> = {};

  constructor(lifecycle: T) {
    this.lifecycle = lifecycle;
    this.lifecycleKeys = Object.keys(lifecycle);
  }

  applyPlugin(plugin: Plugin<T>, instance: ModuleFederation): void {
    const pluginName = plugin.name;
    if (!this.registerPlugins[pluginName]) {
      this.registerPlugins[pluginName] = plugin;
      plugin.apply?.(instance);

      // Register plugin methods with corresponding lifecycle hooks
      Object.keys(this.lifecycle).forEach((key) => {
        const pluginLife = plugin[key as string];
        if (pluginLife) {
          this.lifecycle[key].on(pluginLife);
        }
      });
    }
  }
}
```

## Runtime Loading and Container Contract

Module loading flow, integration patterns, build/runtime boundaries, key runtime insights, and the container validation contract live in [runtime-loading-contract.md](./runtime-loading-contract.md).

## Related Documentation

For related architecture details, see:
- [Architecture Overview](./architecture-overview.md) - System architecture and component relationships
- [Plugin Architecture](./plugin-architecture.md) - Build-time integration patterns
- [Shared Tree-Shaking Architecture](./shared-tree-shaking-architecture.md) - Shared dependency pruning and runtime candidate selection
- [Implementation Guide](./implementation-guide.md) - Bundler integration steps
- [SDK Reference](./sdk-reference.md) - Runtime interfaces, types, and utilities
- [Manifest Specification](./manifest-specification.md) - Runtime manifest consumption patterns
- [Error Handling Specification](./error-handling-specification.md) - Runtime error patterns and recovery
- [Advanced Topics](./advanced-topics.md) - Runtime optimization and debugging strategies
