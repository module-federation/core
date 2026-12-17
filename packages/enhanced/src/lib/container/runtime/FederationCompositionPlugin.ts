import fs from 'fs';
import type { Compilation, Compiler, Module } from 'webpack';
import {
  FAMILY_PACKAGES,
  checkFederationGraph,
  identifyRuntimePackage,
  optionsParticipant,
  planComposition,
  renderComposition,
  resolveImports,
  resolveRuntimeFamily,
  selectMode,
  utils,
  type AdapterName,
  type CompositionPlan,
  type CompositionImports,
  type CompositionPlatform,
  type GraphModule,
  type Participant,
  type RuntimeFamily,
  type RuntimeMode,
} from '@module-federation/managers';
import {
  composeKeyWithSeparator,
  type moduleFederationPlugin,
} from '@module-federation/sdk';
import { normalizeWebpackPath } from '@module-federation/sdk/normalize-webpack-path';
import type FederationRuntimePlugin from './FederationRuntimePlugin';

const WebpackError = require(
  normalizeWebpackPath('webpack/lib/WebpackError'),
) as typeof import('webpack/lib/WebpackError');

const PLUGIN_NAME = 'FederationCompositionPlugin';
const SLOT = Symbol.for('module-federation.composition/1');
const SLOT_VERSION = 1;

export interface ComposedEntry {
  path: string;
  source: string;
  adapters: AdapterName[];
}

interface Outcome {
  family?: RuntimeFamily;
  mode: RuntimeMode;
  plan?: CompositionPlan;
  imports?: CompositionImports;
  entry?: ComposedEntry;
}

export interface CompositionSlot {
  version: typeof SLOT_VERSION;
  participants: Participant[];
  owners: CompositionOwner[];
  sealed: boolean;
  planner?: object;
  runtime?: FederationRuntimePlugin;
  entry?: ComposedEntry;
}

interface CompositionOwner {
  name: string;
  anchor: string;
  platform: CompositionPlatform;
  composedRuntime: boolean;
  externalRuntime: boolean;
  provideExternalRuntime: boolean;
}

type SlotCompiler = Compiler & { [SLOT]?: CompositionSlot };

export const COVERED_BY_OPTIONS = Symbol('covered by ModuleFederationPlugin');
export type CoveredByOptions = typeof COVERED_BY_OPTIONS;

function slotOf(compiler: Compiler): CompositionSlot {
  const target = compiler as SlotCompiler;
  const slot = target[SLOT];
  if (slot !== undefined) {
    if (
      !slot ||
      slot.version !== SLOT_VERSION ||
      !Array.isArray(slot.participants) ||
      !Array.isArray(slot.owners) ||
      typeof slot.sealed !== 'boolean'
    ) {
      throw new Error(
        'Incompatible federation compiler composition contract. All installed copies of @module-federation/enhanced must support composition contract version 1.',
      );
    }
    return slot;
  }
  return (target[SLOT] = {
    version: SLOT_VERSION,
    participants: [],
    owners: [],
    sealed: false,
  });
}

export function buildIdOf(
  compiler: Compiler,
  { name }: { name?: string },
): string | undefined {
  const federationPlugins = compiler.options.plugins.filter(
    (plugin) =>
      !!plugin &&
      (plugin as { name?: unknown }).name === 'ModuleFederationPlugin',
  ).length;
  return name && federationPlugins < 2
    ? composeKeyWithSeparator(name, utils.getBuildVersion())
    : undefined;
}

export const composedEntryOf = (compiler: Compiler) =>
  (compiler as SlotCompiler)[SLOT]?.entry;

type Options = moduleFederationPlugin.ModuleFederationPluginOptions;

class FederationCompositionPlugin {
  private _plan?: CompositionPlan;
  private _family?: RuntimeFamily;
  private _selecting?: Promise<Outcome>;
  private _outcome?: Outcome;

  constructor(
    private readonly _options: Options,
    private readonly _createEntry: (
      composition: string,
    ) => Omit<ComposedEntry, 'adapters'>,
    /** The resolve.alias targets FederationRuntimePlugin writes, which are not user aliases. */
    private readonly _aliasTargets: string[],
  ) {}

  static registerOwner(compiler: Compiler, options: Options): void {
    if (compiler.parentCompilation) {
      throw new Error(
        `ModuleFederationPlugin ${JSON.stringify(options.name)} cannot own a federation runtime on a child compiler. Configure federation on the parent or use a separate top-level compiler.`,
      );
    }
    const slot = slotOf(compiler);
    FederationCompositionPlugin.register(compiler, optionsParticipant(options));
    slot.owners.push({
      name: options.name || '(unnamed)',
      anchor: options.implementation ?? __dirname,
      platform: options.experiments?.optimization?.target ?? 'universal',
      composedRuntime: options.experiments?.composedRuntime !== false,
      externalRuntime: Boolean(options.experiments?.externalRuntime),
      provideExternalRuntime: Boolean(
        options.experiments?.provideExternalRuntime,
      ),
    });
  }

  static register(compiler: Compiler, participant: Participant): void {
    const slot = slotOf(compiler);
    if (slot.sealed) {
      throw new Error(
        `A federation plugin needing ${JSON.stringify(participant.needs)} was applied after the federation runtime plan was sealed in afterResolvers. Apply federation plugins from apply() or afterPlugins.`,
      );
    }
    slot.participants.push(participant);
  }

  static runtimeOf(compiler: Compiler): FederationRuntimePlugin | undefined {
    return slotOf(compiler).runtime;
  }

  static setRuntime(
    compiler: Compiler,
    runtime: FederationRuntimePlugin,
  ): void {
    slotOf(compiler).runtime = runtime;
  }

  apply(compiler: Compiler, phase: 'apply' | 'afterResolvers' = 'apply'): void {
    const slot = slotOf(compiler);
    if (slot.planner) return;
    slot.planner = this;

    const seal = () => {
      slot.sealed = true;
      this._family = validateOwners(slot);
      this._plan = planComposition(
        slot.participants,
        this._options.experiments?.optimization?.target ?? 'universal',
      );
    };
    if (phase === 'afterResolvers') seal();
    else compiler.hooks.afterResolvers.tap(PLUGIN_NAME, seal);
    compiler.hooks.beforeCompile.tapPromise(PLUGIN_NAME, async () => {
      this._selecting ??= this._select(compiler, slot);
      this._outcome = await this._selecting;
    });
    compiler.hooks.thisCompilation.tap(PLUGIN_NAME, (compilation) => {
      if (this._outcome) this._check(compilation, this._outcome);
    });
  }

  private async _select(
    compiler: Compiler,
    slot: CompositionSlot,
  ): Promise<Outcome> {
    const plan = this._plan;
    if (!plan) {
      return {
        mode: {
          mode: 'legacy',
          reason:
            'the federation plan never ran: ModuleFederationPlugin was applied after afterResolvers or to a child compiler',
        },
      };
    }
    const family =
      this._family ??
      resolveRuntimeFamily(this._options.implementation ?? __dirname);
    const mode = await selectMode(family, {
      plan,
      experiments: this._options.experiments,
      externals: compiler.options.externals as never,
      context: compiler.context,
      alias: compiler.options.resolve.alias as never,
      aliasExemptions: this._aliasTargets,
    });
    if (mode.mode === 'unsupported') return { family, mode };
    if (mode.mode === 'legacy') {
      const id = buildIdOf(compiler, this._options);
      const exports = family.members['@module-federation/runtime']?.exports;
      const needsLegacyBuildId =
        id &&
        !(exports && typeof exports === 'object' && './compose' in exports);
      // Fold the full runtime's compatibility branches without pruning any handlers.
      new compiler.webpack.DefinePlugin({
        FEDERATION_OPTIMIZE_NO_REMOTE: false,
        FEDERATION_OPTIMIZE_NO_SHARED: false,
        FEDERATION_OPTIMIZE_NO_SNAPSHOT_PLUGIN: false,
        FEDERATION_HAS_EXPOSES: true,
        ...(needsLegacyBuildId
          ? { FEDERATION_BUILD_IDENTIFIER: JSON.stringify(id) }
          : {}),
      }).apply(compiler);
      return { family, mode };
    }
    const imports = resolveImports(plan, family);
    const composition = renderComposition(
      plan,
      imports,
      buildIdOf(compiler, this._options),
    );
    slot.entry = { ...this._createEntry(composition), adapters: plan.adapters };
    return { family, mode, plan, imports, entry: slot.entry };
  }

  private _check(
    compilation: Compilation,
    { family, mode, plan, imports, entry }: Outcome,
  ) {
    if (mode.mode === 'unsupported') {
      compilation.errors.push(
        new WebpackError(
          `The federation runtime cannot be composed: ${mode.reason}.`,
        ),
      );
      return;
    }
    if (mode.mode === 'legacy') {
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
    compilation.hooks.finishModules.tap(PLUGIN_NAME, (modules) => {
      const findings = checkFederationGraph({
        ...summarize(compilation, modules),
        family,
        composed: entry && {
          plan,
          imports,
          adapters: entry.adapters,
          ...summarizeBootstraps(compilation),
        },
      });
      for (const message of findings.errors)
        compilation.errors.push(new WebpackError(message));
      for (const message of findings.warnings)
        compilation.warnings.push(new WebpackError(message));
    });
  }
}

function validateOwners(slot: CompositionSlot): RuntimeFamily | undefined {
  if (!slot.owners.some((owner) => owner.composedRuntime)) return;
  if (
    slot.participants.filter((participant) => participant.kind === 'options')
      .length !== slot.owners.length
  ) {
    throw new Error(
      'A federation options participant did not register its runtime owner. All installed copies of @module-federation/enhanced must support composition contract version 1.',
    );
  }
  const owners = slot.owners.map((owner) => {
    const family = resolveRuntimeFamily(owner.anchor);
    const identity = FAMILY_PACKAGES.map((name) => {
      const member = family.members[name];
      return member
        ? [name, member.name, realPath(member.root)]
        : [name, 'missing', realPath(owner.anchor)];
    });
    const policy = {
      platform: owner.platform,
      composedRuntime: owner.composedRuntime,
      externalRuntime: owner.externalRuntime,
      provideExternalRuntime: owner.provideExternalRuntime,
    };
    return {
      family,
      signature: JSON.stringify([identity, policy]),
      description: `${JSON.stringify(owner.name)} (${Object.entries(policy)
        .map(([key, value]) => `${key}=${value}`)
        .join(', ')}, family=${JSON.stringify(identity)})`,
    };
  });
  if (new Set(owners.map(({ signature }) => signature)).size > 1) {
    throw new Error(
      `Conflicting federation runtime owners on one compiler: ${owners
        .map(({ description }) => description)
        .sort()
        .join(
          '; ',
        )}. Use the same runtime family, target, and external-runtime policy for every owner.`,
    );
  }
  return owners[0]?.family;
}

function realPath(file: string): string {
  try {
    return fs.realpathSync(file);
  } catch {
    return file;
  }
}

const CONTAINER_ENTRY_PREFIX = 'container entry ';
function summarize(compilation: Compilation, modules: Iterable<Module>) {
  const summary: { modules: GraphModule[]; externalUserRequests: string[] } = {
    modules: [],
    externalUserRequests: [],
  };
  // descriptionFileRoot keeps symlinks; the runtime family records real paths.
  const realRoots = new Map<string, string>();
  const realRoot = (root: string) => {
    let real = realRoots.get(root);
    if (real === undefined) {
      try {
        real = fs.realpathSync(root);
      } catch {
        // A root outside the real disk (memfs, zip archives) is compared as resolved.
        real = root;
      }
      realRoots.set(root, real);
    }
    return real;
  };
  for (const module of modules) {
    const { userRequest, rawRequest, resource, resourceResolveData } =
      module as Module & {
        userRequest?: string;
        rawRequest?: string;
        resource?: string;
        resourceResolveData?: {
          descriptionFileData?: { name?: unknown };
          descriptionFileRoot?: string;
        };
      };
    if (module.type === 'javascript/dynamic' && isContainerEntry(module)) {
      summary.modules.push({ type: 'container-entry' });
      continue;
    }
    if (module instanceof compilation.compiler.webpack.ExternalModule) {
      if (userRequest) summary.externalUserRequests.push(userRequest);
      continue;
    }
    const name = resourceResolveData?.descriptionFileData?.name;
    const root = resourceResolveData?.descriptionFileRoot;
    summary.modules.push({
      type: module.type,
      request: rawRequest,
      resource,
      package:
        typeof name === 'string' && root
          ? { name, root: realRoot(root) }
          : resource
            ? identifyRuntimePackage(resource)
            : undefined,
    });
  }
  return summary;
}

const isContainerEntry = (module: Module) =>
  module.identifier().startsWith(CONTAINER_ENTRY_PREFIX);

function summarizeBootstraps(compilation: Compilation) {
  const { moduleGraph } = compilation;
  const { NormalModule } = compilation.compiler.webpack;
  const bootstraps = new Set<Module>();
  for (const dependency of compilation.globalEntry.includeDependencies) {
    if (dependency.type !== 'federation runtime dependency') continue;
    const module = moduleGraph.getModule(dependency);
    if (module) bootstraps.add(module);
  }
  const bootstrapImports: { request: string; resource?: string }[] = [];
  for (const bootstrap of bootstraps) {
    for (const { dependency, module } of moduleGraph.getOutgoingConnections(
      bootstrap,
    )) {
      const request = (dependency as { request?: string } | null)?.request;
      if (request !== undefined) {
        bootstrapImports.push({
          request,
          resource:
            module instanceof NormalModule ? module.resource : undefined,
        });
      }
    }
  }
  return { bootstraps: bootstraps.size, bootstrapImports };
}

export default FederationCompositionPlugin;
