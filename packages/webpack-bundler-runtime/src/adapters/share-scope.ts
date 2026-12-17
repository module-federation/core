import { initializeSharing } from '../initializeSharing';
import { installInitialConsumes } from '../installInitialConsumes';
import type { Adapter } from '../types';

export const shareScope: Adapter = {
  bundlerRuntime: {
    // Native runtimes check layered providers as well as consumers.
    supportsSharedIdentity: true,
    supportsDeclaredShareScopes: true,
    I: initializeSharing,
    installInitialConsumes,
  },
};
