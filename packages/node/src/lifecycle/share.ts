import type { ModuleFederation } from '@module-federation/runtime';
import type {
  GlobalShareScopeMap,
  RemoteInfo,
  Shared,
  ShareScopeMap,
} from '@module-federation/runtime/types';
import helpers from '@module-federation/runtime/helpers';
import { composeKeyWithSeparator } from '@module-federation/sdk';

const LAYERED_SHARES = Symbol.for('module-federation.share-scope.layers');

export const sharedRecords = (scopes: ShareScopeMap | undefined): Shared[] =>
  Object.values(scopes || {}).flatMap((scope) =>
    scope
      ? helpers.share
          .getAllSharedVersions(scope)
          .flatMap(({ versions }) => Object.values(versions || {}))
      : [],
  );

export function forEachSharedRecord(
  globalScopes: GlobalShareScopeMap | undefined,
  visitor: (
    shared: Shared,
    versions: Record<string, Shared>,
    version: string,
    instanceId: string,
    pkgName: string,
    cleanupEmpty?: () => void,
  ) => void,
): void {
  for (const [id, scopes] of Object.entries(globalScopes || {}))
    for (const scope of Object.values(scopes || {})) {
      if (!scope) continue;
      for (const {
        pkgName,
        layer,
        versions,
      } of helpers.share.getAllSharedVersions(scope)) {
        if (!versions) continue;
        const cleanupEmpty = () => {
          if (Object.keys(versions).length) return;
          if (layer === undefined) {
            delete scope[pkgName];
            return;
          }
          const packages = (scope as any)[LAYERED_SHARES] as
            | Map<string, Map<string, Record<string, Shared>>>
            | undefined;
          const layers = packages?.get(pkgName);
          layers?.delete(layer);
          if (layers && !layers.size) packages?.delete(pkgName);
          if (packages && !packages.size) delete (scope as any)[LAYERED_SHARES];
        };
        for (const [version, shared] of Object.entries(versions))
          visitor(shared, versions, version, id, pkgName, cleanupEmpty);
      }
    }
}

export function getRemoteSharedOwnership(
  remoteInfo: RemoteInfo,
  provider: ModuleFederation | undefined,
  retiring?: ReadonlySet<ModuleFederation>,
) {
  const id =
    provider?.options.id ||
    composeKeyWithSeparator(remoteInfo.name, remoteInfo.buildVersion);
  const owned = new Set([
    ...sharedRecords(provider?.shareScopeMap),
    ...sharedRecords(helpers.share.getGlobalShareScope()[id]),
  ]);
  const peers = globalThis.__FEDERATION__.__INSTANCES__.filter(
    (instance) =>
      instance !== provider &&
      !retiring?.has(instance) &&
      instance.name === remoteInfo.name,
  );
  const peerRecords = new Set(
    peers.flatMap((instance) => sharedRecords(instance.shareScopeMap)),
  );
  return {
    id,
    owns: (shared: Shared) =>
      shared.from === remoteInfo.name &&
      (!remoteInfo.buildVersion || owned.has(shared)),
    sharedWithPeer: (shared: Shared) => peerRecords.has(shared),
  };
}

const retiredScopesKey = Symbol.for('module-federation.retired-share-scopes');
const retiredScopes: WeakSet<ShareScopeMap> = ((globalThis as any)[
  retiredScopesKey
] ||= new WeakSet<ShareScopeMap>());

export function retireShareScope(scope: ShareScopeMap): void {
  retiredScopes.add(scope);
}

export function pruneRetiredShareScopes(): void {
  const globals = new Set([
    globalThis.__FEDERATION__,
    helpers.global.Global.__FEDERATION__,
  ]);
  const liveScopes = new Set(
    [...globals].flatMap((global) =>
      global.__INSTANCES__.map((instance) => instance.shareScopeMap),
    ),
  );
  for (const global of globals)
    for (const [id, scopes] of Object.entries(global.__SHARE__))
      if (
        retiredScopes.has(scopes) &&
        !liveScopes.has(scopes) &&
        !sharedRecords(scopes).some(
          (shared) => shared.useIn.length || (shared.loading && !shared.loaded),
        )
      )
        delete global.__SHARE__[id];
}
