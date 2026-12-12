import type { SnapshotHandlerContract } from '../../type';
import { PluginSystem } from '../../utils/hooks';

export class DisabledSnapshotHandler implements SnapshotHandlerContract {
  manifestCache: SnapshotHandlerContract['manifestCache'] = new Map();

  hooks: SnapshotHandlerContract['hooks'] = new PluginSystem(
    {} as SnapshotHandlerContract['hooks']['lifecycle'],
  );

  loadRemoteSnapshotInfo(): never {
    throw new Error('Snapshot loading requires the remote capability.');
  }
}
