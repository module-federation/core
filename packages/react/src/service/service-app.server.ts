import type { ReactRemotePlugin } from '../remote/plugin-types';
import type { BrowserBridgeServiceOptions } from './config';

export interface ServiceAppPluginOptions extends BrowserBridgeServiceOptions {
  /** Default request timeout in milliseconds for Service SSR requests. */
  timeoutMs?: number;
  /** Default TTL in milliseconds for unclaimed browser Service prefetches. @default 15000 */
  ttlMs?: number;
}

/**
 * Server / Edge isomorphic stub for `serviceApp()`.
 * On the server, Service App SSR executes request-locally via `BridgeSSRController`
 * and `@module-federation/react/service/plugin` (zero browser DOM or global cache state).
 */
export function serviceApp(
  _options?: ServiceAppPluginOptions,
): ReactRemotePlugin {
  return {
    name: 'service-app',
  };
}
