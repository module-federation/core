import type {
  RemoteCapability,
  SnapshotHandlerContract,
} from '@module-federation/runtime-core/kernel';

declare const hooks: SnapshotHandlerContract['hooks'];
// @ts-expect-error A hooks-only snapshot cannot support remote loading/removal.
export const incompleteSnapshot: SnapshotHandlerContract = { hooks };

declare const completeSnapshot: SnapshotHandlerContract;
declare const remote: ReturnType<RemoteCapability['create']>['remote'];

export const completeCapability: RemoteCapability = {
  create: () => ({ remote, snapshot: completeSnapshot }),
};

completeSnapshot.manifestCache.delete('https://example.test/mf-manifest.json');
completeSnapshot.loadRemoteSnapshotInfo;
