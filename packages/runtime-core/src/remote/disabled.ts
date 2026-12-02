import { createHooks } from '../utils/hooks/createHooks';
import type { RemoteCapability, RemoteHandlerContract } from '../type';
import { AsyncHook, PluginSystem } from '../utils/hooks';
import { DisabledSnapshotHandler } from '../plugins/snapshot/disabled';

const REMOTE_DISABLED_MESSAGE =
  'Remote loading is disabled: provide the remote capability or set experiments.optimization.disableRemote to false.';

/** Compatibility for public-root Module imports from pre-composition integrations. */
export class UnavailableRemoteModule {
  constructor() {
    throw new Error(REMOTE_DISABLED_MESSAGE);
  }
}

export class DisabledRemoteHandler implements RemoteHandlerContract {
  // getRemoteEntry emits loadEntry for shared fallback entries, which load without remotes.
  hooks: RemoteHandlerContract['hooks'] = new PluginSystem(
    createHooks({
      loadEntry: [AsyncHook],
    }) as RemoteHandlerContract['hooks']['lifecycle'],
  );

  formatAndRegisterRemote() {
    return [];
  }

  loadRemote(): never {
    throw new Error(REMOTE_DISABLED_MESSAGE);
  }

  preloadRemote(): never {
    throw new Error(REMOTE_DISABLED_MESSAGE);
  }

  registerRemotes(): never {
    throw new Error(REMOTE_DISABLED_MESSAGE);
  }

  getRemoteModuleAndOptions(): never {
    throw new Error(REMOTE_DISABLED_MESSAGE);
  }

  initRawContainer(): never {
    throw new Error(REMOTE_DISABLED_MESSAGE);
  }
}

export const disabledRemote: RemoteCapability = {
  create: () => ({
    remote: new DisabledRemoteHandler(),
    snapshot: new DisabledSnapshotHandler(),
  }),
};
