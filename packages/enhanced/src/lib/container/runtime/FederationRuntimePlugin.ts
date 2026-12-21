import fs from 'fs';
import path from 'path';
import type {
  Compiler,
  WebpackPluginInstance,
  Compilation,
  Chunk,
} from 'webpack';
import { preferPackageEsmRuntimePluginPath } from '@module-federation/manifest';
import { normalizeWebpackPath } from '@module-federation/sdk/normalize-webpack-path';
import { moduleFederationPlugin } from '@module-federation/sdk';
import FederationRuntimeModule from './FederationRuntimeModule';
import {
  getFederationGlobalScope,
  normalizeRuntimeInitOptionsWithOutShared,
  createHash,
  normalizeToPosixPath,
} from './utils';
import { TEMP_DIR } from '../constant';
import EmbedFederationRuntimePlugin from './EmbedFederationRuntimePlugin';
import FederationModulesPlugin from './FederationModulesPlugin';
import HoistContainerReferences from '../HoistContainerReferencesPlugin';
import FederationRuntimeDependency from './FederationRuntimeDependency';

const ModuleDependency = require(
  normalizeWebpackPath('webpack/lib/dependencies/ModuleDependency'),
) as typeof import('webpack/lib/dependencies/core/ModuleDependency');

const { RuntimeGlobals, Template } = require(
  normalizeWebpackPath('webpack'),
) as typeof import('webpack');
const { mkdirpSync } = require(
  normalizeWebpackPath('webpack/lib/util/fs'),
) as typeof import('webpack/lib/fs/fs');

type ResolveFn = typeof require.resolve;
type RuntimeEntrySpec = {
  browserBundler?: string;
  bundler: string;
  esm: string;
  cjs: string;
};

function isNonBrowserTargetName(target: string): boolean {
  return (
    target === 'node' ||
    target === 'async-node' ||
    target.startsWith('node') ||
    target === 'webworker' ||
    target.startsWith('electron-main') ||
    target.startsWith('electron-preload') ||
    target === 'nwjs' ||
    target.startsWith('nwjs')
  );
}

export function isBrowserCompilerTarget(
  compilerTarget: Compiler['options']['target'],
  optimizationTarget?: 'web' | 'node' | 'webworker',
): boolean {
  if (optimizationTarget === 'web') {
    return true;
  }
  if (optimizationTarget === 'node' || optimizationTarget === 'webworker') {
    return false;
  }
  if (!compilerTarget) {
    return false;
  }
  const targets = Array.isArray(compilerTarget)
    ? compilerTarget
    : [compilerTarget];
  if (
    targets.length === 0 ||
    targets.some((t) => typeof t !== 'string' || isNonBrowserTargetName(t))
  ) {
    return false;
  }
  return targets.some(
    (t) =>
      typeof t === 'string' &&
      (t === 'web' ||
        t === 'browserslist' ||
        t.startsWith('browserslist:') ||
        /^es\d+$/.test(t)),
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

function resolveRuntimeEntryWithFallback(
  spec: RuntimeEntrySpec,
  implementation: string | undefined,
  resolve: ResolveFn = require.resolve,
) {
  if (implementation) {
    try {
      return resolveRuntimeEntry(spec, implementation, resolve);
    } catch {
      // Fall back to the workspace runtime packages when a custom
      // implementation hasn't published the newer subpath yet.
    }
  }

  return resolveRuntimeEntry(spec, undefined, resolve);
}
export function resolveRuntimePaths(
  implementation?: string,
  resolve: ResolveFn = require.resolve,
  options?: { browser?: boolean },
) {
  // Prefer the dedicated bundler subpath so webpack can tree-shake across the
  // runtime package boundary. Fall back to the legacy dist contract for older
  // custom implementations that have not published /bundler yet.
  const runtimeToolsPath = resolveRuntimeEntryWithFallback(
    {
      bundler: '@module-federation/runtime-tools/bundler',
      esm: '@module-federation/runtime-tools/dist/index.js',
      cjs: '@module-federation/runtime-tools/dist/index.cjs',
    },
    implementation,
    resolve,
  );
  const moduleBase = implementation || runtimeToolsPath;

  return {
    runtimeToolsPath,
    bundlerRuntimePath: resolveRuntimeEntry(
      {
        bundler: '@module-federation/webpack-bundler-runtime/bundler',
        esm: '@module-federation/webpack-bundler-runtime/dist/index.js',
        cjs: '@module-federation/webpack-bundler-runtime/dist/index.cjs',
      },
      moduleBase,
      resolve,
    ),
    runtimePath: resolveRuntimeEntry(
      {
        browserBundler: options?.browser
          ? '@module-federation/runtime/bundler-browser'
          : undefined,
        bundler: '@module-federation/runtime/bundler',
        esm: '@module-federation/runtime/dist/index.js',
        cjs: '@module-federation/runtime/dist/index.cjs',
      },
      moduleBase,
      resolve,
    ),
  };
}

const {
  runtimeToolsPath: RuntimeToolsPath,
  bundlerRuntimePath: BundlerRuntimePath,
  runtimePath: RuntimePath,
} = resolveRuntimePaths();
const federationGlobal = getFederationGlobalScope(RuntimeGlobals);

const onceForCompiler = new WeakSet<Compiler>();
const onceForCompilerEntryMap = new WeakMap<Compiler, string>();
const fallbackWarnings = new WeakMap<Compiler, Set<string>>();

function warn(compiler: Compiler, message: string) {
  let messages = fallbackWarnings.get(compiler);
  if (!messages) {
    messages = new Set();
    fallbackWarnings.set(compiler, messages);
  }
  messages.add(message);
}

function resolveRuntimePluginPath(
  compiler: Compiler,
  entry: string,
  preferEsm = false,
) {
  const fromContext = path.resolve(compiler.context, entry);
  if (path.isAbsolute(entry) || fs.existsSync(fromContext)) {
    return preferEsm
      ? preferPackageEsmRuntimePluginPath(fromContext)
      : fromContext;
  }
  const fromCwd = path.resolve(entry);
  if (!fs.existsSync(fromCwd)) {
    return fromContext;
  }
  warn(
    compiler,
    `runtimePlugins entry ${JSON.stringify(entry)} was found relative to the working directory, not the compiler context ${compiler.context}. Relative runtimePlugins paths resolve against the context. Update the path; the working-directory fallback will be removed.`,
  );
  return preferEsm ? preferPackageEsmRuntimePluginPath(fromCwd) : fromCwd;
}

class FederationRuntimePlugin {
  options?: moduleFederationPlugin.ModuleFederationPluginOptions;
  entryFilePath: string;
  bundlerRuntimePath: string;
  runtimePath: string;
  runtimeToolsPath: string;
  federationRuntimeDependency?: FederationRuntimeDependency; // Add this line

  constructor(options?: moduleFederationPlugin.ModuleFederationPluginOptions) {
    this.options = options ? { ...options } : undefined;
    this.entryFilePath = '';
    this.bundlerRuntimePath = BundlerRuntimePath;
    this.runtimePath = RuntimePath;
    this.runtimeToolsPath = RuntimeToolsPath;
    this.federationRuntimeDependency = undefined; // Initialize as undefined
  }

  static getTemplate(
    compiler: Compiler,
    options: moduleFederationPlugin.ModuleFederationPluginOptions,
    bundlerRuntimePath?: string,
  ) {
    // internal runtime plugin
    const runtimePlugins = options.runtimePlugins;
    const normalizedBundlerRuntimePath = normalizeToPosixPath(
      bundlerRuntimePath || BundlerRuntimePath,
    );

    let runtimePluginTemplates = '';
    const runtimePluginCalls: string[] = [];

    const optimizationTarget = options?.experiments?.optimization?.target as
      | 'web'
      | 'node'
      | 'webworker'
      | undefined;
    const preferEsmPlugins =
      optimizationTarget === 'web' ||
      (!optimizationTarget &&
        !isNonBrowserTargetName(
          String(
            Array.isArray(compiler.options?.target)
              ? compiler.options.target[0] || ''
              : compiler.options?.target || '',
          ),
        ));

    if (Array.isArray(runtimePlugins)) {
      runtimePlugins.forEach((runtimePlugin, index) => {
        if (!runtimePlugin) {
          return;
        }
        const runtimePluginName = `plugin_${index}`;
        const runtimePluginEntry = Array.isArray(runtimePlugin)
          ? runtimePlugin[0]
          : runtimePlugin;
        const runtimePluginPath = normalizeToPosixPath(
          resolveRuntimePluginPath(
            compiler,
            runtimePluginEntry,
            preferEsmPlugins,
          ),
        );
        const paramsStr =
          Array.isArray(runtimePlugin) && runtimePlugin.length > 1
            ? JSON.stringify(runtimePlugin[1])
            : 'undefined';
        runtimePluginTemplates += `import ${runtimePluginName} from ${JSON.stringify(runtimePluginPath)};\n`;
        runtimePluginCalls.push(
          `${runtimePluginName} ? (${runtimePluginName}.default || ${runtimePluginName})(${paramsStr}) : false`,
        );
      });
    }
    const embedRuntimeLines = Template.asString([
      `if(!${federationGlobal}.runtime || !${federationGlobal}.bundlerRuntime){`,
      Template.indent([
        `var prevFederation = ${federationGlobal};`,
        `${federationGlobal} = {}`,
        `for(var key in federation){`,
        Template.indent([`${federationGlobal}[key] = federation[key];`]),
        '}',
        `for(var key in prevFederation){`,
        Template.indent([`${federationGlobal}[key] = prevFederation[key];`]),
        '}',
      ]),
      '}',
    ]);

    return Template.asString([
      `import federation from ${JSON.stringify(normalizedBundlerRuntimePath)};`,
      runtimePluginTemplates,
      embedRuntimeLines,
      `if (${federationGlobal}.declaredShareScopes !== undefined && (!${federationGlobal}.bundlerRuntime || ${federationGlobal}.bundlerRuntime.supportsDeclaredShareScopes !== true)) {`,
      Template.indent([
        `throw new Error("Layered sharing requires a bundler runtime with supportsDeclaredShareScopes. Upgrade the aligned Module Federation runtime family used by this build.");`,
      ]),
      '}',
      `if(!${federationGlobal}.instance){`,
      Template.indent([
        runtimePluginCalls.length
          ? Template.asString([
              `var pluginsToAdd = [`,
              Template.indent(
                Template.indent(runtimePluginCalls.map((call) => `${call},`)),
              ),
              `].filter(Boolean);`,
              `${federationGlobal}.initOptions.plugins = ${federationGlobal}.initOptions.plugins ? `,
              `${federationGlobal}.initOptions.plugins.concat(pluginsToAdd) : pluginsToAdd;`,
            ])
          : '',
        // `${federationGlobal}.instance = ${federationGlobal}.runtime.init(${federationGlobal}.initOptions);`,
        `${federationGlobal}.instance = ${federationGlobal}.bundlerRuntime.init({webpackRequire:${RuntimeGlobals.require}});`,
        `if(${federationGlobal}.attachShareScopeMap){`,
        Template.indent([
          `${federationGlobal}.attachShareScopeMap(${RuntimeGlobals.require})`,
        ]),
        '}',
        `if(${federationGlobal}.installInitialConsumes){`,
        Template.indent([`${federationGlobal}.installInitialConsumes()`]),
        '}',
      ]),
      '}',
    ]);
  }

  getFilePath(compiler: Compiler) {
    if (!this.options) {
      return '';
    }

    const existedFilePath = onceForCompilerEntryMap.get(compiler);

    if (existedFilePath) {
      return existedFilePath;
    }

    let entryFilePath = '';
    if (!this.options?.virtualRuntimeEntry) {
      const containerName = this.options.name;
      const hash = createHash(
        `${containerName} ${FederationRuntimePlugin.getTemplate(
          compiler,
          this.options,
          this.bundlerRuntimePath,
        )}`,
      );
      entryFilePath = path.join(TEMP_DIR, `entry.${hash}.js`);
    } else {
      entryFilePath = `data:text/javascript;charset=utf-8;base64,${Buffer.from(
        FederationRuntimePlugin.getTemplate(
          compiler,
          this.options,
          this.bundlerRuntimePath,
        ),
        'utf8',
      ).toString('base64')}`;
    }

    onceForCompilerEntryMap.set(compiler, entryFilePath);

    return entryFilePath;
  }

  ensureFile(compiler: Compiler) {
    if (!this.options) {
      return;
    }
    // skip virtual entry
    if (this.options?.virtualRuntimeEntry) {
      return;
    }
    const filePath = this.entryFilePath;
    const outputFs = (compiler as unknown as { outputFileSystem?: unknown })
      .outputFileSystem;
    const fsLike =
      outputFs &&
      typeof (outputFs as typeof fs).readFileSync === 'function' &&
      typeof (outputFs as typeof fs).writeFileSync === 'function'
        ? (outputFs as typeof fs)
        : fs;
    try {
      fsLike.readFileSync(filePath);
    } catch {
      mkdirpSync(fsLike as any, TEMP_DIR);
      fsLike.writeFileSync(
        filePath,
        FederationRuntimePlugin.getTemplate(
          compiler,
          this.options,
          this.bundlerRuntimePath,
        ),
      );
    }
  }

  getDependency(compiler: Compiler) {
    if (this.federationRuntimeDependency)
      return this.federationRuntimeDependency;

    this.ensureFile(compiler);

    this.federationRuntimeDependency = new FederationRuntimeDependency(
      this.entryFilePath,
    );
    return this.federationRuntimeDependency;
  }

  prependEntry(compiler: Compiler) {
    if (!this.options?.virtualRuntimeEntry) {
      this.ensureFile(compiler);
    }

    compiler.hooks.thisCompilation.tap(
      this.constructor.name,
      (compilation: Compilation, { normalModuleFactory }) => {
        compilation.dependencyFactories.set(
          FederationRuntimeDependency,
          normalModuleFactory,
        );
        compilation.dependencyTemplates.set(
          FederationRuntimeDependency,
          new ModuleDependency.Template(),
        );
      },
    );
    compiler.hooks.make.tapAsync(
      this.constructor.name,
      (compilation: Compilation, callback) => {
        const federationRuntimeDependency = this.getDependency(compiler);
        const hooks = FederationModulesPlugin.getCompilationHooks(compilation);
        compilation.addInclude(
          compiler.context,
          federationRuntimeDependency,
          { name: undefined },
          (err) => {
            if (err) {
              return callback(err);
            }
            hooks.addFederationRuntimeDependency.call(
              federationRuntimeDependency,
            );
            callback();
          },
        );
      },
    );
  }

  injectRuntime(compiler: Compiler) {
    if (!this.options || !this.options.name) {
      return;
    }
    const name = this.options.name;
    const initOptionsWithoutShared = normalizeRuntimeInitOptionsWithOutShared(
      this.options,
    );
    const federationGlobal = getFederationGlobalScope(
      RuntimeGlobals || ({} as typeof RuntimeGlobals),
    );

    compiler.hooks.thisCompilation.tap(
      this.constructor.name,
      (compilation: Compilation) => {
        const handler = (chunk: Chunk, runtimeRequirements: Set<string>) => {
          if (runtimeRequirements.has(federationGlobal)) return;
          runtimeRequirements.add(federationGlobal);
          runtimeRequirements.add(RuntimeGlobals.interceptModuleExecution);
          runtimeRequirements.add(RuntimeGlobals.moduleCache);
          runtimeRequirements.add(RuntimeGlobals.compatGetDefaultExport);

          compilation.addRuntimeModule(
            chunk,
            new FederationRuntimeModule(
              runtimeRequirements,
              name,
              initOptionsWithoutShared,
            ),
          );
        };

        compilation.hooks.additionalTreeRuntimeRequirements.tap(
          this.constructor.name,
          (chunk: Chunk, runtimeRequirements: Set<string>) => {
            if (!chunk.hasRuntime()) return;
            if (runtimeRequirements.has(RuntimeGlobals.initializeSharing))
              return;
            if (runtimeRequirements.has(RuntimeGlobals.currentRemoteGetScope))
              return;
            if (runtimeRequirements.has(RuntimeGlobals.shareScopeMap)) return;
            if (runtimeRequirements.has(federationGlobal)) return;
            handler(chunk, runtimeRequirements);
          },
        );

        // if federation runtime requirements exist
        // attach runtime module to the chunk
        compilation.hooks.runtimeRequirementInTree
          .for(RuntimeGlobals.initializeSharing)
          .tap(this.constructor.name, handler);
        compilation.hooks.runtimeRequirementInTree
          .for(RuntimeGlobals.currentRemoteGetScope)
          .tap(this.constructor.name, handler);
        compilation.hooks.runtimeRequirementInTree
          .for(RuntimeGlobals.shareScopeMap)
          .tap(this.constructor.name, handler);
        compilation.hooks.runtimeRequirementInTree
          .for(federationGlobal)
          .tap(this.constructor.name, handler);
      },
    );
  }

  getRuntimeAlias(compiler: Compiler) {
    const { implementation } = this.options || {};
    const alias: any = compiler.options.resolve.alias || {};
    const optimizationTarget = this.options?.experiments?.optimization
      ?.target as 'web' | 'node' | 'webworker' | undefined;
    const isBrowser = isBrowserCompilerTarget(
      compiler.options?.target,
      optimizationTarget,
    );

    const resolvedPaths = resolveRuntimePaths(implementation, require.resolve, {
      browser: isBrowser,
    });

    this.runtimeToolsPath = resolvedPaths.runtimeToolsPath;
    this.bundlerRuntimePath = resolvedPaths.bundlerRuntimePath;

    if (alias['@module-federation/runtime$']) {
      this.runtimePath = alias['@module-federation/runtime$'];
      return this.runtimePath;
    }

    this.runtimePath = resolvedPaths.runtimePath;

    return this.runtimePath;
  }

  setRuntimeAlias(compiler: Compiler) {
    const { implementation } = this.options || {};
    const alias: any = compiler.options.resolve.alias || {};
    const hadUserRuntimeAlias = Boolean(alias['@module-federation/runtime$']);
    const runtimePath = this.getRuntimeAlias(compiler);
    alias['@module-federation/runtime$'] =
      alias['@module-federation/runtime$'] || runtimePath;
    alias['@module-federation/runtime-tools$'] =
      alias['@module-federation/runtime-tools$'] ||
      implementation ||
      this.runtimeToolsPath;

    // Set up aliases for the federation runtime and tools
    // This ensures that the correct versions are used throughout the project
    compiler.options.resolve.alias = alias;

    if (!hadUserRuntimeAlias && compiler.hooks?.afterEnvironment?.tap) {
      compiler.hooks.afterEnvironment.tap(this.constructor.name, () => {
        const currentAlias: any = compiler.options?.resolve?.alias;
        if (
          !currentAlias ||
          currentAlias['@module-federation/runtime$'] !== runtimePath
        ) {
          return;
        }
        const optimizationTarget = this.options?.experiments?.optimization
          ?.target as 'web' | 'node' | 'webworker' | undefined;
        if (
          isBrowserCompilerTarget(compiler.options?.target, optimizationTarget)
        ) {
          const browserPaths = resolveRuntimePaths(
            implementation,
            require.resolve,
            { browser: true },
          );
          this.runtimePath = browserPaths.runtimePath;
          currentAlias['@module-federation/runtime$'] =
            browserPaths.runtimePath;
        }
      });
    }
  }

  apply(compiler: Compiler) {
    const useSharedContainerPlugin = compiler.options.plugins.find(
      (p): p is WebpackPluginInstance & { _options?: any } => {
        if (typeof p !== 'object' || !p) {
          return false;
        }
        return p['name'] === 'SharedContainerPlugin';
      },
    );
    // share container plugin should not inject mf runtime
    if (useSharedContainerPlugin) {
      return;
    }
    const useModuleFederationPlugin = compiler.options.plugins.find(
      (p): p is WebpackPluginInstance & { _options?: any } => {
        if (typeof p !== 'object' || !p) {
          return false;
        }
        return p['name'] === 'ModuleFederationPlugin';
      },
    );

    if (useModuleFederationPlugin && !this.options) {
      this.options = useModuleFederationPlugin._options;
    }

    const useContainerPlugin = compiler.options.plugins.find(
      (p): p is WebpackPluginInstance & { _options?: any } => {
        if (typeof p !== 'object' || !p) {
          return false;
        }

        return p['name'] === 'ContainerPlugin';
      },
    );

    if (useContainerPlugin && !this.options) {
      this.options = useContainerPlugin._options;
    }

    if (!useContainerPlugin && !useModuleFederationPlugin) {
      this.options = {
        remotes: {},
        ...this.options,
      };
    }
    if (this.options && !this.options?.name) {
      //! the instance may get the same one if the name is the same https://github.com/module-federation/core/blob/main/packages/runtime/src/index.ts#L18
      this.options.name =
        compiler.options.output.uniqueName ||
        `container_${createHash(`${compiler.options.name ?? ''} ${compiler.context}`).slice(0, 8)}`;
    }

    const resolvedPaths = resolveRuntimePaths(
      this.options?.implementation,
      require.resolve,
      {
        browser: isBrowserCompilerTarget(
          compiler.options?.target,
          this.options?.experiments?.optimization?.target as
            | 'web'
            | 'node'
            | 'webworker'
            | undefined,
        ),
      },
    );
    this.bundlerRuntimePath = resolvedPaths.bundlerRuntimePath;
    this.runtimePath = resolvedPaths.runtimePath;
    this.runtimeToolsPath = resolvedPaths.runtimeToolsPath;

    this.entryFilePath = this.getFilePath(compiler);

    new EmbedFederationRuntimePlugin().apply(compiler);

    new HoistContainerReferences().apply(compiler);

    // dont run multiple times on every apply()
    if (!onceForCompiler.has(compiler)) {
      this.prependEntry(compiler);
      this.injectRuntime(compiler);
      this.setRuntimeAlias(compiler);
      compiler.hooks.thisCompilation.tap(
        this.constructor.name,
        (compilation: Compilation) => {
          for (const message of fallbackWarnings.get(compiler) ?? []) {
            const warning = new compiler.webpack.WebpackError(message);
            warning.name = 'FederationRuntimePluginWarning';
            warning.hideStack = true;
            compilation.warnings.push(warning);
          }
        },
      );
      onceForCompiler.add(compiler);
    }
  }
}

export default FederationRuntimePlugin;
