import type { Compilation, Module } from 'webpack';
import type DependenciesBlock from 'webpack/lib/DependenciesBlock';
import type {
  StatsExpose,
  StatsRemote,
  StatsShared,
  StatsSharedProvider,
  Stats,
} from '@module-federation/sdk';
import type {
  ContainerManager,
  RemoteManager,
  SharedManager,
} from '@module-federation/managers';
import path from 'path';
import { HOT_UPDATE_SUFFIX } from './constants';
import { getExposeItem, getShareItem } from './ModuleHandler';
import {
  getAssetsByChunkGroup,
  getAssetsByChunk,
  getOriginGroupFiles,
  getAssetsByChunkIDs,
  getSharedIdentityKey,
  createSharedOptionsLookup,
} from './utils';

type ProvideData = {
  name: string;
  version: string;
  shareScope: string | string[];
  shareConfig: { layer?: string };
};
type SharedData =
  | ProvideData
  | {
      shareKey: string;
      shareScope: string | string[];
      shareConfig: { layer?: string };
    };
type RemoteModule = Module & { request: string; internalRequest: string };

export function collectGraph(
  compilation: Compilation,
  {
    name: hostName,
    exposes,
    shared,
    remotes: configuredRemotes,
  }: {
    name: string;
    exposes: ContainerManager['containerPluginExposesOptions'];
    shared: SharedManager['normalizedOptions'];
    remotes: RemoteManager['normalizedOptions'];
  },
): Pick<Stats, 'exposes' | 'shared' | 'remotes'> | undefined {
  const { moduleGraph, chunkGraph, codeGenerationResults } = compilation;
  if (!codeGenerationResults) return undefined;
  const sharedData = new Map<Module, SharedData>();
  for (const module of compilation.modules) {
    if (!['provide-module', 'consume-shared-module'].includes(module.type))
      continue;
    for (const runtime of chunkGraph.getModuleRuntimes(module)) {
      if (!codeGenerationResults.has(module, runtime)) continue;
      const key =
        module.type === 'provide-module'
          ? 'share-init-option'
          : 'consume-shared';
      const data = codeGenerationResults.getData(module, runtime, key);
      if (!data) return undefined;
      sharedData.set(module, data);
      break;
    }
  }

  const exposesMap: Record<string, StatsExpose> = {};
  const sharedMap: Record<string, StatsShared> = {};
  const remotes: StatsRemote[] = [];
  const sharedKeys = new Map<Module, string>();
  const entryNames = [...compilation.entrypoints.keys()];

  const dependencies = function* (block: DependenciesBlock): Generator<Module> {
    for (const dependency of block.dependencies) {
      const module = moduleGraph.getModule(dependency);
      if (module) yield module;
    }
    for (const child of block.blocks) yield* dependencies(child);
  };

  for (const [key, file] of Object.entries(exposes || {})) {
    exposesMap[key] = getExposeItem({
      exposeKey: key,
      name: hostName,
      file,
    });
  }

  const findSharedOptions = createSharedOptionsLookup(shared);
  const providersFirst = [...sharedData].sort(
    ([a], [b]) =>
      Number(a.type === 'consume-shared-module') -
      Number(b.type === 'consume-shared-module'),
  );
  for (const [module, data] of providersFirst) {
    const consume = module.type === 'consume-shared-module';
    const name = 'shareKey' in data ? data.shareKey : data.name;
    const scope = data.shareScope;
    const layer = data.shareConfig.layer ?? undefined;
    const layered = layer !== undefined || Array.isArray(scope);
    const key =
      layered || scope !== 'default'
        ? getSharedIdentityKey(name, scope, layer)
        : name;
    const normalized = findSharedOptions(name, scope, layer);
    // A consume-only share that is not installed has no package version.
    // Like the legacy reader, take the version from `requiredVersion: '=1.2.3'`.
    const required = consume ? normalized?.requiredVersion : undefined;
    const exactVersion =
      typeof required === 'string' && required.startsWith('=')
        ? required.slice(1)
        : undefined;
    const version =
      'version' in data
        ? JSON.parse(data.version)
        : (exactVersion ?? normalized?.version ?? sharedMap[key]?.version);
    if (!name || !version) continue;
    sharedKeys.set(module, key);
    if (!sharedMap[key]) {
      const row = getShareItem({
        pkgName: name,
        pkgVersion: version,
        normalizedShareOptions: normalized,
        hostName,
      });
      if (layered) {
        row.id = `${hostName}:shared:${key}`;
        if (layer !== undefined) row.layer = layer;
      }
      if (scope !== 'default') row.shareScope = scope;
      sharedMap[key] = row;
    }
    if (!consume) {
      for (const target of dependencies(module)) {
        const resourceModule =
          (target as Module & { rootModule?: Module }).rootModule ?? target;
        const request =
          (resourceModule as Module & { resource?: string }).resource ??
          resourceModule.nameForCondition() ??
          resourceModule.identifier();
        if (!request) continue;
        const query = request.indexOf('?');
        const resourcePath = query < 0 ? request : request.slice(0, query);
        const suffix = query < 0 ? '' : request.slice(query);
        const paths =
          path.win32.isAbsolute(resourcePath) &&
          !path.posix.isAbsolute(resourcePath)
            ? path.win32
            : path.posix;
        let imported = request;
        if (paths.isAbsolute(resourcePath)) {
          const relative = paths
            .relative(compilation.compiler.context, resourcePath)
            .replace(/\\/g, '/');
          if (!paths.isAbsolute(relative))
            imported = `${relative.startsWith('../') ? '' : './'}${relative}${suffix}`;
        }
        const providers = (sharedMap[key].providers ||= []);
        let provider = providers.find(
          (entry) => entry.version === version && entry.import === imported,
        );
        if (!provider) {
          provider = {
            version,
            import: imported,
            assets: {
              js: { sync: [], async: [] },
              css: { sync: [], async: [] },
            },
          } satisfies StatsSharedProvider;
          providers.push(provider);
        }
        for (const chunk of chunkGraph.getModuleChunksIterable(target)) {
          const assets = getAssetsByChunk(chunk, entryNames);
          for (const file of [
            ...chunk.files,
            ...getOriginGroupFiles(chunk, (origin) => origin === module),
          ]) {
            if (file.includes(HOT_UPDATE_SUFFIX)) continue;
            assets[file.endsWith('.css') ? 'css' : 'js'].sync.push(file);
          }
          for (const type of ['js', 'css'] as const)
            for (const loading of ['sync', 'async'] as const)
              provider.assets[type][loading] = [
                ...new Set([
                  ...provider.assets[type][loading],
                  ...assets[type][loading],
                ]),
              ].sort();
        }
      }
    }
    if (consume) {
      const ids = new Set<string | number>();
      for (const fallback of dependencies(module)) {
        for (const chunk of chunkGraph.getModuleChunksIterable(fallback)) {
          if (chunk.id !== null) ids.add(chunk.id);
          for (const group of chunk.groupsIterable) {
            if (group.name && !entryNames.includes(group.name))
              for (const sibling of group.chunks)
                if (sibling.id !== null) ids.add(sibling.id);
          }
        }
      }
      const assets = getAssetsByChunkIDs(compilation, { shared: ids }).shared;
      for (const type of ['js', 'css'] as const)
        sharedMap[key].assets[type].sync = [
          ...new Set([...sharedMap[key].assets[type].sync, ...assets[type]]),
        ];
    }
  }

  for (const module of compilation.modules) {
    if (module.type !== 'remote-module') continue;
    const { request, internalRequest } = module as RemoteModule;
    const alias =
      internalRequest === '.'
        ? request
        : request.slice(0, -internalRequest.slice(1).length);
    if (!configuredRemotes[alias]) continue;
    const normalized = configuredRemotes[alias];
    const usedIn = new Set<string>();
    for (const connection of moduleGraph.getIncomingConnections(module)) {
      const resource = connection.originModule?.nameForCondition();
      if (resource)
        usedIn.add(
          path
            .relative(compilation.compiler.context || process.cwd(), resource)
            .replace(/\\/g, '/'),
        );
    }
    const row: StatsRemote = {
      alias: normalized.alias,
      consumingFederationContainerName: hostName,
      federationContainerName: normalized.name,
      moduleName: internalRequest.replace('./', ''),
      usedIn: [...usedIn],
      ...('version' in normalized
        ? { version: normalized.version }
        : { entry: normalized.entry }),
    };
    remotes.push(row);
  }

  for (const module of compilation.modules) {
    for (const block of module.blocks) {
      const dependency = block.dependencies.find(
        (dep) => dep.type === 'container exposed',
      );
      if (!dependency) continue;
      const key = (dependency as typeof dependency & { exposedName: string })
        .exposedName;
      const expose = exposesMap[key];
      if (!expose) continue;
      const group = chunkGraph.getBlockChunkGroup(block);
      if (group) {
        const assets = getAssetsByChunkGroup(group);
        for (const type of ['js', 'css'] as const)
          for (const loading of ['sync', 'async'] as const)
            expose.assets[type][loading] = [
              ...new Set([
                ...expose.assets[type][loading],
                ...assets[type][loading],
              ]),
            ];
      }
      for (const exposed of dependencies(block)) {
        for (const target of [exposed, ...dependencies(exposed)]) {
          const sharedKey = sharedKeys.get(target);
          if (sharedKey) {
            const shared = sharedMap[sharedKey];
            expose.requires.push(shared.name);
            (shared.usedIn as unknown as Set<string>).add(key);
          }
        }
      }
    }
  }
  for (const row of Object.values(sharedMap)) {
    if (!row.providers || row.providers.length < 2) delete row.providers;
    else
      row.providers.sort((first, second) => {
        if (first.version !== second.version)
          return first.version < second.version ? -1 : 1;
        if (first.import !== second.import)
          return first.import < second.import ? -1 : 1;
        return 0;
      });
  }
  return {
    exposes: Object.values(exposesMap),
    shared: Object.values(sharedMap),
    remotes,
  };
}
