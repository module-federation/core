import { DevHMRSignalPlugin } from './DevHMRSignalPlugin';
import type {
  Compiler,
  Falsy,
  ModuleFederationPluginOptions,
  RspackPluginFunction,
  RspackPluginInstance,
} from '@rspack/core';
import {
  bindLoggerToCompiler,
  moduleFederationPlugin,
} from '@module-federation/sdk';

import {
  EarlyRuntimePlugin,
  ExposeEagerPlugin,
  StatsPlugin,
  getFederationBuildIdentifier,
  normalizeEarlyRuntimeOption,
  preferPackageEsmRuntimePluginPath,
} from '@module-federation/manifest';
import { ContainerManager } from '@module-federation/managers';
import { DtsPlugin } from '@module-federation/dts-plugin';
import ReactBridgePlugin from '@module-federation/bridge-react-webpack-plugin';
import path from 'node:path';
import fs from 'node:fs';
import { RemoteEntryPlugin } from './RemoteEntryPlugin';
import logger from './logger';

type ExcludeFalse<T> = T extends undefined | false ? never : T;
type SplitChunks = Compiler['options']['optimization']['splitChunks'];
type NonUndefined<T = SplitChunks> = ExcludeFalse<T>;
type NonFalseSplitChunks = NonUndefined<SplitChunks>;
type CacheGroups = NonUndefined<NonFalseSplitChunks['cacheGroups']>;
type CacheGroup = CacheGroups[string];

declare const __VERSION__: string;
export const PLUGIN_NAME = 'RspackModuleFederationPlugin';

type ResolveFn = typeof require.resolve;
type RuntimeEntrySpec = {
  browserBundler?: string;
  bundler: string;
  esm: string;
  cjs: string;
};

function isNonBrowserTarget(
  compilerTarget: Compiler['options']['target'],
  optimizationTarget?: 'web' | 'node' | 'webworker',
): boolean {
  if (optimizationTarget === 'node' || optimizationTarget === 'webworker') {
    return true;
  }
  if (optimizationTarget === 'web') {
    return false;
  }
  if (!compilerTarget) {
    return false;
  }
  const targets = Array.isArray(compilerTarget)
    ? compilerTarget
    : [compilerTarget];
  return targets.some(
    (t) =>
      typeof t === 'string' &&
      (t === 'node' ||
        t === 'async-node' ||
        t.startsWith('node') ||
        t === 'webworker' ||
        t.startsWith('electron-main') ||
        t.startsWith('electron-preload') ||
        t === 'nwjs' ||
        t.startsWith('nwjs')),
  );
}

function hasExposes(
  exposes: moduleFederationPlugin.ModuleFederationPluginOptions['exposes'],
): boolean {
  return Boolean(
    exposes &&
    (Array.isArray(exposes)
      ? exposes.length > 0
      : Object.keys(exposes).length > 0),
  );
}

function resolveRuntimeEntry(
  spec: RuntimeEntrySpec,
  implementation: string | undefined,
  resolve: ResolveFn = require.resolve,
) {
  const candidates = spec.browserBundler
    ? [spec.browserBundler, spec.bundler, spec.esm, spec.cjs]
    : [spec.bundler, spec.esm, spec.cjs];
  const modulePaths = implementation ? [implementation] : undefined;
  let lastError: unknown;

  for (const candidate of candidates) {
    try {
      return modulePaths
        ? resolve(candidate, { paths: modulePaths })
        : resolve(candidate);
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError;
}

export function resolveRspackRuntimeImplementation(
  implementation?: string,
  resolve: ResolveFn = require.resolve,
) {
  return resolveRuntimeEntry(
    {
      bundler: '@module-federation/runtime-tools/bundler',
      esm: '@module-federation/runtime-tools/dist/index.js',
      cjs: '@module-federation/runtime-tools/dist/index.cjs',
    },
    implementation,
    resolve,
  );
}

export function resolveRspackRuntimeAlias(
  implementation: string,
  resolve: ResolveFn = require.resolve,
  options?: { browser?: boolean },
) {
  return resolveRuntimeEntry(
    {
      browserBundler: options?.browser
        ? '@module-federation/runtime/bundler-browser'
        : undefined,
      bundler: '@module-federation/runtime/bundler',
      esm: '@module-federation/runtime/dist/index.js',
      cjs: '@module-federation/runtime/dist/index.cjs',
    },
    implementation,
    resolve,
  );
}

function resolveRspackBundlerRuntimeEsmMigration(
  implementation: string,
  resolve: ResolveFn = require.resolve,
): { cjsPath: string; esmPath: string } | undefined {
  try {
    const cjsPath = resolve('@module-federation/webpack-bundler-runtime', {
      paths: [implementation],
    });
    if (!cjsPath.endsWith('.cjs')) {
      return undefined;
    }
    const esmPath = resolveRuntimeEntry(
      {
        bundler: '@module-federation/webpack-bundler-runtime/bundler',
        esm: '@module-federation/webpack-bundler-runtime/dist/index.js',
        cjs: '@module-federation/webpack-bundler-runtime/dist/index.cjs',
      },
      implementation,
      resolve,
    );
    if (esmPath && !esmPath.endsWith('.cjs') && esmPath !== cjsPath) {
      return { cjsPath, esmPath };
    }
  } catch {
    // Ignore when custom implementation does not include webpack-bundler-runtime
  }
  return undefined;
}

export class ModuleFederationPlugin implements RspackPluginInstance {
  readonly name = PLUGIN_NAME;
  private _options: moduleFederationPlugin.ModuleFederationPluginOptions;
  private _statsPlugin?: StatsPlugin;

  constructor(options: moduleFederationPlugin.ModuleFederationPluginOptions) {
    this._options = options;
  }

  private _patchBundlerConfig(compiler: Compiler): void {
    const { name, experiments, exposes } = this._options;
    const definePluginOptions: Record<string, string | boolean> = {};
    if (name) {
      definePluginOptions['FEDERATION_BUILD_IDENTIFIER'] =
        getFederationBuildIdentifier(compiler as any, name);
    }
    // Add FEDERATION_OPTIMIZE_NO_SNAPSHOT_PLUGIN
    const disableSnapshot = experiments?.optimization?.disableSnapshot ?? false;
    definePluginOptions['FEDERATION_OPTIMIZE_NO_SNAPSHOT_PLUGIN'] =
      disableSnapshot;
    definePluginOptions['FEDERATION_OPTIMIZE_NO_REMOTE'] =
      experiments?.optimization?.disableRemote ?? false;
    definePluginOptions['FEDERATION_OPTIMIZE_NO_SHARED'] =
      experiments?.optimization?.disableShared ?? false;
    definePluginOptions['FEDERATION_HAS_EXPOSES'] = hasExposes(exposes);

    // Determine ENV_TARGET: only if manually specified in experiments.optimization.target
    if (
      experiments?.optimization &&
      typeof experiments.optimization === 'object' &&
      experiments.optimization !== null &&
      'target' in experiments.optimization
    ) {
      const manualTarget = experiments.optimization.target as
        | 'web'
        | 'node'
        | 'webworker'
        | undefined;
      // Ensure the target is one of the expected values before setting
      if (
        manualTarget === 'web' ||
        manualTarget === 'node' ||
        manualTarget === 'webworker'
      ) {
        definePluginOptions['ENV_TARGET'] = JSON.stringify(manualTarget);
      }
    }
    // No inference for ENV_TARGET. If not manually set and valid, it's not defined.

    new compiler.webpack.DefinePlugin(definePluginOptions).apply(compiler);
  }

  private _checkSingleton(compiler: Compiler): void {
    let count = 0;
    compiler.options.plugins.forEach(
      (p: Falsy | RspackPluginInstance | RspackPluginFunction) => {
        if (typeof p !== 'object' || !p) {
          return;
        }

        if (p['name'] === this.name) {
          count++;
          if (count > 1) {
            throw new Error(
              `Detect duplicate register ${this.name},please ensure ${this.name} is singleton!`,
            );
          }
        }
      },
    );
  }

  apply(compiler: Compiler): void {
    bindLoggerToCompiler(logger, compiler, PLUGIN_NAME);
    const { _options: options } = this;

    if (!options.name) {
      throw new Error('[ ModuleFederationPlugin ]: name is required');
    }
    this._checkSingleton(compiler);
    this._patchBundlerConfig(compiler);
    new DevHMRSignalPlugin().apply(compiler);
    const containerManager = new ContainerManager();
    containerManager.init(options);
    const eagerExposeEntries = containerManager.eagerExposeEntries;

    if (containerManager.enable) {
      this._patchChunkSplit(compiler, options.name);
      if (eagerExposeEntries.length > 0) {
        new ExposeEagerPlugin({
          containerName: options.name,
          entries: eagerExposeEntries,
          shared: options.shared,
        }).apply(compiler as any);
      }
    }

    const earlyRuntimeOptions = normalizeEarlyRuntimeOption(
      options.earlyRuntime,
      options,
    );
    if (earlyRuntimeOptions) {
      new EarlyRuntimePlugin(earlyRuntimeOptions).apply(compiler as any);
    }

    // must before ModuleFederationPlugin
    new RemoteEntryPlugin(options).apply(compiler);

    if (options.experiments?.provideExternalRuntime) {
      if (containerManager.enable) {
        throw new Error(
          'You can only set provideExternalRuntime: true in pure consumer which not expose modules.',
        );
      }

      const runtimePlugins = options.runtimePlugins || [];
      options.runtimePlugins = runtimePlugins.concat(
        require.resolve('@module-federation/inject-external-runtime-core-plugin'),
      );
    }

    if (options.experiments?.externalRuntime === true) {
      const Externals = compiler.webpack.ExternalsPlugin;
      new Externals(compiler.options.externalsType || 'global', {
        '@module-federation/runtime-core': '_FEDERATION_RUNTIME_CORE',
      }).apply(compiler);
    }

    const implementationPath = options.implementation
      ? options.implementation
      : resolveRspackRuntimeImplementation();
    options.implementation = implementationPath;
    let disableManifest = options.manifest === false;
    let disableDts = options.dts === false;

    if (!disableDts) {
      const dtsPlugin = new DtsPlugin(options);
      // @ts-ignore
      dtsPlugin.apply(compiler);
      dtsPlugin.addRuntimePlugins();
    }
    if (
      (!disableManifest || eagerExposeEntries.length > 0) &&
      options.exposes
    ) {
      try {
        options.exposes = containerManager.containerPluginExposesOptions;
      } catch (err) {
        if (err instanceof Error) {
          err.message = `[ ModuleFederationPlugin ]: Manifest will not generate, because: ${err.message}`;
        }
        logger.warn(err);
        disableManifest = true;
      }
    }

    const optimizationTarget = options.experiments?.optimization?.target as
      | 'web'
      | 'node'
      | 'webworker'
      | undefined;
    const isBrowserBuild = !isNonBrowserTarget(
      compiler.options.target,
      optimizationTarget,
    );

    if (isBrowserBuild && Array.isArray(options.runtimePlugins)) {
      options.runtimePlugins = options.runtimePlugins.map((entry) => {
        if (typeof entry === 'string' && path.isAbsolute(entry)) {
          return preferPackageEsmRuntimePluginPath(entry);
        }
        if (
          Array.isArray(entry) &&
          typeof entry[0] === 'string' &&
          path.isAbsolute(entry[0])
        ) {
          return [preferPackageEsmRuntimePluginPath(entry[0]), entry[1]];
        }
        return entry;
      });
    }

    const { earlyRuntime: _earlyRuntime, ...nativeRspackOptions } = options;
    new compiler.webpack.container.ModuleFederationPlugin(
      nativeRspackOptions as unknown as ModuleFederationPluginOptions,
    ).apply(compiler);

    let runtimePath: string;
    try {
      runtimePath = resolveRspackRuntimeAlias(
        implementationPath,
        require.resolve,
        { browser: isBrowserBuild },
      );
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new Error(
        `[ ModuleFederationPlugin ]: Unable to resolve runtime entry (paths: [${implementationPath}]): ${detail}`,
      );
    }

    const bundlerRuntimeMigration = isBrowserBuild
      ? resolveRspackBundlerRuntimeEsmMigration(implementationPath)
      : undefined;

    compiler.hooks.afterPlugins.tap('PatchAliasWebpackPlugin', () => {
      const nextAlias: Record<string, string | false | string[]> = {
        ...(compiler.options.resolve.alias || {}),
        '@module-federation/runtime$': runtimePath,
      };
      if (isBrowserBuild) {
        const prefixRuntimeAlias = nextAlias['@module-federation/runtime'];
        if (
          typeof prefixRuntimeAlias === 'string' &&
          prefixRuntimeAlias.endsWith('.cjs')
        ) {
          delete nextAlias['@module-federation/runtime'];
        }
        if (bundlerRuntimeMigration) {
          nextAlias[bundlerRuntimeMigration.cjsPath] =
            bundlerRuntimeMigration.esmPath;
        }
      }
      compiler.options.resolve.alias = nextAlias;
    });

    if (!disableManifest) {
      this._statsPlugin = new StatsPlugin(options, {
        pluginVersion: __VERSION__,
        bundler: 'rspack',
      });
      // @ts-ignore
      this._statsPlugin.apply(compiler);
    }

    const checkBridgeReactInstalled = () => {
      try {
        const userPackageJsonPath = path.resolve(
          compiler.context,
          'package.json',
        );
        if (fs.existsSync(userPackageJsonPath)) {
          const userPackageJson = JSON.parse(
            fs.readFileSync(userPackageJsonPath, 'utf-8'),
          );
          const userDependencies = {
            ...userPackageJson.dependencies,
            ...userPackageJson.devDependencies,
          };
          return !!userDependencies['@module-federation/bridge-react'];
        }
        return false;
      } catch (error) {
        return false;
      }
    };

    const hasBridgeReact = checkBridgeReactInstalled();

    // react bridge plugin
    const shouldEnableBridgePlugin = (): boolean => {
      // Priority 1: Explicit enableBridgeRouter configuration
      if (options?.bridge?.enableBridgeRouter === true) {
        return true;
      }

      // Priority 2: Explicit disable via enableBridgeRouter:false or disableAlias:true
      if (
        options?.bridge?.enableBridgeRouter === false ||
        options?.bridge?.disableAlias === true
      ) {
        if (options?.bridge?.disableAlias === true) {
          logger.warn(
            '⚠️  [ModuleFederationPlugin] The `disableAlias` option is deprecated and will be removed in a future version.\n' +
              '   Please use `enableBridgeRouter: false` instead:\n' +
              '   {\n' +
              '     bridge: {\n' +
              '       enableBridgeRouter: false  // Use this instead of disableAlias: true\n' +
              '     }\n' +
              '   }',
          );
        }
        return false;
      }

      // Priority 3: Automatic detection based on bridge-react installation
      if (hasBridgeReact) {
        logger.info(
          '💡 [ModuleFederationPlugin] Detected @module-federation/bridge-react in your dependencies.\n' +
            '   For better control and to avoid future breaking changes, please explicitly set:\n' +
            '   {\n' +
            '     bridge: {\n' +
            '       enableBridgeRouter: true  // Explicitly enable bridge router\n' +
            '     }\n' +
            '   }',
        );
        return true;
      }

      return false;
    };

    const enableBridgePlugin = shouldEnableBridgePlugin();

    // When bridge plugin is disabled (router disabled), alias to /base entry
    if (!enableBridgePlugin && hasBridgeReact) {
      compiler.hooks.afterPlugins.tap('BridgeReactBaseAliasPlugin', () => {
        try {
          const bridgeReactBasePath = path.resolve(
            compiler.context,
            'node_modules/@module-federation/bridge-react/dist/base.es.js',
          );

          if (!fs.existsSync(bridgeReactBasePath)) {
            logger.warn(
              '⚠️  [ModuleFederationPlugin] bridge-react /base entry not found, falling back to default entry',
            );
            return;
          }

          compiler.options.resolve.alias = {
            ...compiler.options.resolve.alias,
            '@module-federation/bridge-react$': bridgeReactBasePath,
          };

          logger.info(
            '✅ [ModuleFederationPlugin] Router disabled - using /base entry (no react-router-dom)',
          );
        } catch (error) {
          logger.warn(
            '⚠️  [ModuleFederationPlugin] Failed to set /base alias, using default entry',
          );
        }
      });
    }

    if (enableBridgePlugin) {
      new ReactBridgePlugin({
        moduleFederationOptions: this._options,
      }).apply(compiler);
    }
  }

  private _patchChunkSplit(compiler: Compiler, name: string): void {
    const { splitChunks } = compiler.options.optimization;
    const patchChunkSplit = (cacheGroup: CacheGroup) => {
      switch (typeof cacheGroup) {
        case 'boolean':
        case 'string':
        case 'function':
          break;
        //  cacheGroup.chunks will inherit splitChunks.chunks, so you only need to modify the chunks that are set separately
        case 'object': {
          if (cacheGroup instanceof RegExp) {
            break;
          }
          if (!cacheGroup.chunks) {
            break;
          }

          if (typeof cacheGroup.chunks === 'function') {
            const prevChunks = cacheGroup.chunks;
            cacheGroup.chunks = (chunk) => {
              if (
                chunk.name &&
                (chunk.name === name || chunk.name === name + '_partial')
              ) {
                return false;
              }
              return prevChunks(chunk);
            };
            break;
          }

          if (cacheGroup.chunks === 'all') {
            cacheGroup.chunks = (chunk) => {
              if (
                chunk.name &&
                (chunk.name === name || chunk.name === name + '_partial')
              ) {
                return false;
              }
              return true;
            };
            break;
          }
          if (cacheGroup.chunks === 'initial') {
            cacheGroup.chunks = (chunk) => {
              if (
                chunk.name &&
                (chunk.name === name || chunk.name === name + '_partial')
              ) {
                return false;
              }
              return chunk.isOnlyInitial();
            };
            break;
          }
          break;
        }
        default:
          break;
      }
    };

    if (!splitChunks) {
      return;
    }
    // 修改 splitChunk.chunks
    patchChunkSplit(splitChunks);

    const { cacheGroups } = splitChunks;

    if (!cacheGroups) {
      return;
    }

    // 修改 splitChunk.cacheGroups[key].chunks
    Object.keys(cacheGroups).forEach((cacheGroupKey) => {
      patchChunkSplit(cacheGroups[cacheGroupKey]);
    });
  }
}

export const GetPublicPathPlugin = RemoteEntryPlugin;

export {
  TreeShakingSharedPlugin,
  type TreeShakingSharedPluginOptions,
} from './TreeShakingSharedPlugin';
export {
  ExposeEagerPlugin,
  EarlyRuntimePlugin,
  type ExposeEagerEntry,
  type ExposeEagerPluginObjectOptions,
  type EarlyRuntimePluginOptions,
} from '@module-federation/manifest';
