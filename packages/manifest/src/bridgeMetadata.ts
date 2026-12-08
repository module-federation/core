import { createRequire } from 'node:module';
import path from 'node:path';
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

type AcornModule = {
  parse: (
    input: string,
    options: { ecmaVersion: 'latest'; sourceType: 'module' },
  ) => EstreeNode;
};

let cachedAcornModule: AcornModule | undefined;

function getAcorn(): AcornModule {
  if (cachedAcornModule) return cachedAcornModule;
  const req = createRequire(
    typeof __filename === 'string'
      ? __filename
      : path.join(process.cwd(), 'package.json'),
  );
  try {
    cachedAcornModule = req('acorn') as AcornModule;
  } catch {
    cachedAcornModule = req(
      req.resolve('acorn', { paths: [path.dirname(req.resolve('webpack'))] }),
    ) as AcornModule;
  }
  return cachedAcornModule;
}

type Reference = { source: string; imported: string };
type Expression = EstreeNode | Reference;
const bridgeFactories = new Set([
  'createBridgeComponent',
  'createModernBridgeComponent',
  'createBridgeRscServerComponent',
  'createBridgeRscClientComponent',
]);
type ModuleInfo = {
  imports: Map<string, Reference>;
  locals: Map<string, EstreeNode>;
  exports: Map<string, Expression>;
};

type SwcTransformSync = (
  source: string,
  options?: Record<string, unknown>,
) => { code: string };

let cachedFallbackSwcTransform: SwcTransformSync | null | undefined;

function resolveRspackSwcTransformSync(
  compilation?: Compilation,
): SwcTransformSync | undefined {
  const fromCompiler = (
    compilation?.compiler?.webpack as
      | {
          experiments?: {
            swc?: { transformSync?: SwcTransformSync };
          };
        }
      | undefined
  )?.experiments?.swc?.transformSync;
  if (typeof fromCompiler === 'function') {
    return fromCompiler;
  }
  if (cachedFallbackSwcTransform !== undefined) {
    return cachedFallbackSwcTransform ?? undefined;
  }
  const req = createRequire(
    typeof __filename === 'string'
      ? __filename
      : path.join(process.cwd(), 'package.json'),
  );
  try {
    const rspack = req('@rspack/core') as {
      experiments?: { swc?: { transformSync?: SwcTransformSync } };
    };
    if (typeof rspack?.experiments?.swc?.transformSync === 'function') {
      cachedFallbackSwcTransform = rspack.experiments.swc.transformSync.bind(
        rspack.experiments.swc,
      );
      return cachedFallbackSwcTransform;
    }
  } catch {
    // CommonJS VM contexts (e.g. Jest without experimental-vm-modules) cannot
    // `require()` ESM `@rspack/core`, so resolve its CJS `@rspack/binding` directly.
  }
  try {
    const rspackDir = path.dirname(req.resolve('@rspack/core/package.json'));
    const bindingMod = req(
      req.resolve('@rspack/binding', { paths: [rspackDir] }),
    ) as {
      default?: {
        transformSync?: (source: string, options: string) => { code: string };
      };
      transformSync?: (source: string, options: string) => { code: string };
    };
    const rawTransform =
      bindingMod?.transformSync ?? bindingMod?.default?.transformSync;
    cachedFallbackSwcTransform =
      typeof rawTransform === 'function'
        ? (source, options) =>
            rawTransform(source, JSON.stringify(options ?? {}))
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
  if (!code.includes('export')) {
    return undefined;
  }
  const acorn = getAcorn();
  try {
    return acorn.parse(code, {
      ecmaVersion: 'latest',
      sourceType: 'module',
    });
  } catch (syntaxError) {
    // Built modules in Rspack and Webpack are normally already transformed to JS
    // by loaders. Fall back to Rspack's built-in Rust SWC transform only when raw
    // TypeScript / JSX / decorator syntax reaches this reader directly.
    const transformSync = resolveRspackSwcTransformSync(compilation);
    if (!transformSync) {
      throw syntaxError;
    }
    const transformed = transformSync(code, {
      jsc: {
        parser: {
          syntax: 'typescript',
          tsx: true,
          decorators: true,
        },
        target: 'esnext',
      },
    });
    return acorn.parse(transformed.code, {
      ecmaVersion: 'latest',
      sourceType: 'module',
    });
  }
}

function unwrap(node: EstreeNode): EstreeNode {
  let current = node;
  while (current.type === 'ParenthesizedExpression' && current.expression) {
    current = current.expression;
  }
  return current;
}

function readIdentifierOrStringLiteral(
  node: EstreeNode | undefined,
): string | undefined {
  if (!node) return undefined;
  if (node.type === 'Identifier') return node.name;
  if (node.type === 'Literal' && typeof node.value === 'string') {
    return node.value;
  }
  return undefined;
}

function collectModule(program: EstreeNode): ModuleInfo {
  const info: ModuleInfo = {
    imports: new Map(),
    locals: new Map(),
    exports: new Map(),
  };
  const collect = (node: EstreeNode) => {
    if (node.type !== 'VariableDeclaration') return;
    for (const item of node.declarations) {
      if (item.id?.type === 'Identifier' && item.init) {
        info.locals.set(item.id.name, item.init);
      }
    }
  };
  for (const statement of program.body || []) {
    collect(statement);
    if (statement.type === 'ImportDeclaration') {
      if (statement.importKind === 'type') continue;
      for (const specifier of statement.specifiers) {
        if (specifier.importKind === 'type') continue;
        const imported =
          specifier.type === 'ImportSpecifier'
            ? readIdentifierOrStringLiteral(specifier.imported) ||
              specifier.local.name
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
            if (item.id?.type === 'Identifier' && item.init) {
              info.exports.set(item.id.name, item.init);
            }
          }
        }
      }
      for (const specifier of statement.specifiers || []) {
        if (
          specifier.type !== 'ExportSpecifier' ||
          specifier.exportKind === 'type'
        ) {
          continue;
        }
        const exported = readIdentifierOrStringLiteral(specifier.exported);
        const imported = readIdentifierOrStringLiteral(specifier.local);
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
function describeExports(program: EstreeNode): ModuleExports {
  const info = collectModule(program);
  const local = (
    node: EstreeNode,
    info: ModuleInfo,
    seen = new Set<string>(),
  ): EstreeNode => {
    const value = unwrap(node);
    if (value.type !== 'Identifier' || seen.has(value.name)) return value;
    const declaration = info.locals.get(value.name);
    if (!declaration) return value;
    seen.add(value.name);
    return local(declaration, info, seen);
  };
  const isFactory = (
    node: EstreeNode,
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
      const prop = unwrap(value.property);
      return (
        (!value.computed &&
          prop.type === 'Identifier' &&
          bridgeFactories.has(prop.name)) ||
        (value.computed &&
          prop.type === 'Literal' &&
          typeof prop.value === 'string' &&
          bridgeFactories.has(prop.value))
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
        if (
          value.computed &&
          property.type === 'Literal' &&
          typeof property.value === 'string'
        )
          return { source: binding.source, imported: property.value };
      }
    }
    if (value.type !== 'CallExpression') return false;
    if (!isFactory(value.callee, info)) {
      if (
        value.arguments.some(
          (arg: EstreeNode) =>
            arg.type === 'CallExpression' && isFactory(arg.callee, info),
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
      if (property.type !== 'Property') continue;
      const key = unwrap(property.key);
      const name = readIdentifierOrStringLiteral(key);
      if (name !== 'isService') continue;
      const flag = local(property.value, info);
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
        if (source) {
          const program = parseEstreeProgram(
            source.source().toString(),
            compilation,
          );
          exports = program ? describeExports(program) : {};
        } else {
          exports = {};
        }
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
    if (requests.length !== 1) continue;
    const names = exposedRequests.get(requests[0]) || [];
    names.push(name);
    exposedRequests.set(requests[0], names);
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
