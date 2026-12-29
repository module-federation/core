import { createSharedHooks } from '../utils/hooks/handlerHooks';
import type {
  ShareScopeMap,
  SharedCapability,
  SharedHandlerContract,
} from '../type';

export const SHARED_DISABLED_MESSAGE =
  'Shared dependency loading is disabled: provide the shared capability or set experiments.optimization.disableShared to false.';

export class DisabledSharedHandler implements SharedHandlerContract {
  shareScopeMap: ShareScopeMap = {};
  hooks = createSharedHooks();

  formatShareInfos() {
    return {};
  }

  registerShared() {
    return {
      newShareInfos: {},
      allShareInfos: {},
    };
  }

  loadShare(): never {
    throw new Error(SHARED_DISABLED_MESSAGE);
  }

  loadShareSync(): never {
    throw new Error(SHARED_DISABLED_MESSAGE);
  }

  initializeSharing(): [] {
    return [];
  }

  initShareScopeMap(
    scopeName: string,
    shareScope: ShareScopeMap[string],
  ): void {
    this.shareScopeMap[scopeName] = shareScope;
  }
}

export const disabledShared: SharedCapability = {
  create: () => new DisabledSharedHandler(),
};
