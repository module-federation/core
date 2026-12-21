import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { moduleFederationPlugin } from '@module-federation/sdk';
import { TEMP_DIR } from '@module-federation/sdk';
import type { Compilation, Compiler, WebpackPluginInstance } from 'webpack';

const PLUGIN_NAME = 'MFEarlyRuntimePlugin';
const CHILD_COMPILER_PREFIX = 'MFEarlyRuntime:';
const ENTRY_NAME = 'mf-early-runtime';
const DEFAULT_FILENAME = 'static/js/mf-early-runtime.[contenthash:8].js';

const DEFAULT_RUNTIME_REQUESTS = [
  '@module-federation/runtime',
  '@module-federation/runtime/bundler',
  '@module-federation/runtime/bundler-browser',
] as const;

type RuntimePluginEntry = string | [string, Record<string, unknown>];

export interface EarlyRuntimePluginOptions {
  /** Federation consumer name used to create the early runtime instance. */
  name?: string;
  /**
   * Output filename for the early runtime asset. Supports Webpack/Rspack filename
   * placeholders such as `[contenthash:8]`.
   * @default "static/js/mf-early-runtime.[contenthash:8].js"
   */
  filename?: string;
  /**
   * Browser module path whose default export is an `AfterInit` function receiving
   * `{ name, instance, runtime }`.
   */
  afterInit?: string;
  /**
   * Replaces `<template id="..."></template>` in emitted HTML with the early runtime
   * script tag. When omitted, inserts the script before the first entry script.
   */
  htmlInjectId?: string;
  /**
   * Additional runtime package specifiers externalized from the main compilation
   * onto the early runtime global (e.g. `['@vmok/runtime', '@vmok/kit/runtime']`).
   */
  runtimePackages?: string[];
  /** Optional remotes forwarded to `federationRuntime.init({ name, remotes, plugins })`. */
  remotes?: moduleFederationPlugin.ModuleFederationPluginOptions['remotes'];
  /** Optional runtime plugins forwarded to `federationRuntime.init(...)`. */
  runtimePlugins?: moduleFederationPlugin.ModuleFederationPluginOptions['runtimePlugins'];
  /** Optional runtime implementation resolution path. */
  implementation?: string;
}

interface MFPluginLike {
  name?: string;
  _options?: moduleFederationPlugin.ModuleFederationPluginOptions;
  _mfPlugin?: {
    _options?: moduleFederationPlugin.ModuleFederationPluginOptions;
  } | null;
  runtimePlugins?: unknown;
}

const KNOWN_MF_PLUGIN_NAMES = new Set([
  'ModuleFederationPlugin',
  'RspackModuleFederationPlugin',
  'EnhancedModuleFederationPlugin',
  'VmokPlugin',
]);

function isNonBrowserTarget(target: Compiler['options']['target']): boolean {
  if (!target) return false;
  const targets = Array.isArray(target) ? target : [target];
  return targets.some(
    (t) =>
      typeof t === 'string' &&
      (t === 'node' ||
        t === 'async-node' ||
        t.startsWith('node') ||
        t === 'webworker' ||
        t === 'electron-main'),
  );
}

function createShortHash(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex').slice(0, 10);
}

function sanitizeFilenamePart(value: string): string {
  return value.replace(/[^a-zA-Z0-9_.-]/g, '_');
}

function toPosixPath(request: string): string {
  return request.replace(/\\/g, '/');
}

function validateHtmlInjectId(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  if (!value || /[\s"'<>/=]/.test(value)) {
    throw new Error(
      `[${PLUGIN_NAME}] htmlInjectId must be a non-empty HTML id without whitespace or quotes.`,
    );
  }
  return value;
}

function resolveAfterInit(
  context: string,
  request: string | undefined,
): string | undefined {
  if (!request) return undefined;
  const resolved = path.isAbsolute(request)
    ? request
    : path.resolve(context, request);
  if (!fs.existsSync(resolved)) {
    throw new Error(
      `[${PLUGIN_NAME}] afterInit module does not exist: ${resolved}`,
    );
  }
  return resolved;
}

function resolveRuntimeEntry(context: string, implementation?: string): string {
  const req = createRequire(
    typeof __filename === 'string'
      ? __filename
      : path.join(context, 'package.json'),
  );
  const candidateDirs: Array<string[] | undefined> = [];
  if (implementation) {
    candidateDirs.push([implementation, path.dirname(implementation)]);
  }
  candidateDirs.push([context], [process.cwd()], undefined);

  const specifiers = [
    '@module-federation/runtime/bundler-browser',
    '@module-federation/runtime/bundler',
    '@module-federation/runtime',
  ];
  for (const spec of specifiers) {
    for (const paths of candidateDirs) {
      try {
        return paths ? req.resolve(spec, { paths }) : req.resolve(spec);
      } catch {
        // try next candidate
      }
    }
  }
  return '@module-federation/runtime';
}

function discoverMFPluginOptions(
  compiler: Compiler,
): moduleFederationPlugin.ModuleFederationPluginOptions | undefined {
  for (const plugin of compiler.options.plugins || []) {
    if (!plugin || typeof plugin !== 'object') continue;
    const candidate = plugin as MFPluginLike;
    if (candidate.name && KNOWN_MF_PLUGIN_NAMES.has(candidate.name)) {
      return candidate._options || candidate._mfPlugin?._options;
    }
  }
  return undefined;
}

function collectDeclaredPackageFiles(value: unknown, out: Set<string>): void {
  if (typeof value === 'string') {
    out.add(value.replace(/^\.\//, ''));
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item) => collectDeclaredPackageFiles(item, out));
    return;
  }
  if (value && typeof value === 'object') {
    Object.values(value).forEach((item) =>
      collectDeclaredPackageFiles(item, out),
    );
  }
}

export function preferPackageEsmRuntimePluginPath(
  resolvedPath: string,
): string {
  const isCjsExt = resolvedPath.endsWith('.cjs');
  const hasCjsDir = /[\\/]dist[\\/]cjs[\\/]/.test(resolvedPath);
  if (!isCjsExt && !hasCjsDir) {
    return resolvedPath;
  }

  const candidates: string[] = [];
  if (hasCjsDir) {
    const esmDirBase = resolvedPath.replace(
      /([\\/])dist\1cjs\1/,
      '$1dist$1esm$1',
    );
    if (esmDirBase.endsWith('.cjs')) {
      candidates.push(
        `${esmDirBase.slice(0, -4)}.mjs`,
        `${esmDirBase.slice(0, -4)}.js`,
      );
    } else {
      candidates.push(esmDirBase);
    }
  }
  if (isCjsExt) {
    candidates.push(
      `${resolvedPath.slice(0, -4)}.mjs`,
      `${resolvedPath.slice(0, -4)}.js`,
    );
  }

  const existingCandidates = candidates.filter((c) => fs.existsSync(c));
  if (existingCandidates.length === 0) {
    return resolvedPath;
  }

  let dir = path.dirname(resolvedPath);
  for (let depth = 0; depth < 5; depth++) {
    const pkgJsonPath = path.join(dir, 'package.json');
    if (fs.existsSync(pkgJsonPath)) {
      try {
        const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8')) as {
          module?: string;
          exports?: unknown;
        };
        const declared = new Set<string>();
        collectDeclaredPackageFiles(pkg.module, declared);
        collectDeclaredPackageFiles(pkg.exports, declared);
        for (const candidate of existingCandidates) {
          const rel = path.relative(dir, candidate).replace(/\\/g, '/');
          if (declared.has(rel)) {
            return candidate;
          }
        }
      } catch {
        // Ignore malformed package.json
      }
      break;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }

  return resolvedPath;
}

function normalizeRuntimePluginEntry(
  entry: unknown,
  context: string,
): RuntimePluginEntry | undefined {
  const normalizeReq = (req: string) => {
    const resolved =
      path.isAbsolute(req) || !req.startsWith('.')
        ? req
        : path.resolve(context, req);
    return path.isAbsolute(resolved)
      ? preferPackageEsmRuntimePluginPath(resolved)
      : resolved;
  };
  if (typeof entry === 'string' && entry) {
    return normalizeReq(entry);
  }
  if (
    Array.isArray(entry) &&
    typeof entry[0] === 'string' &&
    entry[0] &&
    (entry[1] === undefined ||
      (typeof entry[1] === 'object' && entry[1] !== null))
  ) {
    return [normalizeReq(entry[0]), entry[1] as Record<string, unknown>];
  }
  return undefined;
}

interface FormattedEarlyRemote {
  name: string;
  alias: string;
  entry: string;
  type?: string;
}

function formatStaticRemotes(
  remotes: moduleFederationPlugin.ModuleFederationPluginOptions['remotes'],
): FormattedEarlyRemote[] {
  if (!remotes) return [];
  const result: FormattedEarlyRemote[] = [];
  const parseEntryString = (alias: string, raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    const atIdx = trimmed.indexOf('@');
    if (atIdx > 0) {
      const prefix = trimmed.slice(0, atIdx).trim();
      const entry = trimmed.slice(atIdx + 1).trim();
      if (!entry) return;
      // Handle optional `type name@url` syntax (e.g. `module remote@https://...`)
      const spaceIdx = prefix.indexOf(' ');
      if (spaceIdx > 0) {
        const type = prefix.slice(0, spaceIdx).trim();
        const name = prefix.slice(spaceIdx + 1).trim();
        result.push({ name: name || alias, alias, entry, type });
      } else {
        result.push({ name: prefix, alias, entry });
      }
      return;
    }
    if (/^https?:\/\/|^\/\/|^\//.test(trimmed)) {
      result.push({ name: alias, alias, entry: trimmed });
    }
  };

  const processRecord = (record: Record<string, unknown>) => {
    for (const [alias, value] of Object.entries(record)) {
      if (typeof value === 'string') {
        parseEntryString(alias, value);
      } else if (Array.isArray(value) && typeof value[0] === 'string') {
        parseEntryString(alias, value[0]);
      } else if (value && typeof value === 'object' && 'external' in value) {
        const ext = (value as { external?: string | string[] }).external;
        const first = Array.isArray(ext) ? ext[0] : ext;
        if (typeof first === 'string') {
          parseEntryString(alias, first);
        }
      }
    }
  };

  if (Array.isArray(remotes)) {
    for (const item of remotes) {
      if (item && typeof item === 'object') {
        processRecord(item as Record<string, unknown>);
      }
    }
  } else if (typeof remotes === 'object') {
    processRecord(remotes as Record<string, unknown>);
  }

  return result;
}

function containsReactRefreshLoader(value: unknown): boolean {
  if (typeof value === 'string') {
    return value.includes('react-refresh-loader');
  }
  if (Array.isArray(value)) {
    return value.some(containsReactRefreshLoader);
  }
  if (!value || typeof value !== 'object') {
    return false;
  }
  const item = value as Record<string, unknown>;
  return (
    containsReactRefreshLoader(item.loader) ||
    containsReactRefreshLoader(item.use)
  );
}

function disableReactRefreshTransform(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return value;
  }
  const item = value as Record<string, unknown>;
  const next = { ...item };
  const jsc = item.jsc as Record<string, unknown> | undefined;
  const transform = jsc?.transform as Record<string, unknown> | undefined;
  const react = transform?.react as Record<string, unknown> | undefined;
  if (react?.refresh) {
    next.jsc = {
      ...jsc,
      transform: { ...transform, react: { ...react, refresh: false } },
    };
  }
  return next;
}

function disableReactRefreshInUse(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(disableReactRefreshInUse);
  }
  if (!value || typeof value !== 'object') {
    return value;
  }
  const item = value as Record<string, unknown>;
  return {
    ...item,
    options: disableReactRefreshTransform(item.options),
  };
}

function removeReactRefreshRules<T>(rules: T[] | undefined): T[] {
  if (!Array.isArray(rules)) return [];
  return rules.flatMap((rule) => {
    if (!rule || typeof rule !== 'object') {
      return [rule];
    }
    const item = rule as Record<string, unknown>;
    if (
      containsReactRefreshLoader(item.loader) ||
      containsReactRefreshLoader(item.use)
    ) {
      return [];
    }
    const next: Record<string, unknown> = {
      ...item,
      options: disableReactRefreshTransform(item.options),
      use: disableReactRefreshInUse(item.use),
    };
    if (Array.isArray(item.oneOf)) {
      next.oneOf = removeReactRefreshRules(item.oneOf);
    }
    if (Array.isArray(item.rules)) {
      next.rules = removeReactRefreshRules(item.rules);
    }
    return [next as T];
  });
}

function createEarlyRuntimeEntrySource(options: {
  runtimePath: string;
  globalName: string;
  name: string;
  remotes: FormattedEarlyRemote[];
  runtimePlugins: RuntimePluginEntry[];
  afterInitRequest?: string;
}): string {
  const {
    runtimePath,
    globalName,
    name,
    remotes,
    runtimePlugins,
    afterInitRequest,
  } = options;

  const pluginImports: string[] = [];
  const pluginCalls: string[] = [];
  runtimePlugins.forEach((entry, index) => {
    const pluginRequest = Array.isArray(entry) ? entry[0] : entry;
    if (!pluginRequest) return;
    const pluginOptions = Array.isArray(entry) ? entry[1] : undefined;
    const varName = `runtimePlugin_${index}`;
    pluginImports.push(
      `import ${varName} from ${JSON.stringify(toPosixPath(pluginRequest))};`,
    );
    pluginCalls.push(
      `${varName} ? (${varName}.default || ${varName})(${
        pluginOptions === undefined
          ? 'undefined'
          : JSON.stringify(pluginOptions)
      }) : false`,
    );
  });

  const afterInitImport = afterInitRequest
    ? `import afterInit from ${JSON.stringify(toPosixPath(afterInitRequest))};`
    : '';

  const afterInitCall = afterInitRequest
    ? `
const afterInitFn = typeof afterInit === 'function' ? afterInit : afterInit && typeof afterInit.default === 'function' ? afterInit.default : undefined;
if (afterInitFn) {
  const afterInitResult = afterInitFn({
    name: ${JSON.stringify(name)},
    instance,
    runtime: federationRuntime,
  });
  if (afterInitResult && typeof afterInitResult.then === 'function') {
    afterInitResult.catch((error) => {
      console.error("[MF Early Runtime] afterInit rejected. Its Promise is not awaited before the application entry.", error);
    });
  }
}`
    : '';

  const initLines: string[] = [`  name: ${JSON.stringify(name)}`];
  if (remotes.length > 0) {
    initLines.push(`  remotes: ${JSON.stringify(remotes)}`);
  }
  if (pluginCalls.length > 0) {
    initLines.push(
      `  plugins: [\n    ${pluginCalls.join(',\n    ')}\n  ].filter(Boolean)`,
    );
  }

  return `import * as federationRuntime from ${JSON.stringify(toPosixPath(runtimePath))};
${pluginImports.join('\n')}
${afterInitImport}

const earlyGlobal = globalThis[${JSON.stringify(globalName)}] ||
  (globalThis[${JSON.stringify(globalName)}] = {});

earlyGlobal.runtime = federationRuntime;

const instance = federationRuntime.init({
${initLines.join(',\n')}
});

earlyGlobal.instance = instance;
${afterInitCall}
`;
}

function writeEarlyRuntimeEntryFile(options: {
  context: string;
  safeId: string;
  source: string;
}): string {
  const dir = path.resolve(
    options.context,
    `node_modules/${TEMP_DIR}/mf-early-runtime`,
  );
  fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, `${options.safeId}.entry.js`);
  let existing: string | undefined;
  try {
    existing = fs.readFileSync(filePath, 'utf8');
  } catch {
    existing = undefined;
  }
  if (existing !== options.source) {
    fs.writeFileSync(filePath, options.source, 'utf8');
  }
  return filePath;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function cleanUrl(value: string): string {
  return value.split('#', 1)[0].split('?', 1)[0];
}

function matchesAsset(src: string, asset: string): boolean {
  const normalizedSrc = cleanUrl(src).replace(/\\/g, '/');
  const normalizedAsset = asset.replace(/\\/g, '/').replace(/^\//, '');
  return (
    normalizedSrc === normalizedAsset ||
    normalizedSrc.endsWith(`/${normalizedAsset}`)
  );
}

function parseScriptAttributes(openTag: string): Record<string, string | true> {
  const attrs: Record<string, string | true> = {};
  const attrRe =
    /\s+([a-zA-Z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  const inner = openTag.replace(/^<script\b/i, '').replace(/>$/, '');
  let m: RegExpExecArray | null;
  while ((m = attrRe.exec(inner)) !== null) {
    const key = m[1].toLowerCase();
    const val = m[2] ?? m[3] ?? m[4];
    attrs[key] = val === undefined ? true : val;
  }
  return attrs;
}

function buildInjectedScriptTag(
  src: string,
  targetOpenTag: string | undefined,
): string {
  const targetAttrs = targetOpenTag ? parseScriptAttributes(targetOpenTag) : {};
  const parts: string[] = [];

  const isAsyncOrModule =
    Boolean(targetAttrs.async) || targetAttrs.type === 'module';
  if (
    !isAsyncOrModule &&
    (targetAttrs.defer === true ||
      targetAttrs.defer === 'defer' ||
      targetAttrs.defer === '')
  ) {
    parts.push('defer');
  }

  parts.push(`src="${src.replace(/"/g, '&quot;')}"`);

  for (const attr of ['crossorigin', 'nonce', 'referrerpolicy'] as const) {
    const val = targetAttrs[attr];
    if (val === true) {
      parts.push(attr);
    } else if (typeof val === 'string') {
      parts.push(`${attr}="${val.replace(/"/g, '&quot;')}"`);
    }
  }

  return `<script ${parts.join(' ')}></script>`;
}

function inferPublicPathPrefix(
  compilation: Compilation,
  matchedSrc: string | undefined,
  matchedEntryFile: string | undefined,
): string {
  const rawPublicPath = compilation.outputOptions?.publicPath;
  if (
    typeof rawPublicPath === 'string' &&
    rawPublicPath &&
    rawPublicPath !== 'auto'
  ) {
    return rawPublicPath.endsWith('/') ? rawPublicPath : `${rawPublicPath}/`;
  }
  if (matchedSrc && matchedEntryFile) {
    const cleanSrc = cleanUrl(matchedSrc).replace(/\\/g, '/');
    const normEntry = matchedEntryFile.replace(/\\/g, '/').replace(/^\//, '');
    if (cleanSrc.endsWith(normEntry)) {
      const prefix = cleanSrc.slice(0, cleanSrc.length - normEntry.length);
      if (prefix) return prefix;
    }
  }
  if (matchedSrc) {
    if (matchedSrc.startsWith('/')) return '/';
  }
  return '/';
}

function injectEarlyRuntimeIntoHtml(options: {
  html: string;
  earlyAsset: string;
  entryFiles: string[];
  compilation: Compilation;
  htmlInjectId?: string;
}): string {
  const { html, earlyAsset, entryFiles, compilation, htmlInjectId } = options;
  const scriptTagRe =
    /<script\b[^>]*\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))[^>]*>\s*<\/script>/gi;

  const scripts: Array<{
    full: string;
    openTag: string;
    src: string;
    index: number;
  }> = [];

  let match: RegExpExecArray | null;
  while ((match = scriptTagRe.exec(html)) !== null) {
    const src = match[1] ?? match[2] ?? match[3] ?? '';
    const openEnd = match[0].indexOf('>');
    scripts.push({
      full: match[0],
      openTag: match[0].slice(0, openEnd + 1),
      src,
      index: match.index,
    });
  }

  if (scripts.some((s) => matchesAsset(s.src, earlyAsset))) {
    return html;
  }

  let matchedScript = scripts.find((s) =>
    entryFiles.some((file) => matchesAsset(s.src, file)),
  );
  let matchedEntryFile = matchedScript
    ? entryFiles.find((file) => matchesAsset(matchedScript!.src, file))
    : undefined;
  if (!matchedScript && scripts.length > 0) {
    matchedScript = scripts[0];
  }

  const prefix = inferPublicPathPrefix(
    compilation,
    matchedScript?.src,
    matchedEntryFile,
  );
  const src = /^https?:\/\/|^\/\//i.test(earlyAsset)
    ? earlyAsset
    : `${prefix}${earlyAsset.replace(/^\/+/, '')}`;

  const scriptTag = buildInjectedScriptTag(src, matchedScript?.openTag);

  if (htmlInjectId) {
    const escapedId = escapeRegExp(htmlInjectId);
    const idAttr = `(?:"${escapedId}"|'${escapedId}'|${escapedId}(?=[\\s>]))`;
    const slotRe = new RegExp(
      `<template\\b(?=[^>]*\\bid\\s*=\\s*${idAttr})[^>]*>\\s*<\\/template\\s*>`,
      'gi',
    );
    const slotMatches = html.match(slotRe);
    if (!slotMatches?.length) {
      throw new Error(
        `[${PLUGIN_NAME}] Could not find HTML injection slot "${htmlInjectId}". ` +
          `Add <template id="${htmlInjectId}"></template> to the HTML template.`,
      );
    }
    if (slotMatches.length > 1) {
      throw new Error(
        `[${PLUGIN_NAME}] HTML injection slot "${htmlInjectId}" must be unique.`,
      );
    }
    return html.replace(slotRe, scriptTag);
  }

  if (matchedScript) {
    return (
      html.slice(0, matchedScript.index) +
      scriptTag +
      html.slice(matchedScript.index)
    );
  }

  if (/<\/head>/i.test(html)) {
    return html.replace(/<\/head>/i, `${scriptTag}</head>`);
  }

  return `${scriptTag}${html}`;
}

/**
 * Bundler-agnostic (Webpack 5 & Rspack) plugin that bundles `@module-federation/runtime`
 * into an early HTML script, externalizes the runtime from the main application compilation,
 * and initializes the shared federation instance before the main app entry runs.
 */
export class EarlyRuntimePlugin implements WebpackPluginInstance {
  readonly name = PLUGIN_NAME;
  private readonly _options: EarlyRuntimePluginOptions;

  constructor(options: EarlyRuntimePluginOptions = {}) {
    this._options = options;
  }

  apply(compiler: Compiler): void {
    if (isNonBrowserTarget(compiler.options.target)) {
      return;
    }
    if (compiler.name?.startsWith(CHILD_COMPILER_PREFIX)) {
      return;
    }

    const htmlInjectId = validateHtmlInjectId(this._options.htmlInjectId);
    const filename = this._options.filename || DEFAULT_FILENAME;
    const discoveredMF = discoverMFPluginOptions(compiler);
    const name = this._options.name || discoveredMF?.name;
    if (!name) {
      throw new Error(
        `[${PLUGIN_NAME}] "name" is required (pass options.name or apply alongside ModuleFederationPlugin).`,
      );
    }

    const afterInitRequest = resolveAfterInit(
      compiler.context,
      this._options.afterInit,
    );
    const compilerId = `${compiler.name || 'web'}:${name}`;
    const safeId = sanitizeFilenamePart(compilerId);
    const globalName = `__MF_EARLY_RUNTIME_${createShortHash(compilerId)}__`;

    const webpackLike = (compiler as any).rspack || compiler.webpack;
    const ExternalsPlugin = webpackLike?.ExternalsPlugin;
    const EntryPlugin = webpackLike?.EntryPlugin;
    const DefinePlugin = webpackLike?.DefinePlugin;
    const LimitChunkCountPlugin = webpackLike?.optimize?.LimitChunkCountPlugin;
    const RawSource = webpackLike?.sources?.RawSource;

    if (!ExternalsPlugin || !EntryPlugin) {
      throw new Error(
        `[${PLUGIN_NAME}] ExternalsPlugin / EntryPlugin not available on compiler.`,
      );
    }

    const runtimeSpecifiers = [
      ...new Set([
        ...DEFAULT_RUNTIME_REQUESTS,
        ...(this._options.runtimePackages || []),
      ]),
    ];
    const runtimeExternals: Record<string, [string, string]> =
      Object.fromEntries(
        runtimeSpecifiers.map((req) => [req, [globalName, 'runtime']]),
      );

    new ExternalsPlugin('global', runtimeExternals).apply(compiler);

    const hasExplicitOptimizationTarget = Boolean(
      discoveredMF?.experiments?.optimization &&
      typeof discoveredMF.experiments.optimization === 'object' &&
      'target' in discoveredMF.experiments.optimization &&
      discoveredMF.experiments.optimization.target,
    );
    if (DefinePlugin && !hasExplicitOptimizationTarget) {
      new DefinePlugin({
        ENV_TARGET: JSON.stringify('web'),
      }).apply(compiler);
    }

    const assetStore = new WeakMap<Compilation, string>();

    compiler.hooks.make.tapAsync(PLUGIN_NAME, (compilation, done) => {
      if (compilation.compiler !== compiler) {
        done();
        return;
      }

      const mfOpts = discoverMFPluginOptions(compiler);
      const rawRuntimePlugins =
        this._options.runtimePlugins ?? mfOpts?.runtimePlugins ?? [];
      const runtimePlugins = Array.isArray(rawRuntimePlugins)
        ? rawRuntimePlugins
            .map((entry) =>
              normalizeRuntimePluginEntry(entry, compiler.context),
            )
            .filter((entry): entry is RuntimePluginEntry => entry !== undefined)
        : [];
      const remotes = formatStaticRemotes(
        this._options.remotes ?? mfOpts?.remotes,
      );
      const runtimePath = resolveRuntimeEntry(
        compiler.context,
        this._options.implementation ?? mfOpts?.implementation,
      );

      const entrySource = createEarlyRuntimeEntrySource({
        runtimePath,
        globalName,
        name,
        remotes,
        runtimePlugins,
        afterInitRequest,
      });
      const entryFilePath = writeEarlyRuntimeEntryFile({
        context: compiler.context,
        safeId,
        source: entrySource,
      });

      if (afterInitRequest) {
        compilation.fileDependencies?.add?.(afterInitRequest);
      }

      const childOutput: Record<string, unknown> = {
        ...compiler.options.output,
        chunkFormat: 'array-push',
        chunkLoading: 'jsonp',
        clean: false,
        filename,
        chunkFilename: filename,
        iife: true,
        module: false,
        uniqueName: `${compiler.options.output?.uniqueName || 'mf'}-early-${safeId}`,
      };

      const plugins: WebpackPluginInstance[] = [
        new EntryPlugin(compiler.context, entryFilePath, { name: ENTRY_NAME }),
      ];
      if (LimitChunkCountPlugin) {
        plugins.push(new LimitChunkCountPlugin({ maxChunks: 1 }));
      }

      const childCompiler = compilation.createChildCompiler(
        `${CHILD_COMPILER_PREFIX}${safeId}`,
        childOutput,
        plugins,
      );

      // Child compiler bundles the real runtime (never externalize runtime inside itself).
      childCompiler.options.externals = [];
      childCompiler.options.devtool = false;
      childCompiler.options.target = 'web';
      childCompiler.options.optimization = {
        ...(childCompiler.options.optimization || {}),
        runtimeChunk: false,
        splitChunks: false,
      };
      childCompiler.options.module = {
        ...(childCompiler.options.module || {}),
        rules: removeReactRefreshRules(childCompiler.options.module?.rules),
      };

      childCompiler.runAsChild((error, _entries, childCompilation) => {
        if (error) {
          done(
            new Error(
              `[${PLUGIN_NAME}] Child compilation failed: ${error.message}`,
            ),
          );
          return;
        }
        if (!childCompilation) {
          done(
            new Error(`[${PLUGIN_NAME}] Child compilation was not created.`),
          );
          return;
        }
        if (childCompilation.errors?.length) {
          done(
            new Error(
              `[${PLUGIN_NAME}] Child compilation failed.\n` +
                childCompilation.errors.map((e) => e.message).join('\n'),
            ),
          );
          return;
        }

        const jsAssets = childCompilation
          .getAssets()
          .map((a) => a.name)
          .filter(
            (a) =>
              /\.(?:m?js)(?:\?.*)?$/.test(a) &&
              !a.includes('.hot-update.') &&
              !a.endsWith('.map'),
          );

        if (jsAssets.length !== 1) {
          done(
            new Error(
              `[${PLUGIN_NAME}] Expected 1 JavaScript asset, received ${jsAssets.length}. ` +
                'afterInit must not create asynchronous chunks.',
            ),
          );
          return;
        }

        const earlyAsset = jsAssets[0];
        const childAsset = childCompilation.getAsset(earlyAsset);
        if (childAsset && !compilation.getAsset(earlyAsset)) {
          compilation.emitAsset(earlyAsset, childAsset.source);
        }

        assetStore.set(compilation, earlyAsset);
        done();
      });
    });

    compiler.hooks.thisCompilation.tap(PLUGIN_NAME, (compilation) => {
      if (compilation.compiler !== compiler) {
        return;
      }
      const stage =
        webpackLike?.Compilation?.PROCESS_ASSETS_STAGE_SUMMARIZE ?? 1000;
      compilation.hooks.processAssets.tap(
        {
          name: PLUGIN_NAME,
          stage,
        },
        (assets) => {
          const earlyAsset = assetStore.get(compilation);
          if (!earlyAsset) return;

          const entryFiles: string[] = [];
          for (const [, entrypoint] of compilation.entrypoints) {
            for (const file of entrypoint.getFiles()) {
              if (/\.(?:m?js)(?:\?.*)?$/.test(file)) {
                entryFiles.push(file);
              }
            }
          }

          for (const assetName of Object.keys(assets)) {
            if (!assetName.endsWith('.html')) continue;
            const current = compilation.getAsset(assetName);
            if (!current) continue;
            const html = current.source.source().toString();
            const updated = injectEarlyRuntimeIntoHtml({
              html,
              earlyAsset,
              entryFiles,
              compilation,
              htmlInjectId,
            });
            if (updated !== html) {
              const source = RawSource
                ? new RawSource(updated)
                : ({
                    source: () => updated,
                    size: () => Buffer.byteLength(updated, 'utf8'),
                  } as any);
              compilation.updateAsset(assetName, source);
            }
          }
        },
      );
    });
  }
}

export function normalizeEarlyRuntimeOption(
  option: moduleFederationPlugin.ModuleFederationPluginOptions['earlyRuntime'],
  mfOptions: moduleFederationPlugin.ModuleFederationPluginOptions,
): EarlyRuntimePluginOptions | undefined {
  if (!option) return undefined;
  const base: EarlyRuntimePluginOptions = {
    name: mfOptions.name,
    remotes: mfOptions.remotes,
    runtimePlugins: mfOptions.runtimePlugins,
    implementation: mfOptions.implementation,
  };
  if (option === true) {
    return base;
  }
  if (typeof option === 'string') {
    return { ...base, afterInit: option };
  }
  return {
    ...base,
    ...option,
    name: mfOptions.name,
  };
}
