import type { SnapshotHandlerContract } from '../../type';
import { createSnapshotHooks } from '../../utils/hooks/handlerHooks';

export class DisabledSnapshotHandler implements SnapshotHandlerContract {
  manifestCache: SnapshotHandlerContract['manifestCache'] = new Map();

  hooks = createSnapshotHooks();

  loadRemoteSnapshotInfo(): never {
    throw new Error('Snapshot loading requires the remote capability.');
  }
}
