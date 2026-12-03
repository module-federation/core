import { parse } from '@babel/parser';
import type * as t from '@babel/types';
import type { Compilation, Module, Dependency } from 'webpack';
import type NormalModuleFactory from 'webpack/lib/NormalModuleFactory';
import type JavascriptParser from 'webpack/lib/javascript/JavascriptParser';
import type { Stats, moduleFederationPlugin } from '@module-federation/sdk';

type Reference = { source: string; imported: string };
type Expression = t.Node | Reference;
const bridgeFactories = new Set([
  'createBridgeComponent',
  'createModernBridgeComponent',
  'createBridgeRscServerComponent',
  'createBridgeRscClientComponent',
]);
type ModuleInfo = {
  imports: Map<string, Reference>;
  locals: Map<string, t.Node>;
  exports: Map<string, Expression>;
};

// Webpack's parser uses ESTree literals/properties, while the Rspack fallback
// uses Babel nodes. Normalize only the syntax inspected by this convention.
function unwrap(node: t.Node): t.Node {
  if ((node.type as string) === 'Literal') {
    const value = (node as unknown as { value: unknown }).value;
    if (typeof value === 'string' || typeof value === 'boolean') {
      return {
        ...node,
        type: typeof value === 'string' ? 'StringLiteral' : 'BooleanLiteral',
      } as t.Node;
    }
  }
  if ((node.type as string) === 'Property') {
    return { ...node, type: 'ObjectProperty' } as t.Node;
  }
  if (
    node.type === 'TSAsExpression' ||
    node.type === 'TSSatisfiesExpression' ||
    node.type === 'TSNonNullExpression' ||
    node.type === 'ParenthesizedExpression'
  ) {
    return unwrap(node.expression);
  }
  return node;
}

function collectModule(program: t.Program): ModuleInfo {
  const info: ModuleInfo = {
    imports: new Map(),
    locals: new Map(),
    exports: new Map(),
  };
  const collect = (node: t.Node) => {
    if (node.type !== 'VariableDeclaration') return;
    for (const item of node.declarations) {
      if (item.id.type === 'Identifier' && item.init) {
        info.locals.set(item.id.name, item.init);
      }
    }
  };
  for (const statement of program.body) {
    collect(statement);
    if (statement.type === 'ImportDeclaration') {
      if (statement.importKind === 'type') continue;
      for (const specifier of statement.specifiers) {
        const imported =
          specifier.type === 'ImportSpecifier'
            ? specifier.imported.type === 'Identifier'
              ? specifier.imported.name
              : specifier.imported.value
            : specifier.type === 'ImportNamespaceSpecifier'
              ? '*'
              : 'default';
        info.imports.set(specifier.local.name, {
          source: statement.source.value,
          imported,
        });
      }
    }
    if (statement.type === 'ExportDefaultDeclaration') {
      info.exports.set('default', statement.declaration);
    }
    if (statement.type === 'ExportNamedDeclaration') {
      if (statement.exportKind === 'type') continue;
      if (statement.declaration) {
        collect(statement.declaration);
        if (statement.declaration.type === 'VariableDeclaration') {
          for (const item of statement.declaration.declarations) {
            if (item.id.type === 'Identifier' && item.init) {
              info.exports.set(item.id.name, item.init);
            }
          }
        }
      }
      for (const specifier of statement.specifiers) {
        if (specifier.type !== 'ExportSpecifier') continue;
        const exported =
          specifier.exported.type === 'Identifier'
            ? specifier.exported.name
            : specifier.exported.value;
        const imported = specifier.local.name;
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

type ExportValue =
  | Reference
  | { bridge: true; isService?: boolean }
  | { error: string };
type ModuleExports = Record<string, ExportValue>;
type BridgeMetadata = Map<string, boolean | { isService: true } | Error>;
type BridgeBuildInfo = Module['buildInfo'] & {
  /** Serialized JSON string so Webpack's PackFileCacheStrategy can persist buildInfo. */
  federationBridgeExports?: string | ModuleExports;
};

/** Retain compact export descriptions, never the complete parser AST. */
function describeExports(program: t.Program): ModuleExports {
  const info = collectModule(program);
  const local = (
    node: t.Node,
    info: ModuleInfo,
    seen = new Set<string>(),
  ): t.Node => {
    const value = unwrap(node);
    if (value.type !== 'Identifier' || seen.has(value.name)) return value;
    const declaration = info.locals.get(value.name);
    if (!declaration) return value;
    seen.add(value.name);
    return local(declaration, info, seen);
  };
  const isFactory = (
    node: t.Node,
    info: ModuleInfo,
    seen = new Set<string>(),
  ): boolean => {
    const value = unwrap(node);
    if (value.type === 'Identifier') {
      // Frameworks may bundle their own factory implementation. Recognize the
      // public naming convention without resolving or executing that factory.
      if (bridgeFactories.has(value.name)) return true;
      const imported = info.imports.get(value.name);
      if (imported && bridgeFactories.has(imported.imported)) return true;
      if (seen.has(value.name)) return false;
      seen.add(value.name);
      const declaration = info.locals.get(value.name);
      return Boolean(declaration && isFactory(declaration, info, seen));
    }
    if (value.type === 'MemberExpression') {
      return (
        (!value.computed &&
          value.property.type === 'Identifier' &&
          bridgeFactories.has(value.property.name)) ||
        (value.computed &&
          unwrap(value.property).type === 'StringLiteral' &&
          bridgeFactories.has(
            (unwrap(value.property) as t.StringLiteral).value,
          ))
      );
    }
    return false;
  };

  const classify = (expression: Expression): ExportValue | false => {
    let value = expression;
    if ('type' in value) {
      value = local(value, info);
      if (value.type === 'Identifier')
        value = info.imports.get(value.name) || value;
    }
    if (!('type' in value)) return value;
    if (
      value.type === 'MemberExpression' &&
      value.object.type === 'Identifier'
    ) {
      const binding = info.imports.get(value.object.name);
      const property = unwrap(value.property);
      if (binding?.imported === '*') {
        if (!value.computed && property.type === 'Identifier')
          return { source: binding.source, imported: property.name };
        if (value.computed && property.type === 'StringLiteral')
          return { source: binding.source, imported: property.value };
      }
    }
    if (value.type !== 'CallExpression') return false;
    if (!isFactory(value.callee, info)) {
      if (
        value.arguments.some(
          (arg) => arg.type === 'CallExpression' && isFactory(arg.callee, info),
        )
      ) {
        throw new Error(
          'A wrapped Bridge provider cannot be statically identified. Export createBridgeComponent directly.',
        );
      }
      return false;
    }
    const options = value.arguments[0];
    const object = options && local(options, info);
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
      if (property.type !== 'ObjectProperty') continue;
      const key = unwrap(property.key);
      const name =
        key.type === 'Identifier'
          ? key.name
          : key.type === 'StringLiteral'
            ? key.value
            : undefined;
      if (name !== 'isService') continue;
      const flag = local(property.value, info);
      if (flag.type !== 'BooleanLiteral') {
        throw new Error('Bridge isService must be a statically known boolean.');
      }
      isService = flag.value;
    }
    return { bridge: true, isService };
  };
  // Use a plain object so Webpack's filesystem cache serializer (ObjectMiddleware)
  // can persist `module.buildInfo.federationBridgeExports` without rejecting null-prototype objects.
  const exports: ModuleExports = {};
  for (const [name, expression] of info.exports) {
    if (name === '__proto__') continue;
    try {
      const value = classify(expression);
      if (value) exports[name] = value;
    } catch (error) {
      exports[name] = {
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }
  return exports;
}

/** Read built modules and follow the compilation's resolved dependency graph. */
export function createBridgeMetadataReader(compilation: Compilation) {
  const descriptions = new WeakMap<Module, ModuleExports>();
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
        exports = source
          ? describeExports(
              parse(source.source().toString(), {
                sourceType: 'unambiguous',
                plugins: ['typescript', 'jsx', 'decorators-legacy'],
              }).program,
            )
          : {};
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
    const seen = visited.get(module) || new Set<string>();
    if (seen.has(exported)) return false;
    seen.add(exported);
    visited.set(module, seen);
    const moduleExports = read(module);
    const value = Object.prototype.hasOwnProperty.call(moduleExports, exported)
      ? moduleExports[exported]
      : undefined;
    if (!value) return false;
    if ('error' in value) throw new Error(value.error);
    if ('bridge' in value) return value.isService ? { isService: true } : true;
    const dependency = module.dependencies.find(
      (dep) =>
        dep.category === 'esm' &&
        (dep as Dependency & { request?: string }).request === value.source,
    );
    const target = dependency && compilation.moduleGraph.getModule(dependency);
    return target ? inspect(target, value.imported, visited) : false;
  };
  return inspect;
}

/** Collect before module concatenation, then let StatsPlugin emit the metadata. */
export function collectBridgeMetadata(
  compilation: Compilation,
  normalModuleFactory: NormalModuleFactory,
  options: moduleFederationPlugin.ModuleFederationPluginOptions,
): BridgeMetadata {
  const metadata: BridgeMetadata = new Map();
  if (
    options.manifest === false ||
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
    if (requests.length !== 1) continue;
    const names = exposedRequests.get(requests[0]) || [];
    names.push(name);
    exposedRequests.set(requests[0], names);
  }
  // Rspack parses in Rust and does not expose JavascriptParser hooks. For it,
  // the reader parses only reachable built module sources, once per compilation.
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
          const described = describeExports(program as unknown as t.Program);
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
          for (const dep of block.dependencies) {
            if (dep.type !== 'container exposed') continue;
            const names = exposedRequests.get(
              (dep as Dependency & { request: string }).request,
            );
            const target = compilation.moduleGraph.getModule(dep);
            if (!names || !target) continue;
            let result: boolean | { isService: true } | Error;
            try {
              result = await read(target);
            } catch (error) {
              result =
                error instanceof Error ? error : new Error(String(error));
            }
            for (const name of names) metadata.set(name, result);
          }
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
