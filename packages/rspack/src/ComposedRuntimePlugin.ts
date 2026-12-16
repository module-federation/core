import { createHash } from 'node:crypto';
import path from 'node:path';
import { resolveNativeRuntimeEntries } from './resolveNativeRuntimeEntries';
import type { Compilation, Compiler, Module } from '@rspack/core';
import {
  checkFederationGraph,
  identifyRuntimePackage,
  planComposition,
  renderComposition,
  resolveImports,
  resolveRuntimeFamily,
  optionsParticipant,
  selectMode,
  type CompositionImports,
  type CompositionPlan,
  type GraphModule,
  type Participant,
  type RuntimeFamily,
  type RuntimeMode,
} from '@module-federation/managers';
import type { moduleFederationPlugin } from '@module-federation/sdk';

const PLUGIN_NAME = 'RspackComposedRuntimePlugin';
const RUNTIME = '@module-federation/runtime';

type Options = moduleFederationPlugin.ModuleFederationPluginOptions;

interface Composition {
  family: RuntimeFamily;
  plan?: CompositionPlan;
  imports?: CompositionImports;
  bootstrapPath?: string;
  renderError?: unknown;
}

export class ComposedRuntimePlugin {
  constructor(
    private readonly _options: Options,
    private readonly _native: {
      runtimeTools: string;
      bundlerRuntime: string;
      runtime: string;
      runtimeAlias?: unknown;
      runtimeAliasKey?: string;
    },
    private readonly _buildId: string,
  ) {}

  apply(compiler: Compiler): void {
    let composition: Composition | undefined;
    let deciding: Promise<RuntimeMode> | undefined;
    let mode: RuntimeMode | undefined;

    // VirtualModulesPlugin reads its modules in afterEnvironment.
    compiler.hooks.environment.tap(PLUGIN_NAME, () => {
      composition = this._render(compiler);
    });
    // rspack reads resolve.alias and its builtin plugins when it creates its native
    // compiler, after beforeRun and watchRun.
    const decide = async () => {
      deciding ??= this._decide(compiler, composition!);
      mode = await deciding;
    };
    compiler.hooks.beforeRun.tapPromise(PLUGIN_NAME, decide);
    compiler.hooks.watchRun.tapPromise(PLUGIN_NAME, decide);
    compiler.hooks.thisCompilation.tap(PLUGIN_NAME, (compilation) => {
      const { WebpackError } = compiler.webpack;
      if (mode?.mode === 'unsupported') {
        compilation.errors.push(
          new WebpackError(
            `The federation runtime cannot be composed: ${mode.reason}.`,
          ),
        );
        return;
      }
      if (mode?.mode === 'legacy') {
        const disabled = (
          ['disableRemote', 'disableShared', 'disableSnapshot'] as const
        ).filter((option) => this._options.experiments?.optimization?.[option]);
        const optimizationNote = disabled.length
          ? ` The ${disabled.join(', ')} options do not prune the full runtime selected for this build.`
          : '';
        if (!mode.requested || disabled.length) {
          compilation.warnings.push(
            new WebpackError(
              `This build uses the full federation runtime because ${mode.reason}.${optimizationNote}`,
            ),
          );
        }
      }
      if (mode?.mode === 'composed') {
        compilation.hooks.finishModules.tap(PLUGIN_NAME, (modules) =>
          checkGraph(compilation, modules, composition!),
        );
      }
    });
  }

  private _render(compiler: Compiler): Composition {
    const family = resolveRuntimeFamily(this._native.runtimeTools);
    const VirtualModulesPlugin = virtualModulesPluginOf(compiler);
    if (!VirtualModulesPlugin) return { family };
    const participants: Participant[] = [
      optionsParticipant(this._options),
      // Native emits __webpack_init_sharing__ even without static federation imports.
      { kind: 'needs', needs: ['share-scope'] },
    ];
    // rspack's async startup runtime installs its consumes handler even without shared modules.
    if (this._options.experiments?.asyncStartup) {
      participants.push({ kind: 'needs', needs: ['consumes'] });
    }
    const plan = planComposition(
      participants,
      this._options.experiments?.optimization?.target ?? 'universal',
    );
    let source: string;
    let imports: CompositionImports;
    try {
      imports = resolveImports(plan, family);
      source = renderComposition(plan, imports, this._buildId);
    } catch (renderError) {
      return { family, plan, renderError };
    }
    const name = this._options.name!.replace(/[^\w.-]/g, '_');
    const hash = createHash('sha256').update(source).digest('hex').slice(0, 12);
    const file = path.resolve(
      compiler.context,
      `node_modules/.federation/rspack/${name}.${hash}.mjs`,
    );
    new VirtualModulesPlugin({ [file]: source }).apply(compiler);
    return { family, plan, imports, bootstrapPath: file };
  }

  private async _decide(
    compiler: Compiler,
    { family, plan, imports, bootstrapPath, renderError }: Composition,
  ): Promise<RuntimeMode> {
    const { resolve } = compiler.options;
    const alias = (resolve.alias ?? {}) as Record<string, unknown>;
    const exactRoot = `${RUNTIME}$`;
    const nativeRuntimeAlias = this._native.runtimeAlias;
    const runtimeAliasKey = this._native.runtimeAliasKey;
    // The entry must still belong to the alias added by the native plugin.
    // A user may supply or replace even a known entry from this same family.
    const nativeOwnsRuntimeAlias =
      (runtimeAliasKey === RUNTIME || runtimeAliasKey === exactRoot) &&
      typeof nativeRuntimeAlias === 'string' &&
      alias[runtimeAliasKey] === nativeRuntimeAlias &&
      (nativeRuntimeAlias === this._native.runtime ||
        resolveNativeRuntimeEntries(
          RUNTIME,
          this._native.runtime,
          this._native.runtimeTools,
        ).includes(nativeRuntimeAlias));
    const runtimeAliases = nativeOwnsRuntimeAlias ? [nativeRuntimeAlias] : [];
    const mode = await selectMode(family, {
      plan,
      experiments: this._options.experiments,
      externals: compiler.options.externals as never,
      context: compiler.context,
      alias: alias as never,
      aliasExemptions: [this._native.runtimeTools, ...runtimeAliases],
      virtualModulesPlugin: Boolean(virtualModulesPluginOf(compiler)),
    });
    if (mode.mode === 'legacy') {
      this._configureFullRuntime(compiler, family, nativeOwnsRuntimeAlias);
      return mode;
    }
    if (mode.mode !== 'composed') return mode;
    if (!bootstrapPath) throw renderError;
    const bundlerEntries = resolveNativeRuntimeEntries(
      '@module-federation/webpack-bundler-runtime',
      this._native.bundlerRuntime,
      this._native.runtimeTools,
    );
    // Any competing user root alias keeps authority over the native alias.
    for (const entry of [
      ...bundlerEntries,
      ...[RUNTIME, exactRoot].filter(
        (key) => !nativeOwnsRuntimeAlias || key !== runtimeAliasKey,
      ),
    ]) {
      if (alias[entry] !== undefined) {
        this._configureFullRuntime(compiler, family, nativeOwnsRuntimeAlias);
        return {
          mode: 'legacy',
          reason: `resolve.alias already maps ${entry}`,
        };
      }
    }
    const runtimeEntry = imports?.[`${RUNTIME}/bundler-interop`];
    if (!runtimeEntry) {
      throw new Error(
        'The composed runtime family did not resolve @module-federation/runtime/bundler-interop.',
      );
    }
    const composedAliases = {
      ...alias,
      ...Object.fromEntries(
        bundlerEntries.map((entry) => [entry, bootstrapPath]),
      ),
    };
    if (nativeOwnsRuntimeAlias && runtimeAliasKey) {
      // Native's package prefix alias points at one file. Restrict the redirect
      // to the root so public subpaths keep their package export resolution.
      delete composedAliases[runtimeAliasKey];
      composedAliases[exactRoot] = runtimeEntry;
    }
    resolve.alias = composedAliases as typeof resolve.alias;
    return mode;
  }

  private _configureFullRuntime(
    compiler: Compiler,
    family: RuntimeFamily,
    nativeOwnsRuntimeAlias: boolean,
  ): void {
    // Older runtimes register their share map during construction, before hooks run.
    new compiler.webpack.DefinePlugin({
      FEDERATION_BUILD_IDENTIFIER: JSON.stringify(this._buildId),
    }).apply(compiler);

    const key = this._native.runtimeAliasKey;
    if (!nativeOwnsRuntimeAlias || !key) return;
    const { resolve } = compiler.options;
    const alias = (resolve.alias ?? {}) as Record<string, unknown>;
    const exactRoot = RUNTIME + '$';
    const otherRoot = key === exactRoot ? RUNTIME : exactRoot;
    if (alias[otherRoot] !== undefined) return;

    const member = family.members[RUNTIME];
    const exports = member?.exports as Record<string, unknown> | undefined;
    const entry = exports?.['./bundler-interop'];
    if (!member || typeof entry !== 'string' || !entry.startsWith('./')) return;
    const aliases = { ...alias };
    delete aliases[key];
    // The native runtime and public ESM /instance API must share their instance slot.
    aliases[exactRoot] = path.resolve(member.root, entry);
    resolve.alias = aliases as typeof resolve.alias;
  }
}

// A second Rspack binding can create modules with different constructors.
type ResolvedModule = Module & {
  resource?: string;
  rawRequest?: string;
  userRequest?: string;
};

function checkGraph(
  compilation: Compilation,
  modules: Iterable<ResolvedModule>,
  { family, plan, imports, bootstrapPath }: Composition,
) {
  const { WebpackError } = compilation.compiler.webpack;
  const bootstrapDir = path.dirname(bootstrapPath!) + path.sep;
  const summary: GraphModule[] = [];
  const externalUserRequests: string[] = [];
  const owners = new Map<string, ReturnType<typeof identifyRuntimePackage>>();
  const ownerOf = (resource: string) => {
    const directory = path.dirname(resource.split(/[?#]/)[0]);
    if (!owners.has(directory)) {
      owners.set(directory, identifyRuntimePackage(resource));
    }
    return owners.get(directory);
  };
  let bootstraps = 0;
  const bootstrapImports: { request: string; resource?: string }[] = [];
  for (const module of modules) {
    const identifier = module.identifier();
    if (identifier.startsWith('external ') && module.userRequest) {
      externalUserRequests.push(module.userRequest);
    } else if (identifier.startsWith('container entry ')) {
      summary.push({ type: 'container-entry' });
    } else {
      const { resource, rawRequest } = module;
      if (resource?.startsWith(bootstrapDir)) {
        bootstraps++;
        for (const {
          dependency,
          module: target,
        } of compilation.moduleGraph.getOutgoingConnections(module)) {
          const { request } = dependency;
          if (request !== undefined) {
            const resolved: ResolvedModule | null = target;
            bootstrapImports.push({ request, resource: resolved?.resource });
          }
        }
      }
      summary.push({
        type: module.type,
        resource,
        request: rawRequest,
        package: resource ? ownerOf(resource) : undefined,
      });
    }
  }
  const findings = checkFederationGraph({
    modules: summary,
    externalUserRequests,
    family,
    composed: {
      adapters: plan!.adapters,
      plan,
      imports,
      bootstraps,
      bootstrapImports,
    },
  });
  for (const message of findings.errors)
    compilation.errors.push(new WebpackError(message));
  for (const message of findings.warnings)
    compilation.warnings.push(new WebpackError(message));
}

// @rspack/core 0.7 has no compiler.rspack and no experiments export.
const virtualModulesPluginOf = (compiler: Compiler) =>
  compiler.webpack.experiments?.VirtualModulesPlugin;
