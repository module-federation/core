import fs from 'node:fs';
import path from 'node:path';
import type { moduleFederationPlugin } from '@module-federation/sdk';
import type {
  Compilation,
  Compiler,
  Module,
  WebpackPluginInstance,
} from 'webpack';

const PLUGIN_NAME = 'ExposeEagerPlugin';
const FACTORY_ENTRY_PREFIX = '__mf_expose_eager_factory__';
const EMPTY_FACTORY_ENTRY = 'data:text/javascript,export%20%7B%7D%3B';

const ALWAYS_FORBIDDEN_DATA_PACKAGES = new Set([
  'react',
  'react-dom',
  'scheduler',
]);
const FORBIDDEN_STYLE_RE = /\.(?:css|less|scss|sass|styl)(?:\?|$)/i;
const DATA_EXPOSE_KEY_RE = /\.data(?:\.client)?$/;

export interface ExposeEagerEntry {
  exposeKey: string;
  requests: string[];
}

export interface ExposeEagerPluginObjectOptions {
  containerName: string;
  entries: ExposeEagerEntry[];
  shared?: moduleFederationPlugin.ModuleFederationPluginOptions['shared'];
  /**
   * Enforce that synchronous dependency closures of eager `.data(.client)` exposes
   * contain no `ConsumeSharedModule`, shared/React packages, or CSS assets.
   * @default true
   */
  validateDataExposeClosure?: boolean;
}

interface MFPluginLike {
  name?: string;
  _options?: moduleFederationPlugin.ModuleFederationPluginOptions;
}

const KNOWN_MF_PLUGIN_NAMES = new Set([
  'ModuleFederationPlugin',
  'RspackModuleFederationPlugin',
  'EnhancedModuleFederationPlugin',
  'VmokPlugin',
]);

function isDataExposeKey(exposeKey: string): boolean {
  const normalized = exposeKey.replace(/^\.\//, '');
  return (
    normalized === 'data' ||
    normalized === 'data.client' ||
    DATA_EXPOSE_KEY_RE.test(normalized)
  );
}

function findMFPluginOptions(compiler: Compiler): {
  name: string;
  exposes: Record<string, unknown>;
  shared?: moduleFederationPlugin.ModuleFederationPluginOptions['shared'];
} {
  const mfPlugin = (compiler.options.plugins || []).find((plugin) => {
    if (!plugin || typeof plugin !== 'object') return false;
    const candidate = plugin as MFPluginLike;
    if (candidate.name && KNOWN_MF_PLUGIN_NAMES.has(candidate.name)) {
      return Boolean(candidate._options?.name && candidate._options?.exposes);
    }
    return Boolean(
      candidate._options &&
      typeof candidate._options.name === 'string' &&
      candidate._options.exposes &&
      typeof candidate._options.exposes === 'object',
    );
  }) as MFPluginLike | undefined;

  const options = mfPlugin?._options;
  if (!options || typeof options.name !== 'string' || !options.name) {
    throw new Error(
      `[${PLUGIN_NAME}] Cannot find ModuleFederationPlugin options. ` +
        'Apply this plugin together with ModuleFederationPlugin or pass { containerName, entries }.',
    );
  }
  if (
    !options.exposes ||
    typeof options.exposes !== 'object' ||
    Array.isArray(options.exposes)
  ) {
    throw new Error(
      `[${PLUGIN_NAME}] ModuleFederationPlugin must configure exposes as an object.`,
    );
  }

  return {
    name: options.name,
    exposes: options.exposes as Record<string, unknown>,
    shared: options.shared,
  };
}

function resolveEntriesFromKeys(
  exposes: Record<string, unknown>,
  exposeKeys: readonly string[],
): ExposeEagerEntry[] {
  const entries: ExposeEagerEntry[] = [];
  for (const key of exposeKeys) {
    if (!Object.prototype.hasOwnProperty.call(exposes, key)) {
      throw new Error(
        `[${PLUGIN_NAME}] Cannot find expose key ${JSON.stringify(key)} in ModuleFederationPlugin.`,
      );
    }
    const raw = exposes[key];
    let requests: string[] = [];
    if (typeof raw === 'string') {
      requests = [raw];
    } else if (
      Array.isArray(raw) &&
      raw.every((item) => typeof item === 'string')
    ) {
      requests = raw;
    } else if (raw && typeof raw === 'object' && 'import' in raw) {
      const imp = (raw as { import?: string | string[] }).import;
      if (typeof imp === 'string') {
        requests = [imp];
      } else if (
        Array.isArray(imp) &&
        imp.every((item) => typeof item === 'string')
      ) {
        requests = imp;
      }
    }
    if (requests.length === 0) {
      throw new Error(
        `[${PLUGIN_NAME}] Expose ${JSON.stringify(key)} must have a string or string[] import.`,
      );
    }
    entries.push({ exposeKey: key, requests });
  }
  return entries;
}

function extractForbiddenPackages(
  shared: moduleFederationPlugin.ModuleFederationPluginOptions['shared'],
): Set<string> {
  const result = new Set<string>(ALWAYS_FORBIDDEN_DATA_PACKAGES);
  if (!shared) return result;
  const addName = (raw: string) => {
    const clean = raw.trim().replace(/\/+$/, '');
    if (clean) result.add(clean);
  };
  if (Array.isArray(shared)) {
    for (const item of shared) {
      if (typeof item === 'string') {
        addName(item);
      } else if (item && typeof item === 'object') {
        for (const key of Object.keys(item)) addName(key);
      }
    }
  } else if (typeof shared === 'object') {
    for (const key of Object.keys(shared)) addName(key);
  }
  return result;
}

function matchForbiddenPackage(
  mod: Module & { resource?: string; rawRequest?: string },
  forbiddenPackages: Set<string>,
): string | undefined {
  const rawReq = typeof mod.rawRequest === 'string' ? mod.rawRequest : '';
  if (rawReq) {
    for (const pkg of forbiddenPackages) {
      if (rawReq === pkg || rawReq.startsWith(`${pkg}/`)) {
        return pkg;
      }
    }
  }
  const resource =
    typeof mod.resource === 'string'
      ? mod.resource.split('?')[0].replace(/\\/g, '/')
      : '';
  if (resource) {
    for (const pkg of forbiddenPackages) {
      if (
        resource.includes(`/node_modules/${pkg}/`) ||
        resource.endsWith(`/node_modules/${pkg}`)
      ) {
        return pkg;
      }
    }
  }
  return undefined;
}

function formatModuleLabel(
  mod: Module & { resource?: string; rawRequest?: string },
  context: string,
): string {
  if (typeof mod.resource === 'string' && mod.resource) {
    const clean = mod.resource.split('?')[0];
    let realCtx = context;
    let realClean = clean;
    try {
      realCtx = fs.realpathSync(context);
    } catch {
      // ignore
    }
    try {
      realClean = fs.realpathSync(clean);
    } catch {
      // ignore
    }
    const rel = path.relative(realCtx, realClean).replace(/\\/g, '/');
    return rel.startsWith('..') ? realClean : rel;
  }
  if (typeof mod.rawRequest === 'string' && mod.rawRequest) {
    return mod.rawRequest;
  }
  return mod.identifier?.() || '<unknown module>';
}

function isAsyncConnection(connection: any, originMod: Module): boolean {
  const dep = connection?.dependency;
  if (!dep) return false;
  const depType = typeof dep.type === 'string' ? dep.type : '';
  if (
    depType.includes('import()') ||
    depType.includes('dynamic') ||
    depType.includes('require.ensure') ||
    depType.includes('container exposed')
  ) {
    return true;
  }
  if (Array.isArray((originMod as any).blocks)) {
    for (const block of (originMod as any).blocks) {
      if (
        Array.isArray(block?.dependencies) &&
        block.dependencies.includes(dep)
      ) {
        return true;
      }
    }
  }
  return false;
}

function validateDataExposeSyncClosure(options: {
  compilation: Compilation;
  context: string;
  exposeKey: string;
  rootModule: Module;
  forbiddenPackages: Set<string>;
  WebpackErrorCtor: new (msg: string) => Error;
}): void {
  const {
    compilation,
    context,
    exposeKey,
    rootModule,
    forbiddenPackages,
    WebpackErrorCtor,
  } = options;
  const moduleGraph = compilation.moduleGraph;
  if (
    !moduleGraph ||
    typeof moduleGraph.getOutgoingConnections !== 'function'
  ) {
    return;
  }

  const visited = new Set<Module>([rootModule]);
  const parentMap = new Map<Module, Module | null>([[rootModule, null]]);
  const queue: Module[] = [rootModule];

  const reconstructChain = (target: Module): string[] => {
    const chain: string[] = [];
    let cursor: Module | null | undefined = target;
    let guard = 0;
    while (cursor && guard < 32) {
      chain.unshift(formatModuleLabel(cursor as any, context));
      cursor = parentMap.get(cursor);
      guard++;
    }
    return chain;
  };

  while (queue.length > 0) {
    const current = queue.shift()!;
    const anyMod = current as Module & {
      type?: string;
      resource?: string;
      rawRequest?: string;
    };

    let reason: string | undefined;
    if (
      anyMod.type === 'consume-shared-module' ||
      anyMod.identifier?.().includes('consume shared module')
    ) {
      reason = `ConsumeSharedModule (${anyMod.identifier?.() || 'shared'})`;
    } else if (
      anyMod.type?.startsWith('css') ||
      (typeof anyMod.resource === 'string' &&
        FORBIDDEN_STYLE_RE.test(anyMod.resource))
    ) {
      reason = `CSS/style asset (${formatModuleLabel(anyMod, context)})`;
    } else {
      const forbiddenPkg = matchForbiddenPackage(anyMod, forbiddenPackages);
      if (forbiddenPkg) {
        reason = `forbidden shared/framework dependency "${forbiddenPkg}"`;
      }
    }

    if (reason) {
      const chain = reconstructChain(current);
      const err = new WebpackErrorCtor(
        `[Module Federation ExposeEager] Forbidden dependency (${reason}) detected in eager data expose "${exposeKey}":\n` +
          `  ${chain.join(' -> ')}\n` +
          `Eager data loader files (*.data.ts / *.data.client.ts) must be pure, framework-free modules without shared dependencies (e.g., react, UI libraries) or CSS so they can run before container shareScope initialization.`,
      );
      compilation.errors.push(err as any);
      continue;
    }

    const outgoing = moduleGraph.getOutgoingConnections(current);
    if (!outgoing) continue;
    for (const connection of outgoing) {
      const target = connection?.module;
      if (!target || visited.has(target)) continue;
      if (isAsyncConnection(connection, current)) continue;
      visited.add(target);
      parentMap.set(target, current);
      queue.push(target);
    }
  }
}

/**
 * Bundler-agnostic (Webpack 5 & Rspack) plugin that eagerly includes selected
 * Module Federation exposes inside the container's `remoteEntry` chunk via
 * `compilation.addInclude`.
 *
 * Eager `.data(.client)` exposes are also statically validated to ensure their
 * synchronous dependency closure contains no `ConsumeSharedModule`, React/shared
 * packages, or CSS assets.
 */
export class ExposeEagerPlugin implements WebpackPluginInstance {
  readonly name = PLUGIN_NAME;
  private readonly _exposeKeys?: string[];
  private readonly _explicitOptions?: ExposeEagerPluginObjectOptions;

  constructor(
    input: string | readonly string[] | ExposeEagerPluginObjectOptions,
  ) {
    if (typeof input === 'string' || Array.isArray(input)) {
      this._exposeKeys = [...new Set(Array.isArray(input) ? input : [input])];
    } else {
      this._explicitOptions = input as ExposeEagerPluginObjectOptions;
    }
  }

  apply(compiler: Compiler): void {
    if (compiler.name?.startsWith('MFEarlyRuntime')) {
      return;
    }

    let containerName: string;
    let entries: ExposeEagerEntry[];
    let shared: moduleFederationPlugin.ModuleFederationPluginOptions['shared'];
    const validateDataExposeClosure =
      this._explicitOptions?.validateDataExposeClosure !== false;

    if (this._explicitOptions) {
      containerName = this._explicitOptions.containerName;
      entries = this._explicitOptions.entries;
      shared = this._explicitOptions.shared;
    } else {
      if (!this._exposeKeys || this._exposeKeys.length === 0) {
        return;
      }
      const discovered = findMFPluginOptions(compiler);
      containerName = discovered.name;
      entries = resolveEntriesFromKeys(discovered.exposes, this._exposeKeys);
      shared = discovered.shared;
    }

    if (!containerName || entries.length === 0) {
      return;
    }

    const webpackLike = (compiler as any).rspack || compiler.webpack;
    const EntryPlugin = webpackLike?.EntryPlugin;
    const WebpackErrorCtor = webpackLike?.WebpackError || Error;
    if (!EntryPlugin) {
      throw new Error(
        `[${PLUGIN_NAME}] EntryPlugin is not available on compiler.`,
      );
    }

    const factoryEntryName = `${FACTORY_ENTRY_PREFIX}${containerName}`;

    // Register EntryDependency factory even for remote-only builds that have no app entry.
    // The temporary empty entry is deleted inside finishMake before chunks are created.
    new EntryPlugin(compiler.context, EMPTY_FACTORY_ENTRY, {
      name: factoryEntryName,
    }).apply(compiler);

    const uniqueRequests = new Map<
      string,
      { exposeKey: string; request: string; isData: boolean }
    >();
    for (const entry of entries) {
      const isData = isDataExposeKey(entry.exposeKey);
      for (const req of entry.requests) {
        const existing = uniqueRequests.get(req);
        if (!existing) {
          uniqueRequests.set(req, {
            exposeKey: entry.exposeKey,
            request: req,
            isData,
          });
        } else if (isData) {
          existing.isData = true;
        }
      }
    }

    const forbiddenPackages = extractForbiddenPackages(shared);

    compiler.hooks.finishMake.tapPromise(PLUGIN_NAME, async (compilation) => {
      if (compilation.compiler !== compiler) {
        return;
      }

      try {
        if (!compilation.entries.has(containerName)) {
          if (!this._explicitOptions) {
            throw new Error(
              `[${PLUGIN_NAME}] Cannot find container entry "${containerName}".`,
            );
          }
          return;
        }

        const depRecords = [...uniqueRequests.values()].map((item) => ({
          ...item,
          dependency: EntryPlugin.createDependency(item.request),
        }));

        await Promise.all(
          depRecords.map(
            (record) =>
              new Promise<void>((resolve, reject) => {
                compilation.addInclude(
                  compiler.context,
                  record.dependency,
                  { name: containerName },
                  (error) => (error ? reject(error) : resolve()),
                );
              }),
          ),
        );

        if (validateDataExposeClosure) {
          for (const record of depRecords) {
            if (!record.isData) continue;
            const rootModule = compilation.moduleGraph.getModule(
              record.dependency,
            );
            if (!rootModule) continue;
            validateDataExposeSyncClosure({
              compilation,
              context: compiler.context,
              exposeKey: record.exposeKey,
              rootModule,
              forbiddenPackages,
              WebpackErrorCtor,
            });
          }
        }
      } finally {
        compilation.entries.delete(factoryEntryName);
      }
    });
  }
}
