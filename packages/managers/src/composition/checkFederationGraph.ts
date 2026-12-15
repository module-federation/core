import {
  FAMILY_PACKAGES,
  type FamilyPackage,
  type RuntimeFamily,
} from './family';
import type { AdapterName, CompositionPlan } from './plan';
import {
  RUNTIME_INTEROP_REQUEST,
  type CompositionImports,
} from './resolveImports';

export interface GraphModule {
  /** The module type; the caller passes 'container-entry' for a ContainerEntryModule. */
  type: string;
  resource?: string;
  /** Original request before aliases or module replacements (NormalModule.rawRequest). */
  request?: string;
  /** The module's description file: package name and directory. */
  package?: { name: string; root: string };
}

export interface FederationGraphSummary {
  modules: readonly GraphModule[];
  /** `userRequest` of every ExternalModule: the import name, not the external target in `request`. */
  externalUserRequests: readonly string[];
  family?: RuntimeFamily;
  /** Present when the compilation uses the composed bootstrap. */
  composed?: {
    adapters: readonly AdapterName[];
    bootstraps: number;
    /** Final capabilities; adapters alone do not establish their availability. */
    plan?: Pick<CompositionPlan, 'remote' | 'shared'>;
    /** The exact paths selected for the bootstrap and public runtime root. */
    imports?: CompositionImports;
    /** Original requests and resolved resources on the bootstrap's outgoing edges. */
    bootstrapImports?: readonly { request: string; resource?: string }[];
  };
}

export interface GraphFindings {
  errors: string[];
  warnings: string[];
}

const ADAPTER_OF_MODULE: Record<string, AdapterName> = {
  'remote-module': 'remotes',
  'consume-shared-module': 'consumes',
  'provide-module': 'share-scope',
  'container-entry': 'container',
};

const familyPackageOf = (request: string) =>
  FAMILY_PACKAGES.find(
    (pkg) => request === pkg || request.startsWith(`${pkg}/`),
  );

const withForwardSlashes = (file: string) => file.replace(/\\/g, '/');

const resourcePath = (request: string) =>
  withForwardSlashes(
    request.slice(request.lastIndexOf('!') + 1).split(/[?#]/)[0],
  );

const CAPABILITY_OF_MODULE = {
  'remote-module': { capability: 'remote', option: 'disableRemote' },
  'consume-shared-module': { capability: 'shared', option: 'disableShared' },
  'provide-module': { capability: 'shared', option: 'disableShared' },
} as const;

export function checkFederationGraph(
  summary: FederationGraphSummary,
): GraphFindings {
  const errors: string[] = [];
  const warnings: string[] = [];
  const { composed } = summary;
  const importedPackages = new Map(
    Object.entries(composed?.imports ?? {}).map(
      ([request, resource]) =>
        [resourcePath(resource), familyPackageOf(request)] as const,
    ),
  );

  if (composed) {
    const missing = new Map<AdapterName, string>();
    const disabled = new Map<'remote' | 'shared', string>();
    for (const { type } of summary.modules) {
      const adapter = ADAPTER_OF_MODULE[type];
      if (adapter && !composed.adapters.includes(adapter))
        missing.set(adapter, type);
      const requirement =
        CAPABILITY_OF_MODULE[type as keyof typeof CAPABILITY_OF_MODULE];
      if (requirement && composed.plan?.[requirement.capability] === false) {
        disabled.set(
          requirement.capability,
          `A ${type} is in the graph but experiments.optimization.${requirement.option} disables the "${requirement.capability}" capability it needs. Remove that module or enable the capability; an adapter cannot override an explicit disable.`,
        );
      }
    }
    for (const [adapter, type] of [...missing].sort(([a], [b]) =>
      a < b ? -1 : 1,
    )) {
      errors.push(
        `A ${type} is in the graph but the federation bootstrap has no "${adapter}" adapter. Register the plugin that creates it with the federation plan.`,
      );
    }
    errors.push(...disabled.values());
    const familyRoots = Object.values(summary.family?.members ?? {}).map(
      ({ root }) => `${resourcePath(root).replace(/\/$/, '')}/`,
    );
    const externalResources = new Set<string>();
    for (const request of [...new Set(summary.externalUserRequests)].sort()) {
      const resource = resourcePath(request);
      if (
        familyPackageOf(resource) ||
        importedPackages.has(resource) ||
        familyRoots.some((root) => resource.startsWith(root))
      ) {
        externalResources.add(resource);
        errors.push(
          `"${request}" is external, but the composed federation bootstrap imports the runtime. Remove it from externals, or set experiments.externalRuntime to externalize the whole runtime.`,
        );
      }
    }
    if (composed.bootstraps === 1 && composed.bootstrapImports) {
      const resolved = new Map<string, Set<string | undefined>>();
      for (const { request, resource } of composed.bootstrapImports) {
        const key = withForwardSlashes(request);
        const targets = resolved.get(key) ?? new Set();
        targets.add(
          resource === undefined ? undefined : withForwardSlashes(resource),
        );
        resolved.set(key, targets);
      }
      const { [RUNTIME_INTEROP_REQUEST]: _runtimeAlias, ...bootstrapImports } =
        composed.imports ?? {};
      for (const [request, file] of Object.entries(bootstrapImports)) {
        const expected = withForwardSlashes(file);
        if (externalResources.has(expected)) continue;
        const targets = resolved.get(expected);
        if (targets?.size === 1 && targets.has(expected)) continue;
        errors.push(
          `The federation bootstrap import "${request}" did not resolve to "${file}". Remove any resolver override for this import.`,
        );
      }
    }
    if (composed.bootstraps !== 1) {
      errors.push(
        `The compilation has ${composed.bootstraps} federation bootstraps. Use one ModuleFederationPlugin per compilation.`,
      );
    }
  }

  const byRoot = new Map<
    string,
    { pkg: FamilyPackage; root: string; kinds: Set<string> }
  >();
  const ownerConflicts = new Set<string>();
  for (const { resource, request, package: owner } of summary.modules) {
    const original = request && resourcePath(request);
    const requestedPackage =
      original && (familyPackageOf(original) ?? importedPackages.get(original));
    const pkg =
      requestedPackage || FAMILY_PACKAGES.find((name) => name === owner?.name);
    if (!pkg || !owner) continue;
    const root = resourcePath(owner.root);
    const key = `${pkg}\0${root}`;
    if (owner.name !== pkg && !ownerConflicts.has(key)) {
      ownerConflicts.add(key);
      (composed ? errors : warnings).push(
        `${pkg} resolved to package ${JSON.stringify(owner.name)} at ${root}. Use the selected runtime family instead of replacing individual runtime modules.`,
      );
    }
    const entry = byRoot.get(key) ?? { pkg, root, kinds: new Set<string>() };
    const file = resource && resourcePath(resource);
    if (file?.endsWith('.cjs')) entry.kinds.add('.cjs');
    else if (file && /\.m?js$/.test(file)) entry.kinds.add('.js');
    byRoot.set(key, entry);
  }
  for (const [, { pkg, root, kinds }] of [...byRoot].sort(([a], [b]) =>
    a < b ? -1 : 1,
  )) {
    const member = summary.family?.members[pkg];
    if (member && resourcePath(member.root) !== root) {
      (composed ? errors : warnings).push(
        `${pkg} resolved to ${root}, outside the runtime family at ${member.root}. Deduplicate the federation runtime packages.`,
      );
    }
    if (kinds.size > 1) {
      (composed ? errors : warnings).push(
        `${pkg} at ${root} is in the graph as both .cjs and .js, so it runs twice. Import it through one module format.`,
      );
    }
  }
  return { errors, warnings };
}
