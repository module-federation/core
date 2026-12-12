import inject from '@module-federation/vite/injectExternalRuntimeCorePlugin';
import * as core from '@module-federation/runtime/core';

// Uses the published provider, including its eager module-time publication.
export function provide(name = 'separate-provider') {
  inject().beforeInit({ options: { name } });
  return globalThis._FEDERATION_RUNTIME_CORE_FROM;
}
export { core };
