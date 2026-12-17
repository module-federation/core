import fs from 'fs';
import path from 'path';
import type {
  Compiler,
  WebpackPluginInstance,
  Compilation,
  Chunk,
} from 'webpack';
import { normalizeWebpackPath } from '@module-federation/sdk/normalize-webpack-path';
import { utils } from '@module-federation/managers';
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
import FederationCompositionPlugin, {
  buildIdOf,
  composedEntryOf,
} from './FederationCompositionPlugin';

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
  bundler: string;
  esm: string;
  cjs: string;
};

function resolveRuntimeEntry(
  spec: RuntimeEntrySpec,
  implementation: string | undefined,
  resolve: ResolveFn = require.resolve,
) {
  const candidates = [spec.bundler, spec.esm, spec.cjs];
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

const fallbackWarnings = new WeakMap<Compiler, Set<string>>();

function warn(compiler: Compiler, message: string) {
  let messages = fallbackWarnings.get(compiler);
  if (!messages) {
    messages = new Set();
    fallbackWarnings.set(compiler, messages);
  }
  messages.add(message);
}

function resolveRuntimePluginPath(compiler: Compiler, entry: string) {
  const fromContext = path.resolve(compiler.context, entry);
  if (path.isAbsolute(entry) || fs.existsSync(fromContext)) {
    return fromContext;
  }
  const fromCwd = path.resolve(entry);
  if (!fs.existsSync(fromCwd)) {
    return fromContext;
  }
  warn(
    compiler,
    `runtimePlugins entry ${JSON.stringify(entry)} was found relative to the working directory, not the compiler context ${compiler.context}. Relative runtimePlugins paths resolve against the context. Update the path; the working-directory fallback will be removed.`,
  );
  return fromCwd;
}

class FederationRuntimePlugin {
  private readonly ownerOptions?: moduleFederationPlugin.ModuleFederationPluginOptions;
  options?: moduleFederationPlugin.ModuleFederationPluginOptions;
  entryFilePath: string;
  bundlerRuntimePath: string;
  runtimePath: string;
  runtimeToolsPath: string;
  federationRuntimeDependency?: FederationRuntimeDependency; // Add this line

  constructor(options?: moduleFederationPlugin.ModuleFederationPluginOptions) {
    this.ownerOptions = options ? { ...options } : undefined;
    this.options = this.ownerOptions;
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
    composition?: string,
  ) {
    // internal runtime plugin
    const runtimePlugins = options.runtimePlugins;
    const normalizedBundlerRuntimePath = normalizeToPosixPath(
      bundlerRuntimePath || BundlerRuntimePath,
    );

    let runtimePluginTemplates = '';
    const runtimePluginCalls: string[] = [];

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
          resolveRuntimePluginPath(compiler, runtimePluginEntry),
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
      `if(!${federationGlobal}.bundlerRuntime){`,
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

    const buildId =
      composition === undefined ? buildIdOf(compiler, options) : undefined;

    return Template.asString([
      composition ??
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
        buildId
          ? `${federationGlobal}.initOptions.id = ${federationGlobal}.initOptions.id || ${JSON.stringify(buildId)};`
          : '',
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

    return FederationRuntimePlugin.entryFilePathFor(
      this.options,
      FederationRuntimePlugin.getTemplate(
        compiler,
        this.options,
        this.bundlerRuntimePath,
      ),
    );
  }

  static entryFilePathFor(
    options: moduleFederationPlugin.ModuleFederationPluginOptions,
    template: string,
  ) {
    if (options.virtualRuntimeEntry) {
      return `data:text/javascript;charset=utf-8;base64,${Buffer.from(
        template,
        'utf8',
      ).toString('base64')}`;
    }
    const hash = createHash(`${options.name} ${template}`);
    return path.join(TEMP_DIR, `entry.${hash}.js`);
  }

  ensureFile(compiler: Compiler, composedSource?: string) {
    if (!this.options) {
      return;
    }
    // skip virtual entry
    if (this.options?.virtualRuntimeEntry) {
      return;
    }
    const filePath = this.entryFilePath;
    // The composed bootstrap is resolved as an input after dev middleware
    // may have redirected asset output to a separate in-memory filesystem.
    const candidate = (
      composedSource === undefined
        ? compiler.outputFileSystem
        : compiler.inputFileSystem
    ) as typeof fs | undefined;
    const fsLike =
      typeof candidate?.readFileSync === 'function' &&
      typeof candidate.writeFileSync === 'function'
        ? candidate
        : fs;
    try {
      fsLike.readFileSync(filePath);
    } catch {
      mkdirpSync(fsLike as any, TEMP_DIR);
      fsLike.writeFileSync(
        filePath,
        composedSource ??
          FederationRuntimePlugin.getTemplate(
            compiler,
            this.options,
            this.bundlerRuntimePath,
          ),
      );
    }
  }

  getDependency(compiler: Compiler): FederationRuntimeDependency {
    const runtime = FederationCompositionPlugin.runtimeOf(compiler);
    if (runtime && runtime !== this) {
      const dependency = runtime.getDependency(compiler);
      this.entryFilePath = runtime.entryFilePath;
      return dependency;
    }

    if (this.federationRuntimeDependency)
      return this.federationRuntimeDependency;

    const composed = composedEntryOf(compiler);
    if (composed) this.entryFilePath = composed.path;
    this.ensureFile(compiler, composed?.source);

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

    const resolvedPaths = resolveRuntimePaths(implementation);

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
    const { resolve } = compiler.options;
    const alias = (resolve.alias ??= {});
    const runtimePath = this.getRuntimeAlias(compiler);
    const addDefaultAlias = (name: string, target: string) => {
      if (Array.isArray(alias)) {
        if (alias.some((entry) => entry.name === name)) return false;
        alias.push({ name, alias: target, onlyModule: true });
      } else {
        if (alias[name] !== undefined || alias[name + '$'] !== undefined)
          return false;
        alias[name + '$'] = target;
      }
      return true;
    };
    if (
      addDefaultAlias('@module-federation/runtime', runtimePath) &&
      !runtimePath.endsWith('.cjs')
    ) {
      utils.enableFederationEsm(resolve);
    }
    addDefaultAlias(
      '@module-federation/runtime-tools',
      implementation || this.runtimeToolsPath,
    );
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
    new HoistContainerReferences().apply(compiler);

    let options = this.ownerOptions;
    if (!options) {
      const plugin = (name: string) =>
        compiler.options.plugins.find(
          (
            candidate,
          ): candidate is WebpackPluginInstance & {
            _options?: typeof this.options;
          } =>
            typeof candidate === 'object' &&
            !!candidate &&
            candidate['name'] === name,
        );
      options = {
        remotes: {},
        ...(plugin('ModuleFederationPlugin') ?? plugin('ContainerPlugin'))
          ?._options,
      };
    }

    this.options = options;
    options.name ||=
      compiler.options.output.uniqueName ||
      `container_${createHash(`${compiler.options.name ?? ''} ${compiler.context}`).slice(0, 8)}`;

    if (
      this.ownerOptions ||
      compiler.parentCompilation ||
      FederationCompositionPlugin.runtimeOf(compiler)
    ) {
      this.install(compiler, options);
    } else {
      compiler.hooks.afterResolvers.tap(
        { name: this.constructor.name, stage: -Infinity },
        () => this.install(compiler, options, 'afterResolvers'),
      );
    }
  }

  private install(
    compiler: Compiler,
    options: moduleFederationPlugin.ModuleFederationPluginOptions,
    phase: 'apply' | 'afterResolvers' = 'apply',
  ) {
    const runtime = FederationCompositionPlugin.runtimeOf(compiler);
    if (runtime) {
      this.entryFilePath = runtime.entryFilePath;
      return;
    }
    FederationCompositionPlugin.setRuntime(compiler, this);

    const resolvedPaths = resolveRuntimePaths(options.implementation);
    this.bundlerRuntimePath = resolvedPaths.bundlerRuntimePath;
    this.runtimePath = resolvedPaths.runtimePath;
    this.runtimeToolsPath = resolvedPaths.runtimeToolsPath;

    this.entryFilePath = this.getFilePath(compiler);

    new EmbedFederationRuntimePlugin().apply(compiler);

    new FederationCompositionPlugin(
      options,
      (composition) => {
        const source = FederationRuntimePlugin.getTemplate(
          compiler,
          options,
          undefined,
          composition,
        );
        const entryPath = FederationRuntimePlugin.entryFilePathFor(
          options,
          source,
        );
        if (!options.virtualRuntimeEntry) {
          // Mark the generated file immutable before webpack snapshots it in make.
          compiler.immutablePaths.add(
            new RegExp(`^${entryPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`),
          );
        }
        return {
          path: entryPath,
          source,
        };
      },
      [
        resolvedPaths.runtimePath,
        options.implementation || resolvedPaths.runtimeToolsPath,
      ],
    ).apply(compiler, phase);

    // Both bootstrap templates contain ESM imports. Their generated .js file
    // must not inherit `type: commonjs` from the working directory's package.
    // Keep automatic parsing so extensionless runtimePlugins still resolve.
    compiler.options.module.rules.push({
      include: (resource) =>
        Boolean(resource) &&
        (resource === this.entryFilePath ||
          resource === composedEntryOf(compiler)?.path),
      type: 'javascript/auto',
    });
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
  }
}

export default FederationRuntimePlugin;
