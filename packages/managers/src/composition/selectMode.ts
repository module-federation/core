import { FAMILY_PACKAGES, RUNTIME_FAMILY, type RuntimeFamily } from './family';
import type { CompositionPlan } from './plan';
import { resolveImports } from './resolveImports';
import { resolveRuntimeImport } from './resolveRuntimeImport';

type ExternalCallback = (err?: Error | null, value?: unknown) => void;
type ExternalFunction = (...args: any[]) => unknown;
type ExternalItem =
  | string
  | RegExp
  | Record<string, unknown>
  | ExternalFunction;
type AliasValue = string | false | readonly string[];

export interface ModeInputs {
  /** Probe the actual composition requests, including their resolved paths. */
  plan?: CompositionPlan;
  experiments?: {
    composedRuntime?: boolean;
    externalRuntime?: unknown;
    provideExternalRuntime?: unknown;
  };
  externals?: ExternalItem | readonly ExternalItem[];
  /** Passed to function externals as `context`. */
  context?: string;
  alias?:
    | Record<string, AliasValue>
    | readonly { name: string; alias: AliasValue }[];
  /** Alias targets written by the bundler or the wrapper, not by the user. */
  aliasExemptions?: readonly string[];
  /** Rspack only: whether `compiler.rspack.experiments.VirtualModulesPlugin` exists. */
  virtualModulesPlugin?: boolean;
}

export type RuntimeMode =
  | { mode: 'composed' }
  | {
      mode: 'legacy';
      reason: string;
      /** The user explicitly requested the full runtime. */
      requested?: true;
    }
  | { mode: 'unsupported'; reason: string };

const hasOwn = (object: object, key: string) =>
  Object.prototype.hasOwnProperty.call(object, key);

export async function selectMode(
  family: RuntimeFamily,
  inputs: ModeInputs,
): Promise<RuntimeMode> {
  if (inputs.experiments?.composedRuntime === false) {
    return {
      mode: 'legacy',
      reason: 'experiments.composedRuntime is false',
      requested: true,
    };
  }
  const problem = familyProblem(family);
  if (problem !== undefined) {
    const predatesComposition = FAMILY_PACKAGES.every((pkg) => {
      const member = family.members[pkg];
      return (
        member?.name === pkg &&
        !RUNTIME_FAMILY[pkg].some((key) =>
          declaresExportKey(member.exports, key),
        )
      );
    });
    return predatesComposition
      ? { mode: 'legacy', reason: problem }
      : { mode: 'unsupported', reason: problem };
  }
  const requested = experimentProblem(inputs);
  if (requested !== undefined) {
    return { mode: 'legacy', reason: requested, requested: true };
  }
  const reason =
    (await externalsProblem(inputs, family)) ??
    aliasProblem(inputs) ??
    (inputs.virtualModulesPlugin === false
      ? 'this @rspack/core has no experiments.VirtualModulesPlugin'
      : undefined);
  return reason === undefined
    ? { mode: 'composed' }
    : { mode: 'legacy', reason };
}

function familyProblem(family: RuntimeFamily): string | undefined {
  const { anchor, members } = family;
  let from = anchor;
  for (const pkg of FAMILY_PACKAGES) {
    const member = members[pkg];
    if (!member) return `${pkg} could not be resolved from ${from}`;
    if (member.name !== pkg) {
      return `${pkg} at ${member.root} is named ${JSON.stringify(member.name)}`;
    }
    const missing = RUNTIME_FAMILY[pkg].find(
      (key) => !declaresExportKey(member.exports, key),
    );
    if (missing) {
      return `${pkg} at ${member.root} does not export "${missing}": the installed runtime family lacks the subpath exports this build needs; install aligned @module-federation runtime packages that provide the required composition exports`;
    }
    for (const subpath of RUNTIME_FAMILY[pkg]) {
      const resolved = resolveRuntimeImport(family, pkg, subpath);
      if (resolved.type === 'unavailable') return resolved.reason;
    }
    from = member.root;
  }
  return undefined;
}

const declaresExportKey = (exportsField: unknown, key: string) =>
  typeof exportsField === 'object' &&
  exportsField !== null &&
  hasOwn(exportsField, key);

function experimentProblem({ experiments }: ModeInputs): string | undefined {
  if (experiments?.externalRuntime) return 'experiments.externalRuntime is set';
  if (experiments?.provideExternalRuntime) {
    return 'experiments.provideExternalRuntime is set';
  }
  return undefined;
}

async function externalsProblem(
  { externals, context = '', plan }: ModeInputs,
  family: RuntimeFamily,
): Promise<string | undefined> {
  if (externals === undefined) return undefined;
  const items = Array.isArray(externals) ? externals : [externals];
  const requests = new Set<string>(FAMILY_PACKAGES);
  if (plan) {
    // These imports come from the composed bootstrap's dependencies.
    for (const [pkg, subpath] of [
      ['@module-federation/runtime', './compose'],
      ['@module-federation/runtime', './instance'],
      ['@module-federation/runtime-core', './kernel'],
      ['@module-federation/sdk', './core'],
    ] as const) {
      requests.add(`${pkg}/${subpath.slice(2)}`);
      const resolved = resolveRuntimeImport(family, pkg, subpath);
      if (resolved.type === 'resolved') requests.add(resolved.path);
    }
    for (const [request, resolved] of Object.entries(
      resolveImports(plan, family),
    )) {
      requests.add(request);
      requests.add(resolved);
    }
  }
  for (const request of requests) {
    for (const item of items) {
      try {
        if (await matchesExternal(item, request, context)) {
          return `${request} is externalized`;
        }
      } catch (error) {
        return `externals could not be checked for ${request}: ${(error as Error)?.message ?? error}`;
      }
    }
  }
  return undefined;
}

// Mirrors webpack's ExternalModuleFactoryPlugin: `false` and `undefined` mean not external.
async function matchesExternal(
  item: ExternalItem,
  request: string,
  context: string,
): Promise<boolean> {
  if (typeof item === 'string') return item === request;
  if (item instanceof RegExp) {
    const { lastIndex } = item;
    try {
      item.lastIndex = 0;
      return item.test(request);
    } finally {
      item.lastIndex = lastIndex;
    }
  }
  if (typeof item === 'function') {
    const value = await callExternal(item, request, context);
    return value !== undefined && value !== false;
  }
  const { byLayer } = item;
  if (typeof byLayer === 'function') {
    throw new Error(
      'externals.byLayer is a function, so its layers cannot be listed',
    );
  }
  if (typeof byLayer === 'object' && byLayer !== null) {
    for (const layer of Object.values(byLayer)) {
      if (await matchesExternal(layer as ExternalItem, request, context)) {
        return true;
      }
    }
  }
  return (
    hasOwn(item, request) &&
    item[request] !== false &&
    item[request] !== undefined
  );
}

const resolveUnavailable = (
  _context: string,
  request: string,
  callback?: ExternalCallback,
) => {
  const error = new Error(
    `externals cannot resolve "${request}" before the compilation exists`,
  );
  if (!callback) return Promise.reject(error);
  callback(error);
  return undefined;
};

function callExternal(
  fn: ExternalFunction,
  request: string,
  context: string,
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const callback: ExternalCallback = (err, value) =>
      err ? reject(err) : resolve(value);
    const result =
      fn.length === 3
        ? fn(context, request, callback)
        : fn(
            {
              request,
              context,
              dependencyType: 'esm',
              contextInfo: {
                issuer: '',
                issuerLayer: null,
                compiler: undefined,
              },
              getResolve: () => resolveUnavailable,
            },
            callback,
          );
    // An undefined return means the answer comes through the callback, as in
    // webpack; fn.length misses callbacks with default values.
    if (result && typeof (result as Promise<unknown>).then === 'function') {
      (result as Promise<unknown>).then(resolve, reject);
    } else if (result !== undefined) {
      resolve(result);
    }
  });
}

function aliasProblem({
  alias,
  aliasExemptions = [],
}: ModeInputs): string | undefined {
  if (!alias) return undefined;
  const entries = Array.isArray(alias)
    ? alias.map(({ name, alias: value }) => [name, value] as const)
    : Object.entries(alias);
  for (const [key, value] of entries) {
    const name = key.endsWith('$') ? key.slice(0, -1) : key;
    const pkg = FAMILY_PACKAGES.find(
      (pkg) =>
        pkg === name ||
        pkg.startsWith(`${name}/`) ||
        name.startsWith(`${pkg}/`),
    );
    if (!pkg) continue;
    const targets = Array.isArray(value) ? value : [value];
    if (!targets.every((target) => aliasExemptions.includes(target))) {
      return `${pkg} is aliased by resolve.alias["${key}"]`;
    }
  }
  return undefined;
}
