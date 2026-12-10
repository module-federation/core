import { createRequire } from 'node:module';
import path from 'node:path';
import * as acorn from 'acorn';
import type { Compilation, Module, Dependency } from 'webpack';
import type NormalModuleFactory from 'webpack/lib/NormalModuleFactory';
import type JavascriptParser from 'webpack/lib/javascript/JavascriptParser';
import type { Stats, moduleFederationPlugin } from '@module-federation/sdk';

type EstreeNode = {
  type: string;
  start?: number;
  end?: number;
  [key: string]: any;
};
type Reference = { source: string; imported: string };
type Expression = EstreeNode | Reference;
type ModuleInfo = {
  imports: Map<string, Reference>;
  locals: Map<string, EstreeNode>;
  exports: Map<string, Expression>;
  exportAll: string[];
};
type ExportValue =
  | Reference
  | { bridge: true; isService?: boolean }
  | { error: string };
type ModuleExports = Record<string, ExportValue | string[] | false>;
type BridgeMetadata = Map<string, boolean | { isService: true } | Error>;
type BridgeBuildInfo = Module['buildInfo'] & {
  /** Serialized JSON string so Webpack's PackFileCacheStrategy can persist buildInfo. */
  federationBridgeExports?: string | ModuleExports;
};
type SwcTransformSync = (
  source: string,
  options?: Record<string, unknown>,
) => { code: string };

const EXPORT_ALL_KEY = '\0*';
const PARSE_OPTIONS = {
  ecmaVersion: 'latest',
  sourceType: 'module',
} as const;
const bridgeFactories = new Set([
  'createBridgeComponent',
  'createModernBridgeComponent',
  'createBridgeRscServerComponent',
  'createBridgeRscClientComponent',
]);

let cachedFallbackSwcTransform: SwcTransformSync | null | undefined;

function resolveRspackSwcTransformSync(
  compilation?: Compilation,
): SwcTransformSync | undefined {
  const fromCompiler = (
    compilation?.compiler?.webpack as
      | { experiments?: { swc?: { transformSync?: SwcTransformSync } } }
      | undefined
  )?.experiments?.swc?.transformSync;
  if (typeof fromCompiler === 'function') return fromCompiler;
  if (cachedFallbackSwcTransform !== undefined)
    return cachedFallbackSwcTransform ?? undefined;
  const req = createRequire(
    typeof __filename === 'string'
      ? __filename
      : path.join(process.cwd(), 'package.json'),
  );
  try {
    const rspack = req('@rspack/core') as {
      experiments?: { swc?: { transformSync?: SwcTransformSync } };
    };
    cachedFallbackSwcTransform =
      typeof rspack?.experiments?.swc?.transformSync === 'function'
        ? rspack.experiments.swc.transformSync.bind(rspack.experiments.swc)
        : null;
  } catch {
    cachedFallbackSwcTransform = null;
  }
  return cachedFallbackSwcTransform ?? undefined;
}

function parseEstreeProgram(
  code: string,
  compilation?: Compilation,
): EstreeNode | undefined {
  if (!code.includes('export')) return undefined;
  try {
    return acorn.parse(code, PARSE_OPTIONS) as unknown as EstreeNode;
  } catch (syntaxError) {
    // Built modules in Rspack and Webpack are normally already transformed to JS
    // by loaders. Fall back to Rspack's built-in Rust SWC transform only when raw
    // TypeScript / JSX / decorator syntax reaches this reader directly.
    const transformSync = resolveRspackSwcTransformSync(compilation);
    if (!transformSync) throw syntaxError;
    const { code: transformed } = transformSync(code, {
      jsc: {
        parser: { syntax: 'typescript', tsx: true, decorators: true },
        target: 'esnext',
      },
    });
    return acorn.parse(transformed, PARSE_OPTIONS) as unknown as EstreeNode;
  }
}

const unwrap = (node: EstreeNode): EstreeNode => {
  let current = node;
  while (current.type === 'ParenthesizedExpression' && current.expression)
    current = current.expression;
  return current;
};

const readName = (node: EstreeNode | undefined): string | undefined =>
  node?.type === 'Identifier'
    ? node.name
    : node?.type === 'Literal' && typeof node.value === 'string'
      ? node.value
      : undefined;

const readMemberKey = (node: EstreeNode): string | undefined => {
  const prop = unwrap(node.property);
  if (!node.computed && prop.type === 'Identifier') return prop.name;
  if (
    node.computed &&
    prop.type === 'Literal' &&
    typeof prop.value === 'string'
  )
    return prop.value;
  return undefined;
};

function collectModule(program: EstreeNode): ModuleInfo {
  const info: ModuleInfo = {
    imports: new Map(),
    locals: new Map(),
    exports: new Map(),
    exportAll: [],
  };
  const collectVars = (node: EstreeNode, recordExports = false) => {
    if (node.type !== 'VariableDeclaration') return;
    for (const item of node.declarations) {
      if (item.id?.type === 'Identifier' && item.init) {
        info.locals.set(item.id.name, item.init);
        if (recordExports) info.exports.set(item.id.name, item.init);
      }
    }
  };
  for (const statement of program.body || []) {
    collectVars(statement);
    if (
      statement.type === 'ImportDeclaration' &&
      statement.importKind !== 'type'
    ) {
      for (const specifier of statement.specifiers) {
        if (specifier.importKind === 'type') continue;
        const imported =
          specifier.type === 'ImportSpecifier'
            ? readName(specifier.imported) || specifier.local.name
            : specifier.type === 'ImportNamespaceSpecifier'
              ? '*'
              : 'default';
        info.imports.set(specifier.local.name, {
          source: statement.source.value,
          imported,
        });
      }
    } else if (statement.type === 'ExportDefaultDeclaration') {
      info.exports.set('default', statement.declaration);
    } else if (
      statement.type === 'ExportAllDeclaration' &&
      statement.exportKind !== 'type' &&
      typeof statement.source?.value === 'string'
    ) {
      const exported = readName(statement.exported);
      if (exported) {
        info.exports.set(exported, {
          source: statement.source.value,
          imported: '*',
        });
      } else {
        info.exportAll.push(statement.source.value);
      }
    } else if (
      statement.type === 'ExportNamedDeclaration' &&
      statement.exportKind !== 'type'
    ) {
      if (statement.declaration) {
        collectVars(statement.declaration, true);
        if (
          statement.declaration.type !== 'VariableDeclaration' &&
          statement.declaration.id?.type === 'Identifier'
        ) {
          info.exports.set(
            statement.declaration.id.name,
            statement.declaration,
          );
        }
      }
      for (const specifier of statement.specifiers || []) {
        if (
          specifier.type !== 'ExportSpecifier' ||
          specifier.exportKind === 'type'
        )
          continue;
        const exported = readName(specifier.exported);
        const imported = readName(specifier.local);
        if (!exported || !imported) continue;
        info.exports.set(
          exported,
          statement.source
            ? { source: statement.source.value, imported }
            : specifier.local,
        );
      }
    }
  }
  return info;
}

/** Retain compact export descriptions, never the complete parser AST. */
function describeExports(program: EstreeNode): ModuleExports {
  const info = collectModule(program);
  const local = (node: EstreeNode, seen = new Set<string>()): EstreeNode => {
    const value = unwrap(node);
    if (value.type !== 'Identifier' || seen.has(value.name)) return value;
    const declaration = info.locals.get(value.name);
    if (!declaration) return value;
    seen.add(value.name);
    return local(declaration, seen);
  };
  const isFactory = (node: EstreeNode, seen = new Set<string>()): boolean => {
    const value = unwrap(node);
    if (value.type === 'Identifier') {
      if (bridgeFactories.has(value.name)) return true;
      const imported = info.imports.get(value.name);
      if (imported && bridgeFactories.has(imported.imported)) return true;
      if (seen.has(value.name)) return false;
      seen.add(value.name);
      const declaration = info.locals.get(value.name);
      return Boolean(declaration && isFactory(declaration, seen));
    }
    if (value.type === 'MemberExpression') {
      const key = readMemberKey(value);
      return Boolean(key && bridgeFactories.has(key));
    }
    return false;
  };
  const classify = (expression: Expression): ExportValue | false => {
    let value = expression;
    if ('type' in value) {
      value = local(value);
      if (value.type === 'Identifier')
        value = info.imports.get(value.name) || value;
    }
    if (!('type' in value)) return value;
    if (
      value.type === 'MemberExpression' &&
      value.object.type === 'Identifier'
    ) {
      const binding = info.imports.get(value.object.name);
      const member =
        binding?.imported === '*' ? readMemberKey(value) : undefined;
      if (binding && member)
        return { source: binding.source, imported: member };
    }
    if (value.type !== 'CallExpression') return false;
    if (!isFactory(value.callee)) {
      if (
        value.arguments.some(
          (arg: EstreeNode) =>
            arg.type === 'CallExpression' && isFactory(arg.callee),
        )
      ) {
        throw new Error(
          'A wrapped Bridge provider cannot be statically identified. Export createBridgeComponent directly.',
        );
      }
      return false;
    }
    const object = value.arguments[0] && local(value.arguments[0]);
    if (!object || object.type !== 'ObjectExpression') {
      throw new Error(
        'Bridge provider options must be a statically analyzable object.',
      );
    }
    let isService = false;
    for (const rawProperty of object.properties) {
      const property = unwrap(rawProperty);
      if (
        property.type === 'SpreadElement' ||
        ('computed' in property && property.computed)
      ) {
        throw new Error(
          'Bridge provider options cannot contain spreads or computed keys.',
        );
      }
      if (
        property.type !== 'Property' ||
        readName(unwrap(property.key)) !== 'isService'
      )
        continue;
      const flag = local(property.value);
      if (flag.type !== 'Literal' || typeof flag.value !== 'boolean') {
        throw new Error('Bridge isService must be a statically known boolean.');
      }
      isService = flag.value;
    }
    return { bridge: true, isService };
  };

  // Use a plain object so Webpack's filesystem cache serializer (ObjectMiddleware)
  // can persist `module.buildInfo.federationBridgeExports` without rejecting null-prototype objects.
  const exports: ModuleExports = {};
  const hasExportAll = info.exportAll.length > 0;
  for (const [name, expression] of info.exports) {
    if (name === '__proto__' || name === EXPORT_ALL_KEY) continue;
    try {
      const value = classify(expression);
      if (value) exports[name] = value;
      else if (hasExportAll) exports[name] = false;
    } catch (error) {
      exports[name] = {
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }
  if (hasExportAll) exports[EXPORT_ALL_KEY] = info.exportAll;
  return exports;
}

/** Read built modules and follow the compilation's resolved dependency graph. */
export function createBridgeMetadataReader(compilation: Compilation) {
  const descriptions = new WeakMap<Module, ModuleExports>();
  const resolveEsmTarget = (module: Module, request: string): Module | null => {
    const dependency = module.dependencies.find(
      (dep) =>
        dep.category === 'esm' &&
        (dep as Dependency & { request?: string }).request === request,
    );
    return (
      (dependency && compilation.moduleGraph.getModule(dependency)) || null
    );
  };
  const read = (module: Module): ModuleExports => {
    let exports = descriptions.get(module);
    if (!exports) {
      // Remote, external, ignored and non-JavaScript modules are opaque.
      const stored = (module.buildInfo as BridgeBuildInfo)
        ?.federationBridgeExports;
      if (typeof stored === 'string') {
        exports = stored ? (JSON.parse(stored) as ModuleExports) : {};
      } else if (stored && typeof stored === 'object') {
        exports = stored;
      }
      if (!exports) {
        const source =
          module.type.startsWith('javascript') && module.originalSource();
        const program = source
          ? parseEstreeProgram(source.source().toString(), compilation)
          : undefined;
        exports = program ? describeExports(program) : {};
      }
      descriptions.set(module, exports);
    }
    return exports;
  };
  const inspect = async (
    module: Module,
    exported = 'default',
    visited = new Map<Module, Set<string>>(),
  ): Promise<boolean | { isService: true }> => {
    if (exported === '*') return false;
    const seen = visited.get(module) || new Set<string>();
    if (seen.has(exported)) return false;
    seen.add(exported);
    visited.set(module, seen);
    const moduleExports = read(module);
    if (Object.prototype.hasOwnProperty.call(moduleExports, exported)) {
      const value = moduleExports[exported];
      if (!value || Array.isArray(value)) return false;
      if ('error' in value) throw new Error(value.error);
      if ('bridge' in value)
        return value.isService ? { isService: true } : true;
      const target = resolveEsmTarget(module, value.source);
      return target ? inspect(target, value.imported, visited) : false;
    }
    const exportAll = moduleExports[EXPORT_ALL_KEY];
    if (exported !== 'default' && Array.isArray(exportAll)) {
      for (const request of exportAll) {
        const target = resolveEsmTarget(module, request);
        if (!target) continue;
        const resolved = await inspect(target, exported, visited);
        if (resolved) return resolved;
      }
    }
    return false;
  };
  return inspect;
}

export function isBridgeMetadataEnabled(
  options: moduleFederationPlugin.ModuleFederationPluginOptions,
): boolean {
  return (
    typeof options.manifest === 'object' &&
    options.manifest !== null &&
    options.manifest.collectBridgeMetadata === true
  );
}

/** Collect before module concatenation, then let StatsPlugin emit the metadata. */
export function collectBridgeMetadata(
  compilation: Compilation,
  normalModuleFactory: NormalModuleFactory,
  options: moduleFederationPlugin.ModuleFederationPluginOptions,
): BridgeMetadata {
  const metadata: BridgeMetadata = new Map();
  if (
    !isBridgeMetadataEnabled(options) ||
    !options.exposes ||
    Array.isArray(options.exposes)
  )
    return metadata;
  const exposedRequests = new Map<string, string[]>();
  for (const [name, config] of Object.entries(options.exposes)) {
    const value =
      typeof config === 'object' && !Array.isArray(config)
        ? config.import
        : config;
    const requests = Array.isArray(value) ? value : [value];
    if (!requests.length) continue;
    const request = requests[requests.length - 1];
    const names = exposedRequests.get(request) || [];
    names.push(name);
    exposedRequests.set(request, names);
  }
  // Webpack parses in JS with acorn and exposes JavascriptParser hooks (0 extra
  // parses + persistent filesystem cache). Skip node_modules to keep large builds
  // fast. Rspack parses in Rust and analyzes only reachable built expose modules.
  for (const type of [
    'javascript/auto',
    'javascript/esm',
    'javascript/dynamic',
  ]) {
    normalModuleFactory.hooks.parser
      ?.for(type)
      .tap('FederationBridgeMetadata', (parser) => {
        const jsParser = parser as JavascriptParser;
        jsParser.hooks.program.tap('FederationBridgeMetadata', (program) => {
          const resource = (
            jsParser.state?.module as { resource?: string } | undefined
          )?.resource;
          if (resource && /[\\/]node_modules[\\/]/.test(resource)) return;
          const described = describeExports(program as unknown as EstreeNode);
          (
            jsParser.state.module.buildInfo as BridgeBuildInfo
          ).federationBridgeExports = Object.keys(described).length
            ? JSON.stringify(described)
            : '';
        });
      });
  }
  compilation.hooks.finishModules.tapPromise(
    'FederationBridgeMetadata',
    async (modules) => {
      const read = createBridgeMetadataReader(compilation);
      for (const module of modules) {
        if (!module.identifier().startsWith('container entry')) continue;
        if (
          options.name &&
          !module
            .libIdent({ context: compilation.compiler.context })
            ?.endsWith(`webpack/container/entry/${options.name}`)
        )
          continue;
        for (const block of module.blocks) {
          const exposed = block.dependencies.filter(
            (dep) => dep.type === 'container exposed',
          );
          const dep = exposed[exposed.length - 1];
          if (!dep) continue;
          const names = exposedRequests.get(
            (dep as Dependency & { request: string }).request,
          );
          const target = compilation.moduleGraph.getModule(dep);
          if (!names || !target) continue;
          let result: boolean | { isService: true } | Error;
          try {
            result = await read(target);
          } catch (error) {
            result = error instanceof Error ? error : new Error(String(error));
          }
          for (const name of names) metadata.set(name, result);
        }
      }
    },
  );
  return metadata;
}

export function annotateBridgeExposes(
  stats: Stats,
  metadata: BridgeMetadata,
): Stats {
  for (const expose of stats.exposes) {
    const name = expose.path || `./${expose.name}`;
    try {
      const bridge = metadata.get(name);
      if (bridge instanceof Error) throw bridge;
      if (!bridge) continue;
      const isService = typeof bridge === 'object' && bridge.isService === true;
      if (
        (expose.render && expose.render !== 'bridge') ||
        (expose.isService !== undefined && expose.isService !== isService)
      ) {
        throw new Error(
          'Bridge export conflicts with manifest rendering metadata.',
        );
      }
      expose.render = 'bridge';
      expose.isService = isService;
    } catch (error) {
      throw new Error(
        `[ Module Federation ] ${name}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  return stats;
}
