import type { ModuleFederation } from '@module-federation/enhanced/runtime';
import { getServiceUrl } from '@module-federation/sdk';
import type { BridgeSSRRequest } from '../types';

export interface BridgeServiceFetchContext {
  /** Requested module ID (for example 'weather/App' or alias 'forecast/App'). */
  id: string;
  /** Canonical MF remote container name from config/manifest (for example 'weather'). */
  remoteName: string;
  /** Exposed module subpath (for example './App' or '.'). */
  expose: string;
  /** Resolved Service HTTP endpoint URL from Snapshot (serviceBaseUrl + servicePath). */
  url: string;
  /** Current Bridge SSR render request (server-local metadata; never serialized verbatim). */
  request: BridgeSSRRequest;
}

export type BridgeServiceFetchResolver = (
  context: BridgeServiceFetchContext,
) => typeof fetch | undefined | Promise<typeof fetch | undefined>;

/** Request policy is private Host configuration, separate from public discovery. */
export interface BridgeServicePolicy {
  timeoutMs?: number;
  /**
   * Allow pure-CSR browsers (without a Host server / BFF ingress) to send
   * Service requests directly to the Producer's `serviceBaseUrl + servicePath`
   * over CORS. Defaults to `false` (recommended same-origin server ingress).
   */
  direct?: boolean;
  /** Business request headers allowed to reach application loaders. */
  forwardHeaders?: string[];
  /** Service-to-service authentication, separate from business request headers. */
  serviceHeaders?: Record<string, string>;
  /** Custom Fetch implementation (for example Cloudflare Workers Service Binding fetch). */
  fetch?: typeof fetch;
  /** Dynamically resolve a Fetch implementation per target service and request. */
  resolveFetch?: BridgeServiceFetchResolver;
}
export type BridgeServiceBinding = BridgeServicePolicy;
export type BridgeServices = Record<string, BridgeServicePolicy>;
export interface BridgeServicePluginOptions {
  services?: BridgeServices | (() => BridgeServices);
  /** Default custom Fetch implementation when a Service policy does not set one. */
  fetch?: typeof fetch;
  /** Default dynamic Fetch resolver across all Services in this runtime. */
  resolveFetch?: BridgeServiceFetchResolver;
}
export type BrowserBridgeServices = Record<
  string,
  Pick<BridgeServicePolicy, 'timeoutMs' | 'direct'>
>;
export interface BrowserBridgeServiceOptions {
  /** A same-origin path prefix. The resolved module ID is appended as one segment. Optional when `direct: true` is used. */
  ingressPath?: string | false;
  /** Default all browser Service requests to direct cross-origin Producer endpoints (requires Producer CORS). @default false */
  direct?: boolean;
  services?: BrowserBridgeServices;
}
// ESM and CJS runtime plugins can coexist in one bundler compilation. Bind
// request configuration to the actual runtime instance across both formats.
const bindings = Symbol.for('module-federation/bridge-services');
const defaults = Symbol.for('module-federation/bridge-service-defaults');
const ingress = Symbol.for('module-federation/bridge-service-ingress');
type ServiceDefaults = Pick<
  BridgeServicePluginOptions,
  'fetch' | 'resolveFetch'
>;
type ServiceRuntime = ModuleFederation & {
  [bindings]?: BridgeServices | (() => BridgeServices);
  [defaults]?: ServiceDefaults;
  [ingress]?: string;
};
export function registerBridgeServices(
  instance: ModuleFederation,
  services: BridgeServices | (() => BridgeServices),
  defaultOptions?: ServiceDefaults,
) {
  Object.defineProperty(instance, bindings, {
    value: services,
    configurable: true,
  });
  Object.defineProperty(instance, defaults, {
    value: defaultOptions,
    configurable: true,
  });
}
export function registerBridgeServiceIngress(
  instance: ModuleFederation,
  path: string,
) {
  if (!path.startsWith('/') || path.startsWith('//') || /[?#\\]/.test(path))
    throw Error('Service ingress must be a same-origin path prefix.');
  Object.defineProperty(instance, ingress, {
    value: path.endsWith('/') ? path : `${path}/`,
    configurable: true,
  });
}
export function getBridgeServiceIngress(
  instance: ModuleFederation,
  id: string,
) {
  const path = (instance as ServiceRuntime)[ingress];
  return path && `${path}${encodeURIComponent(id)}`;
}
export function getDirectBridgeServiceUrl(
  instance: ModuleFederation,
  id: string,
  snapshot?: unknown,
  expose?: string,
): string | undefined {
  let resolvedSnapshot: unknown = snapshot;
  let resolvedExpose = expose;
  if (!resolvedSnapshot || !resolvedExpose) {
    const entry = instance.remoteHandler?.idToRemoteMap?.[id];
    const module = entry?.name
      ? instance.moduleCache?.get(entry.name)
      : undefined;
    if (module && instance.snapshotHandler?.getGlobalRemoteInfo) {
      const { remoteSnapshot } = instance.snapshotHandler.getGlobalRemoteInfo(
        module.remoteInfo,
      );
      resolvedSnapshot ||= remoteSnapshot;
      resolvedExpose ||= entry.expose;
    }
  }
  const candidate = resolvedSnapshot as
    | {
        serviceBaseUrl?: string;
        modules?: Array<{
          moduleName?: string;
          modulePath?: string;
          servicePath?: string;
        }>;
      }
    | undefined;
  if (
    !candidate ||
    !Array.isArray(candidate.modules) ||
    !candidate.serviceBaseUrl ||
    !resolvedExpose
  ) {
    return undefined;
  }
  const normalizedExpose = resolvedExpose.replace(/^\.\//, '');
  const metadata = candidate.modules.find(
    (item) =>
      item.modulePath === resolvedExpose ||
      item.moduleName === normalizedExpose,
  );
  if (
    !metadata ||
    !Object.prototype.hasOwnProperty.call(metadata, 'servicePath') ||
    typeof metadata.servicePath !== 'string'
  ) {
    return undefined;
  }
  return getServiceUrl(candidate.serviceBaseUrl, metadata.servicePath);
}
export function getBridgeService(instance: ModuleFederation, id: string) {
  // Callers resolve policy only after identifying the current Service expose.
  // Registering a nested container must not require its private server context.
  const runtime = instance as ServiceRuntime;
  const source = runtime[bindings];
  const services = typeof source === 'function' ? source() : source;
  const fallbackDefaults = runtime[defaults];
  const remote = instance.options.remotes.find(
    (remote) =>
      id === remote.name ||
      id.startsWith(`${remote.name}/`) ||
      (remote.alias &&
        (id === remote.alias || id.startsWith(`${remote.alias}/`))),
  );
  if (!remote) {
    return {
      ...fallbackDefaults,
      ...services?.['*'],
      ...services?.[id],
      moduleName: id,
    };
  }
  const expose = id.slice(
    (id === remote.name || id.startsWith(`${remote.name}/`)
      ? remote.name
      : remote.alias!
    ).length,
  );
  const canonical = remote.name + expose;
  const alias = (remote.alias || remote.name) + expose;
  const merged = {
    ...fallbackDefaults,
    ...services?.['*'],
    ...services?.[remote.name],
    ...(remote.alias ? services?.[remote.alias] : undefined),
    ...services?.[canonical],
    ...services?.[alias],
    ...services?.[id],
  };
  return {
    ...merged,
    moduleName: alias,
  };
}
export interface BrowserServiceRequest {
  moduleName: string;
  url: string;
  /** Set when `direct: true` authorizes cross-origin requests directly to the Producer's `serviceBaseUrl` origin. */
  direct?: boolean;
  buildVersion?: string;
  timeoutMs?: number;
}

export function resolveBrowserService(
  instance: ModuleFederation | null | undefined,
  id: string,
  options?: {
    directUrl?: string;
    requireIngress?: boolean;
  },
): BrowserServiceRequest | undefined {
  if (!id || !instance || !instance.options?.remotes) return undefined;
  const binding = getBridgeService(instance, id);
  if (binding.direct) {
    const directUrl =
      options?.directUrl ||
      getDirectBridgeServiceUrl(instance, id) ||
      (binding.moduleName !== id
        ? getDirectBridgeServiceUrl(instance, binding.moduleName)
        : undefined);
    if (!directUrl) return undefined;
    return {
      moduleName: binding.moduleName,
      url: directUrl,
      direct: true,
      timeoutMs: binding.timeoutMs,
    };
  }
  const ingressUrl = getBridgeServiceIngress(instance, binding.moduleName);
  if (!ingressUrl) {
    if (options?.requireIngress) {
      throw Error(
        `Service '${id}' requires an ingress binding (or opt into 'direct: true' for pure static CSR hosts with Producer CORS).`,
      );
    }
    return undefined;
  }
  return {
    moduleName: binding.moduleName,
    url: ingressUrl,
    timeoutMs: binding.timeoutMs,
  };
}
