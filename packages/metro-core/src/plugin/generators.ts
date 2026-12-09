import fs from 'node:fs';
import path from 'node:path';
import type { ModuleFederationConfigNormalized, ShareObject } from '../types';
import { toPosixPath } from './helpers';

export function getRemoteModule(name: string) {
  const template = getModuleTemplate('remote-module.js');
  return template.replaceAll('__MODULE_ID__', `"${name}"`);
}

export function getHostEntryModule(
  _: ModuleFederationConfigNormalized,
  paths: { originalEntry: string; tmpDir: string },
) {
  const template = getModuleTemplate('host-entry.js');
  const relativeEntryPath = toPosixPath(
    path.relative(paths.tmpDir, paths.originalEntry),
  );
  return template.replaceAll(
    '__ENTRYPOINT_IMPORT__',
    `import './${relativeEntryPath}'`,
  );
}

export function getInitHostModule(options: ModuleFederationConfigNormalized) {
  const template = getModuleTemplate('init-host.js');
  return template
    .replaceAll('__NAME__', JSON.stringify(options.name))
    .replaceAll('__REMOTES__', generateRemotes(options.remotes))
    .replaceAll('__SHARED__', generateShared(options))
    .replaceAll('__SHARE_STRATEGY__', JSON.stringify(options.shareStrategy))
    .replaceAll('__PLUGINS__', generateRuntimePlugins(options.plugins));
}

export function getRemoteEntryModule(
  options: ModuleFederationConfigNormalized,
  paths: { tmpDir: string; projectDir: string },
) {
  const template = getModuleTemplate('remote-entry.js');
  return template
    .replaceAll('__NAME__', JSON.stringify(options.name))
    .replaceAll('__EXPOSES_MAP__', generateExposes(options.exposes, paths))
    .replaceAll('__REMOTES__', generateRemotes(options.remotes))
    .replaceAll('__SHARED__', generateShared(options))
    .replaceAll('__SHARE_STRATEGY__', JSON.stringify(options.shareStrategy))
    .replaceAll('__PLUGINS__', generateRuntimePlugins(options.plugins));
}

export function getRemoteModuleRegistryModule() {
  const template = getModuleTemplate('remote-module-registry.js');
  return template.replaceAll(
    '__EARLY_MODULE_TEST__',
    '/^react(-native(\\/|$)|$)/',
  );
}

export function getRemoteHMRSetupModule() {
  const template = getModuleTemplate('remote-hmr.js');
  return template.replaceAll(
    '__HMR_URL_PARSER_PATH__',
    JSON.stringify(toPosixPath(require.resolve('../modules/parseHmrUrl.ts'))),
  );
}

function generateExposes(
  exposes: Record<string, string>,
  paths: { tmpDir: string; projectDir: string },
) {
  const exposesString = Object.keys(exposes).map((key) => {
    const importPath = path.join(paths.projectDir, exposes[key]);
    const relativeImportPath = toPosixPath(
      path.relative(paths.tmpDir, importPath),
    );
    return `"${key}": async () => import("${relativeImportPath}")`;
  });

  return `{${exposesString.join(',')}}`;
}

function generateRuntimePlugins(runtimePlugins: string[]) {
  const pluginNames: string[] = [];
  const pluginImports: string[] = [];

  runtimePlugins.forEach((plugin, index) => {
    const pluginName = `plugin${index}`;
    pluginNames.push(`${pluginName}()`);
    const pluginPath = toPosixPath(plugin);
    pluginImports.push(`import ${pluginName} from "${pluginPath}";`);
  });

  const imports = pluginImports.join('\n');
  const plugins = `const plugins = [${pluginNames.join(', ')}];`;

  return `${imports}\n${plugins}`;
}

function generateRemotes(remotes: Record<string, string> = {}) {
  const remotesEntries: string[] = [];
  for (const [remoteAlias, remoteEntry] of Object.entries(remotes)) {
    const remoteEntryParts = remoteEntry.split('@');
    const remoteName = remoteEntryParts[0];
    const remoteEntryUrl = remoteEntryParts.slice(1).join('@');

    remotesEntries.push(
      `{
          alias: ${JSON.stringify(remoteAlias)},
          name: ${JSON.stringify(remoteName)},
          entry: ${JSON.stringify(remoteEntryUrl)},
          entryGlobalName: ${JSON.stringify(remoteName)},
          type: "var"
       }`,
    );
  }

  return `[${remotesEntries.join(',\n')}]`;
}

function generateShared(options: ModuleFederationConfigNormalized) {
  const shared = Object.keys(options.shared).reduce(
    (acc, name) => {
      acc[name] = `__SHARED_${name}__`;
      return acc;
    },
    {} as Record<string, string>,
  );

  let sharedString = JSON.stringify(shared);
  for (const name of Object.keys(options.shared)) {
    const sharedConfig = options.shared[name];
    const entry = getSharedModuleEntry(name, sharedConfig);
    sharedString = sharedString.replaceAll(`"__SHARED_${name}__"`, entry);
  }

  return sharedString;
}

function getSharedModuleEntry(name: string, options: ShareObject[string]) {
  const shareConfig: {
    singleton: ShareObject[string]['singleton'];
    eager: ShareObject[string]['eager'];
    requiredVersion: ShareObject[string]['requiredVersion'];
    strictVersion?: boolean;
  } = {
    singleton: options.singleton,
    eager: options.eager,
    requiredVersion: options.requiredVersion,
  };

  if (typeof options.strictVersion === 'boolean') {
    shareConfig.strictVersion = options.strictVersion;
  }

  const template = {
    version: options.version,
    scope: 'default',
    shareConfig,
    get: options.eager
      ? '__GET_SYNC_PLACEHOLDER__'
      : '__GET_ASYNC_PLACEHOLDER__',
  };

  const templateString = JSON.stringify(template);

  return templateString
    .replaceAll('"__GET_SYNC_PLACEHOLDER__"', `() => () => require("${name}")`)
    .replaceAll(
      '"__GET_ASYNC_PLACEHOLDER__"',
      `async () => import("${name}").then((m) => () => m)`,
    );
}

function resolveRuntimeModule(moduleName: string): string {
  return require.resolve(`../runtime/${moduleName}`);
}

function getModuleTemplate(moduleName: string) {
  const templatePath = resolveRuntimeModule(moduleName);
  return fs.readFileSync(templatePath, 'utf-8');
}
