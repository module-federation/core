import {
  ModuleInfo,
  getResourceUrl,
  isBrowserEnvValue,
} from '@module-federation/sdk';
import { ModuleFederationRuntimePlugin } from '../../type/plugin';
import { RUNTIME_011, runtimeDescMap } from '@module-federation/error-codes';
import {
  error,
  composeRemoteRequestId,
  isPureRemoteEntry,
  isRemoteInfoWithEntry,
  getRemoteEntryInfoFromSnapshot,
} from '../../utils';
import { PreloadOptions, PreloadRemoteArgs, RemoteInfo } from '../../type';
import { preloadAssets } from '../../utils/preload';

export function assignRemoteInfo(
  remoteInfo: RemoteInfo,
  remoteSnapshot: ModuleInfo,
): void {
  const remoteEntryInfo = getRemoteEntryInfoFromSnapshot(remoteSnapshot);
  if (!remoteEntryInfo.url) {
    error(RUNTIME_011, runtimeDescMap, { remoteName: remoteInfo.name });
  }

  let entryUrl = getResourceUrl(remoteSnapshot, remoteEntryInfo.url);

  if (!isBrowserEnvValue && !entryUrl.startsWith('http')) {
    entryUrl = `https:${entryUrl}`;
  }

  remoteInfo.type = remoteEntryInfo.type;
  remoteInfo.entryGlobalName = remoteEntryInfo.globalName;
  remoteInfo.entry = entryUrl;
  remoteInfo.version = remoteSnapshot.version;
  remoteInfo.buildVersion = remoteSnapshot.buildVersion;
}

export function snapshotPlugin(): ModuleFederationRuntimePlugin {
  return {
    name: 'snapshot-plugin',
    async afterResolve(args) {
      const { remote, pkgNameOrAlias, expose, origin, remoteInfo, id } = args;

      if (!isRemoteInfoWithEntry(remote) || !isPureRemoteEntry(remote)) {
        const { remoteSnapshot, globalSnapshot } =
          await origin.snapshotHandler.loadRemoteSnapshotInfo({
            moduleInfo: remote,
            id: composeRemoteRequestId(remote.name, expose),
          });

        assignRemoteInfo(remoteInfo, remoteSnapshot);
        // preloading assets
        const preloadOps: PreloadRemoteArgs[] = [
          {
            nameOrAlias: pkgNameOrAlias,
            exposes: [expose],
            resourceCategory: 'sync',
            share: false,
            depsRemote: false,
            recordPreloadedAssets: true,
          },
        ];
        await origin.remoteHandler.hooks.lifecycle.beforePreloadRemote.emit({
          preloadOps,
          options: origin.options,
          origin,
        });

        const [preloadConfig] = preloadOps;
        if (preloadConfig) {
          const preloadOptions: PreloadOptions[0] = {
            remote,
            preloadConfig,
          };
          const assets =
            await origin.remoteHandler.hooks.lifecycle.generatePreloadAssets.emit(
              {
                origin,
                preloadOptions,
                remoteInfo,
                remote,
                remoteSnapshot,
                globalSnapshot,
              },
            );

          if (assets) {
            preloadAssets(
              remoteInfo,
              origin,
              // A superseded load requests its entry through its own Module.
              origin.snapshotHandler.isSupersededSnapshot(remoteSnapshot)
                ? { ...assets, entryAssets: [] }
                : assets,
              false,
              {
                initiator: 'loadRemote',
                id,
              },
              preloadConfig.recordPreloadedAssets,
            ).catch(() => undefined);
          }
        }

        return {
          ...args,
          remoteSnapshot,
        };
      }

      return args;
    },
  };
}
