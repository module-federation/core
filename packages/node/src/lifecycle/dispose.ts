import type { ModuleFederation } from '@module-federation/runtime';
import type { Remote } from '@module-federation/runtime/types';
import helpers from '@module-federation/runtime/helpers';
import {
  forEachSharedRecord,
  pruneRetiredShareScopes,
  retireShareScope,
  sharedRecords,
} from './share';
import {
  nodeLifecycleKey,
  type NodeFederation,
  type NodeInstanceLifecycle,
} from './symbols';

const CurrentGlobal = globalThis;
const { Global } = helpers.global;

export interface CollectNodeRuntimeGraphOptions {
  instances?: readonly ModuleFederation[];
  includeRetainedProviders?: boolean;
}

/**
 * Traverse loaded module caches (and retained providers) starting from `roots`
 * to collect all reachable runtime instances in discovery order.
 */
export function collectNodeRuntimeGraph(
  roots: Iterable<ModuleFederation>,
  options: CollectNodeRuntimeGraphOptions = {},
): ModuleFederation[] {
  const includeRetained = options.includeRetainedProviders !== false;
  const basePool = options.instances
    ? [...options.instances]
    : [
        ...(CurrentGlobal.__FEDERATION__?.__INSTANCES__ || []),
        ...(Global.__FEDERATION__?.__INSTANCES__ || []),
      ];
  const visited = new Set<ModuleFederation>();
  const queue: ModuleFederation[] = [];
  for (const root of roots || []) {
    if (root && !visited.has(root)) {
      visited.add(root);
      queue.push(root);
    }
  }
  for (let i = 0; i < queue.length; i++) {
    const current = queue[i];
    const retained = includeRetained
      ? [...((current as Partial<NodeFederation>).retainedProviders || [])]
      : [];
    const candidatePool = [...new Set([...basePool, ...retained])];
    for (const mod of current.moduleCache?.values() || []) {
      if (!mod?.remoteInfo) continue;
      const provider = helpers.global.getRemoteFederationInstance(
        mod.remoteInfo,
        candidatePool,
      );
      if (provider && !visited.has(provider)) {
        visited.add(provider);
        queue.push(provider);
      }
    }
    for (const provider of retained) {
      if (provider && !visited.has(provider)) {
        visited.add(provider);
        queue.push(provider);
      }
    }
  }
  return queue;
}

/** Release instance-owned roots. Shared values used by an external live host stay alive. */
export async function disposeInstance(
  host: ModuleFederation,
  removeRemoteInternal: (remote: Remote) => Promise<void>,
  retiring?: ReadonlySet<ModuleFederation>,
): Promise<void> {
  const globals = new Set([
    CurrentGlobal.__FEDERATION__,
    Global.__FEDERATION__,
  ]);
  const externalOthers = [
    ...new Set(
      [...globals]
        .flatMap((g) => g.__INSTANCES__)
        .filter((i) => i !== host && !retiring?.has(i)),
    ),
  ];
  let retainSharedOwner = externalOthers.some((i) => i.name === host.name);
  const releaseSharedOwner = () => {
    for (const global of globals)
      forEachSharedRecord(
        global.__SHARE__,
        (shared, versions, version, _id, _pkg, cleanupEmpty) => {
          shared.useIn = shared.useIn.filter((name) => name !== host.name);
          if (
            shared.from === host.name &&
            !shared.useIn.length &&
            (!shared.loading || shared.loaded)
          ) {
            delete versions[version];
            cleanupEmpty?.();
          }
        },
      );
  };
  if (!retainSharedOwner) releaseSharedOwner();

  for (const remote of [...(host.options?.remotes || [])]) {
    const module = host.moduleCache?.get(remote.name);
    const usedByExternal =
      module &&
      externalOthers.some((other) =>
        [...(other.moduleCache?.values() || [])].some(
          (value) =>
            value === module ||
            (module.remoteEntryExports &&
              value.remoteEntryExports === module.remoteEntryExports),
        ),
      );
    if (!usedByExternal) await removeRemoteInternal(remote);
  }
  await helpers.dispose.notifyDispose(host);

  if (
    retainSharedOwner &&
    ![...globals].some((global) =>
      global.__INSTANCES__.some(
        (i) => i !== host && !retiring?.has(i) && i.name === host.name,
      ),
    )
  ) {
    retainSharedOwner = false;
    releaseSharedOwner();
  }
  if (host.shareScopeMap) retireShareScope(host.shareScopeMap);
  for (const global of globals) {
    if (!retainSharedOwner) {
      forEachSharedRecord(
        global.__SHARE__,
        (shared, versions, version, _id, _pkg, cleanupEmpty) => {
          if (
            shared.from === host.name &&
            !shared.useIn.length &&
            (!shared.loading || shared.loaded)
          ) {
            delete versions[version];
            cleanupEmpty?.();
          }
        },
      );
    }
    for (let index = global.__INSTANCES__.length - 1; index >= 0; index--)
      if (global.__INSTANCES__[index] === host)
        global.__INSTANCES__.splice(index, 1);
    if (!retainSharedOwner) {
      for (const [id, scopes] of Object.entries(global.__SHARE__))
        if (
          scopes === host.shareScopeMap &&
          !sharedRecords(scopes).some(
            (shared) =>
              shared.from === host.name &&
              (shared.useIn.length || (shared.loading && !shared.loaded)),
          )
        )
          delete global.__SHARE__[id];
    }
  }
  pruneRetiredShareScopes();
  host.moduleCache?.clear();
  (host as Partial<NodeFederation>).retainedProviders?.clear();
  if (host.remoteHandler) host.remoteHandler.idToRemoteMap = {};
  if (host.snapshotHandler) {
    host.snapshotHandler.manifestCache?.clear();
    host.snapshotHandler.loadingHostSnapshot = null;
  }
  if (host.sharedHandler) {
    host.sharedHandler.initTokens = {};
    host.sharedHandler.shareScopeMap = {};
  }
  host.shareScopeMap = {};
  if (host.options) {
    host.options.remotes = [];
    host.options.shared = {};
    host.options.plugins = [];
  }
  for (const system of [
    host.hooks,
    host.remoteHandler?.hooks,
    host.sharedHandler?.hooks,
    host.snapshotHandler?.hooks,
    host.loaderHook,
    host.bridgeHook,
  ]) {
    if (!system) continue;
    for (const hook of Object.values(system.lifecycle)) hook.removeAll();
    system.registerPlugins = {};
  }
}

/**
 * Retire a batch of Node runtime instances together so in-batch siblings do not
 * treat each other as external live consumers, while preserving singletons used
 * by external live instances outside the batch.
 */
export async function destroyNodeInstances(
  roots: Iterable<ModuleFederation>,
): Promise<void> {
  const targets = [...new Set(Array.from(roots || []).filter(Boolean))];
  if (!targets.length) return;
  const retiring = new Set<ModuleFederation>(targets);

  await Promise.all(
    targets.map((target) =>
      (
        (target as any)[nodeLifecycleKey] as NodeInstanceLifecycle | undefined
      )?.closeAndDrain?.(),
    ),
  );

  const globals = new Set([
    CurrentGlobal.__FEDERATION__,
    Global.__FEDERATION__,
  ]);
  const externalNames = new Set(
    [...globals]
      .flatMap((g) => g.__INSTANCES__)
      .filter((i) => !retiring.has(i))
      .map((i) => i.name),
  );
  for (const target of targets) {
    if (externalNames.has(target.name)) continue;
    for (const global of globals)
      forEachSharedRecord(global.__SHARE__, (shared) => {
        shared.useIn = shared.useIn.filter((name) => name !== target.name);
      });
  }

  // Dispose consumer hosts with remotes before leaf providers so container
  // cache clearers and removeRemote hooks run while provider references exist.
  const ordered = [
    ...targets.filter((item) => (item.options?.remotes?.length || 0) > 0),
    ...targets.filter((item) => !(item.options?.remotes?.length || 0)),
  ];

  let firstError: unknown;
  for (const target of ordered) {
    const lifecycle = (target as any)[nodeLifecycleKey] as
      | NodeInstanceLifecycle
      | undefined;
    try {
      if (lifecycle?.destroyWithBatch) {
        await lifecycle.destroyWithBatch(retiring);
      } else if (lifecycle) {
        await lifecycle.destroy();
      } else {
        await disposeInstance(target, async () => {}, retiring);
      }
    } catch (error) {
      firstError ??= error;
    }
  }
  if (firstError !== undefined) throw firstError;
}
