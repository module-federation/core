import path from 'node:path';
import type { ChunkGroup, Compilation, Module } from 'webpack';
import type { Stats, StatsExpose } from '@module-federation/sdk';
import type { ContainerManager } from '@module-federation/managers';
import {
  getAssetsByChunkGroup,
  getSharedAssetFiles,
  getSharedIdentity,
  getStatsSharedIdentity,
  exposeAcceptsShare,
} from './utils';

export function* rspackSharingModules(
  compilation: Compilation,
  sourceType: 'share-init' | 'consume-shared',
) {
  const seen = new Set<Module>();
  for (const chunk of compilation.chunks) {
    const modules = compilation.chunkGraph.getChunkModulesIterableBySourceType(
      chunk,
      sourceType,
    );
    if (!modules) continue;
    for (const module of modules) {
      if (seen.has(module)) continue;
      seen.add(module);
      yield module;
    }
  }
}

export function completeRspackExposes(
  stats: Stats,
  compilation: Compilation,
  options: ContainerManager['containerPluginExposesOptions'],
): void {
  const namedGroups = compilation.namedChunkGroups;
  const sharedFiles = getSharedAssetFiles(stats.shared);
  const exposesByGroup = new Map<ChunkGroup, StatsExpose[]>();
  for (const expose of stats.exposes) {
    const option = expose.path && options[expose.path];
    if (!option) continue;
    expose.file = path.relative(process.cwd(), option.import[0]);
    const group = namedGroups.get(option.name);
    if (!group) continue;
    const aliases = exposesByGroup.get(group);
    if (aliases) aliases.push(expose);
    else exposesByGroup.set(group, [expose]);
    // The container loads this group's files in order. Shared fallback chunks
    // are children of the group and load separately through the share runtime.
    const assets = getAssetsByChunkGroup(group);
    for (const type of ['js', 'css'] as const)
      assets[type].async = assets[type].async.filter(
        (file) => !sharedFiles.has(file),
      );
    expose.assets = assets;
  }

  if (!exposesByGroup.size || !stats.shared.length) return;
  const entry = compilation.entrypoints.get(stats.name)?.getEntrypointChunk();
  if (!entry) return;
  const { chunkGraph, moduleGraph } = compilation;
  const importers = new Map<Module, Set<StatsExpose>>();
  for (const containerModule of chunkGraph.getChunkEntryModulesIterable(
    entry,
  )) {
    for (const block of containerModule.blocks) {
      const group = chunkGraph.getBlockChunkGroup(block);
      const aliases = group && exposesByGroup.get(group);
      if (!aliases) continue;
      for (const dep of block.dependencies) {
        if (dep.type !== 'container exposed') continue;
        const module = moduleGraph.getModule(dep);
        if (!module) continue;
        const exposes = importers.get(module) ?? new Set<StatsExpose>();
        for (const expose of aliases) {
          const config = expose.path && options[expose.path];
          if (
            aliases.length === 1 ||
            (config &&
              config.import.includes(
                (dep as typeof dep & { request: string }).request,
              ) &&
              config.layer === (module.layer ?? undefined))
          )
            exposes.add(expose);
        }
        importers.set(module, exposes);
      }
    }
  }

  // Native stats can keep only one importer when an entry and an expose
  // consume the same share. Read direct edges from each exposed module.
  const shares = new Map(
    stats.shared.map((share) => [getStatsSharedIdentity(share), share]),
  );
  for (const [importer, exposes] of importers) {
    for (const { module } of moduleGraph.getOutgoingConnections(importer)) {
      if (module?.type !== 'consume-shared-module') continue;
      const identity = getSharedIdentity(module.identifier(), 3, module.layer);
      const share = shares.get(identity.key);
      if (!share) continue;
      for (const expose of exposes) {
        if (!exposeAcceptsShare(expose, identity.key)) continue;
        if (expose.path && !share.usedIn.includes(expose.path))
          share.usedIn.push(expose.path);
        if (!expose.requires.includes(share.name))
          expose.requires.push(share.name);
      }
    }
  }
}
