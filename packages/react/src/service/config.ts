import type { ModuleFederation } from '@module-federation/enhanced/runtime';
import {
  getResourceUrl,
  getServiceUrl,
  type ModuleInfo,
} from '@module-federation/sdk';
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
  /** Fetch credentials mode (for example `'include'` for cross-origin cookie authentication in browser direct mode). */
  credentials?: RequestCredentials;
  /** Transport HTTP headers attached to browser Service requests. */
  headers?: Record<string, string>;
  /** Business request headers allowed to reach application loaders. */
  forwardHeaders?: string[];
  /** Exact credential headers explicitly approved by the consumer server. */
  allowForwardHeaders?: string[];
  /** Override the Service deployment origin on the consumer server. */
  serviceOrigin?: string;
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
export type BrowserBridgeServicePolicy = Pick<
  BridgeServicePolicy,
  'timeoutMs' | 'direct' | 'credentials' | 'headers' | 'fetch'
>;
export type BrowserBridgeServices = Record<string, BrowserBridgeServicePolicy>;
export interface BrowserBridgeServiceOptions {
  /** A same-origin path prefix. The resolved module ID is appended as one segment. Optional when `direct: true` is used. */
  ingressPath?: string | false;
  /** Default all browser Service requests to direct cross-origin Producer endpoints (requires Producer CORS). @default false */
  direct?: boolean;
  /** Default Fetch credentials mode (for example `'include'` for cross-origin cookie auth) across browser Service requests. */
  credentials?: RequestCredentials;
  /** Default HTTP transport headers attached to browser Service requests. */
  headers?: Record<string, string>;
  /** Default custom Fetch implementation across browser Service requests. */
  fetch?: typeof fetch;
  services?: BrowserBridgeServices;
}
// ESM and CJS runtime plugins can coexist in one bundler compilation. Bind
// request configuration to the actual runtime instance across both formats.
const bindings = Symbol.for('module-federation/bridge-services');
const defaults = Symbol.for('module-federation/bridge-service-defaults');
const ingress = Symbol.for('module-federation/bridge-service-ingress');
type ServiceDefaults = Pick<
  BridgeServicePolicy,
  'direct' | 'timeoutMs' | 'credentials' | 'headers' | 'fetch' | 'resolveFetch'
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
function mergeHeaderRecords(
  ...layers: Array<Record<string, string> | undefined>
): Record<string, string> | undefined {
  let merged: Record<string, string> | undefined;
  let canonicalKeys: Map<string, string> | undefined;
  for (const layer of layers) {
    if (!layer) continue;
    merged ||= {};
    canonicalKeys ||= new Map();
    for (const [key, value] of Object.entries(layer)) {
      const lower = key.toLowerCase();
      const previousKey = canonicalKeys.get(lower);
      if (previousKey !== undefined && previousKey !== key) {
        delete merged[previousKey];
      }
      canonicalKeys.set(lower, key);
      merged[key] = value;
    }
  }
  return merged;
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
  return resolveBridgeServiceBinding(services, id, remote, fallbackDefaults);
}

function mergePolicyLayers(
  ...layers: Array<BridgeServicePolicy | undefined>
): BridgeServicePolicy {
  const merged: Record<string, unknown> = {};
  for (const layer of layers) {
    if (!layer) continue;
    for (const [key, value] of Object.entries(layer)) {
      if (value !== undefined) {
        merged[key] = value;
      }
    }
  }
  return merged as BridgeServicePolicy;
}

export function resolveBridgeServiceBinding(
  services: BridgeServices | undefined,
  id: string,
  remote?: { name: string; alias?: string },
  fallbackDefaults?: BridgeServicePolicy,
) {
  if (!remote) {
    const mergedHeaders = mergeHeaderRecords(
      fallbackDefaults?.headers,
      services?.['*']?.headers,
      services?.[id]?.headers,
    );
    const mergedServiceHeaders = mergeHeaderRecords(
      services?.['*']?.serviceHeaders,
      services?.[id]?.serviceHeaders,
    );
    return {
      ...mergePolicyLayers(fallbackDefaults, services?.['*'], services?.[id]),
      ...(mergedHeaders !== undefined ? { headers: mergedHeaders } : {}),
      ...(mergedServiceHeaders !== undefined
        ? { serviceHeaders: mergedServiceHeaders }
        : {}),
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
  const mergedHeaders = mergeHeaderRecords(
    fallbackDefaults?.headers,
    services?.['*']?.headers,
    services?.[remote.name]?.headers,
    remote.alias ? services?.[remote.alias]?.headers : undefined,
    services?.[canonical]?.headers,
    services?.[alias]?.headers,
    services?.[id]?.headers,
  );
  const mergedServiceHeaders = mergeHeaderRecords(
    services?.['*']?.serviceHeaders,
    services?.[remote.name]?.serviceHeaders,
    remote.alias ? services?.[remote.alias]?.serviceHeaders : undefined,
    services?.[canonical]?.serviceHeaders,
    services?.[alias]?.serviceHeaders,
    services?.[id]?.serviceHeaders,
  );
  const merged = {
    ...mergePolicyLayers(
      fallbackDefaults,
      services?.['*'],
      services?.[remote.name],
      remote.alias ? services?.[remote.alias] : undefined,
      services?.[canonical],
      services?.[alias],
      services?.[id],
    ),
    ...(mergedHeaders !== undefined ? { headers: mergedHeaders } : {}),
    ...(mergedServiceHeaders !== undefined
      ? { serviceHeaders: mergedServiceHeaders }
      : {}),
  };
  return {
    ...merged,
    moduleName: alias,
  };
}
export interface BrowserServicePreloadAssets {
  scripts?: string[];
  moduleScripts?: string[];
  styles?: string[];
}

function canResolveSnapshotAssetUrl(
  snapshot: ModuleInfo,
  asset: string,
): boolean {
  if (/^(?:https?:)?\/\//i.test(asset)) return true;
  if ('getPublicPath' in snapshot && Boolean(snapshot.getPublicPath))
    return true;
  if ('publicPath' in snapshot && typeof snapshot.publicPath === 'string') {
    if (snapshot.publicPath !== '' && snapshot.publicPath !== 'auto')
      return true;
  }
  if (
    'version' in snapshot &&
    typeof snapshot.version === 'string' &&
    /^(?:https?:)?\/\//i.test(snapshot.version)
  ) {
    return true;
  }
  if (
    'remoteEntry' in snapshot &&
    typeof snapshot.remoteEntry === 'string' &&
    /^(?:https?:)?\/\//i.test(snapshot.remoteEntry)
  ) {
    return true;
  }
  return false;
}

export function collectBrowserServicePreloadAssets(
  snapshot: ModuleInfo | undefined,
  metadata:
    | {
        assets?: {
          js?: { sync?: string[] };
          css?: { sync?: string[] };
        };
      }
    | undefined,
  options: { injectScript?: boolean; injectLink?: boolean } = {},
): BrowserServicePreloadAssets | undefined {
  if (!snapshot) return undefined;
  const browserSnapshot =
    'ssrPublicPath' in snapshot
      ? { ...snapshot, ssrPublicPath: undefined }
      : snapshot;
  const scripts: string[] = [];
  const moduleScripts: string[] = [];
  const styles: string[] = [];
  if (options.injectScript !== false) {
    if (
      'remoteEntry' in browserSnapshot &&
      typeof browserSnapshot.remoteEntry === 'string' &&
      browserSnapshot.remoteEntry &&
      canResolveSnapshotAssetUrl(browserSnapshot, browserSnapshot.remoteEntry)
    ) {
      const entryUrl = getResourceUrl(
        browserSnapshot,
        browserSnapshot.remoteEntry,
      );
      if (entryUrl) {
        if (browserSnapshot.remoteEntryType === 'module')
          moduleScripts.push(entryUrl);
        else scripts.push(entryUrl);
      }
    }
    for (const asset of metadata?.assets?.js?.sync || []) {
      if (!canResolveSnapshotAssetUrl(browserSnapshot, asset)) continue;
      const url = getResourceUrl(browserSnapshot, asset);
      if (url && !scripts.includes(url)) scripts.push(url);
    }
  }
  if (options.injectLink !== false) {
    for (const asset of metadata?.assets?.css?.sync || []) {
      if (!canResolveSnapshotAssetUrl(browserSnapshot, asset)) continue;
      const url = getResourceUrl(browserSnapshot, asset);
      if (url && !styles.includes(url)) styles.push(url);
    }
  }
  if (!scripts.length && !moduleScripts.length && !styles.length) {
    return undefined;
  }
  return {
    ...(scripts.length ? { scripts } : {}),
    ...(moduleScripts.length ? { moduleScripts } : {}),
    ...(styles.length ? { styles } : {}),
  };
}
export interface BrowserServiceRequest {
  moduleName: string;
  url: string;
  /** Set when `direct: true` authorizes cross-origin requests directly to the Producer's `serviceBaseUrl` origin. */
  direct?: boolean;
  buildVersion?: string;
  timeoutMs?: number;
  credentials?: RequestCredentials;
  headers?: Record<string, string>;
  fetch?: typeof fetch;
  /** Optional non-blocking browser preload hints kicked off in parallel with the Service POST request. */
  preloadAssets?: BrowserServicePreloadAssets;
}

export function resolveBrowserService(
  instance: ModuleFederation | null | undefined,
  id: string,
  options?: {
    directUrl?: string;
    requireIngress?: boolean;
    override?: BrowserBridgeServiceOptions & { timeoutMs?: number };
  },
): BrowserServiceRequest | undefined {
  if (!id) return undefined;
  const override = options?.override;
  const hasInstanceRemotes = Boolean(instance && instance.options?.remotes);
  if (!hasInstanceRemotes && !override) return undefined;

  const instanceBinding = hasInstanceRemotes
    ? getBridgeService(instance!, id)
    : undefined;
  const matchedRemote = hasInstanceRemotes
    ? instance!.options.remotes.find(
        (remote) =>
          id === remote.name ||
          id.startsWith(`${remote.name}/`) ||
          (remote.alias &&
            (id === remote.alias || id.startsWith(`${remote.alias}/`))),
      )
    : undefined;
  const overrideDefaults = override
    ? {
        ...(override.direct !== undefined ? { direct: override.direct } : {}),
        ...(override.timeoutMs !== undefined
          ? { timeoutMs: override.timeoutMs }
          : {}),
        ...(override.credentials !== undefined
          ? { credentials: override.credentials }
          : {}),
        ...(override.headers !== undefined
          ? { headers: override.headers }
          : {}),
        ...(override.fetch !== undefined ? { fetch: override.fetch } : {}),
      }
    : undefined;
  const overrideBinding = override
    ? resolveBridgeServiceBinding(
        override.services,
        id,
        matchedRemote,
        overrideDefaults,
      )
    : undefined;

  const mergedHeaders = mergeHeaderRecords(
    instanceBinding?.headers,
    overrideBinding?.headers,
  );
  const binding = {
    ...(instanceBinding || {}),
    ...(overrideBinding || {}),
    ...(mergedHeaders !== undefined ? { headers: mergedHeaders } : {}),
    moduleName:
      instanceBinding?.moduleName || overrideBinding?.moduleName || id,
  };
  const transportExtras = {
    ...(binding.credentials !== undefined
      ? { credentials: binding.credentials }
      : {}),
    ...(binding.headers !== undefined ? { headers: binding.headers } : {}),
    ...(binding.fetch !== undefined ? { fetch: binding.fetch } : {}),
  };
  if (binding.direct) {
    const directUrl =
      options?.directUrl ||
      (instance ? getDirectBridgeServiceUrl(instance, id) : undefined) ||
      (instance && binding.moduleName !== id
        ? getDirectBridgeServiceUrl(instance, binding.moduleName)
        : undefined);
    if (!directUrl) return undefined;
    return {
      moduleName: binding.moduleName,
      url: directUrl,
      direct: true,
      timeoutMs: binding.timeoutMs,
      ...transportExtras,
    };
  }
  const overrideIngressPrefix =
    typeof override?.ingressPath === 'string' && override.ingressPath
      ? override.ingressPath
      : undefined;
  if (overrideIngressPrefix) {
    if (
      !overrideIngressPrefix.startsWith('/') ||
      overrideIngressPrefix.startsWith('//') ||
      /[?#\\]/.test(overrideIngressPrefix)
    ) {
      throw Error('Service ingress must be a same-origin path prefix.');
    }
  }
  const ingressUrl = overrideIngressPrefix
    ? `${overrideIngressPrefix.endsWith('/') ? overrideIngressPrefix : `${overrideIngressPrefix}/`}${encodeURIComponent(binding.moduleName)}`
    : override?.ingressPath === false
      ? undefined
      : instance
        ? getBridgeServiceIngress(instance, binding.moduleName)
        : undefined;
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
    ...transportExtras,
  };
}
