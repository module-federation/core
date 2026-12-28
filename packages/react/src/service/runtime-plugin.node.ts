import type {
  ModuleFederation,
  ModuleFederationRuntimePlugin,
} from '@module-federation/enhanced/runtime';
import type { BridgeProviderInstance } from '../types';
import { getServiceUrl } from '@module-federation/sdk';
import { installBridgeProvenance } from '../remote/provenance';
import {
  getBridgeService,
  registerBridgeServices,
  type BridgeServicePluginOptions,
  type BridgeServices,
} from './config';
import { overrideBridgeServiceOrigin } from './service-origin';
import { selectBridgeServiceForwardHeaders } from './forward-headers';
import { fetchBridgeService } from './fetch';

function isPolicyKey(key: string): boolean {
  return (
    key === 'timeoutMs' ||
    key === 'direct' ||
    key === 'forwardHeaders' ||
    key === 'allowForwardHeaders' ||
    key === 'serviceOrigin' ||
    key === 'serviceHeaders' ||
    key === 'fetch' ||
    key === 'resolveFetch'
  );
}

function isPluginOptionKey(key: string): boolean {
  return key === 'services' || key === 'fetch' || key === 'resolveFetch';
}

function isPolicyObject(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const entries = Object.entries(value as Record<string, unknown>);
  if (!entries.length) return false;
  return entries.every(([key, item]) => {
    if (!isPolicyKey(key)) return false;
    if (key === 'timeoutMs') return typeof item === 'number';
    if (key === 'direct') return typeof item === 'boolean';
    if (key === 'forwardHeaders' || key === 'allowForwardHeaders')
      return Array.isArray(item);
    if (key === 'serviceOrigin') return typeof item === 'string';
    if (key === 'serviceHeaders')
      return Boolean(item && typeof item === 'object' && !Array.isArray(item));
    if (key === 'fetch' || key === 'resolveFetch')
      return typeof item === 'function';
    return false;
  });
}

function normalizePluginOptions(
  input: BridgeServices | (() => BridgeServices) | BridgeServicePluginOptions,
): {
  services: BridgeServices | (() => BridgeServices);
  defaults?: Pick<BridgeServicePluginOptions, 'fetch' | 'resolveFetch'>;
} {
  if (typeof input === 'function') return { services: input };
  if (!input || typeof input !== 'object') return { services: {} };
  const record = input as Record<string, unknown>;
  const keys = Object.keys(record);
  const isOptions =
    keys.length > 0 &&
    keys.every((key) => isPluginOptionKey(key)) &&
    (typeof record.fetch === 'function' ||
      typeof record.resolveFetch === 'function' ||
      typeof record.services === 'function' ||
      (record.services !== undefined &&
        typeof record.services === 'object' &&
        !isPolicyObject(record.services)));
  if (!isOptions) return { services: input as BridgeServices };
  const opts = input as BridgeServicePluginOptions;
  return {
    services: opts.services ?? {},
    defaults:
      opts.fetch || opts.resolveFetch
        ? {
            ...(opts.fetch ? { fetch: opts.fetch } : {}),
            ...(opts.resolveFetch ? { resolveFetch: opts.resolveFetch } : {}),
          }
        : undefined,
  };
}

/** Only module descriptions are shared. Every render owns a new HTTP session. */
export default function bridgeServicePlugin(
  servicesOrOptions:
    | BridgeServices
    | (() => BridgeServices)
    | BridgeServicePluginOptions = {},
): ModuleFederationRuntimePlugin {
  const { services, defaults } = normalizePluginOptions(servicesOrOptions);
  type CachedServiceModule = { default: () => BridgeProviderInstance };
  const hostModules = new WeakMap<
    ModuleFederation,
    Map<string, CachedServiceModule>
  >();
  let fallbackModules: Map<string, CachedServiceModule> | undefined;
  const getModulesMap = (origin?: ModuleFederation) => {
    if (!origin) {
      return (fallbackModules ??= new Map<string, CachedServiceModule>());
    }
    let map = hostModules.get(origin);
    if (!map) {
      map = new Map<string, CachedServiceModule>();
      hostModules.set(origin, map);
    }
    return map;
  };
  const fnIds = new WeakMap<(...args: any[]) => any, number>();
  let nextFnId = 1;
  const getFnId = (fn: (...args: any[]) => any) => {
    let id = fnIds.get(fn);
    if (!id) {
      id = nextFnId++;
      fnIds.set(fn, id);
    }
    return id;
  };
  const checkSharing = (
    options: Parameters<
      NonNullable<ModuleFederationRuntimePlugin['init']>
    >[0]['options'],
  ) => {
    if (
      options.shareStrategy !== 'loaded-first' ||
      Object.values(options.shared).some((entries) =>
        entries.some((shared) => shared.strategy === 'version-first'),
      )
    )
      throw Error(
        'Service App requires loaded-first sharing. version-first eagerly loads Node containers before expose selection.',
      );
  };
  return {
    name: 'bridge-service',
    init(args) {
      if (args?.origin) {
        installBridgeProvenance(args.origin);
        registerBridgeServices(args.origin, services, defaults);
      }
      return args;
    },
    apply(instance) {
      installBridgeProvenance(instance);
      registerBridgeServices(instance, services, defaults);
    },
    afterResolve(match) {
      const snapshot = match.remoteSnapshot;
      // Shared discovery resolves a whole remote before calling getEntry. A
      // mixed remote containing any Service cannot participate in version-first.
      if (
        snapshot &&
        'modules' in snapshot &&
        Array.isArray(snapshot.modules) &&
        snapshot.modules.some((item) =>
          Object.prototype.hasOwnProperty.call(item, 'servicePath'),
        )
      )
        checkSharing(match.options);
      return match;
    },
    beforeLoadRemote(match) {
      const { remoteSnapshot: snapshot, expose, origin, id } = match;
      const metadata =
        snapshot && 'modules' in snapshot && Array.isArray(snapshot.modules)
          ? snapshot.modules.find(
              (item) =>
                item.modulePath === expose ||
                item.moduleName === expose.replace(/^\.\//, ''),
            )
          : undefined;
      if (
        !metadata ||
        !Object.prototype.hasOwnProperty.call(metadata, 'servicePath')
      )
        return;
      checkSharing(origin.options);
      if (metadata.render !== 'bridge')
        throw Error(
          `Service '${id}' must declare the Bridge rendering protocol.`,
        );
      const binding = getBridgeService(origin, id);
      const declaredUrl = getServiceUrl(
        snapshot && 'serviceBaseUrl' in snapshot
          ? snapshot.serviceBaseUrl
          : undefined,
        metadata.servicePath!,
      );
      const url = overrideBridgeServiceOrigin(
        declaredUrl,
        binding.serviceOrigin,
      );
      const requestedHeaders = [
        ...(snapshot &&
        'serviceForwardHeaders' in snapshot &&
        Array.isArray(snapshot.serviceForwardHeaders)
          ? snapshot.serviceForwardHeaders
          : []),
        ...(binding.forwardHeaders ?? []),
      ];
      const key = JSON.stringify(
        [
          match.remote.name,
          expose,
          match.remoteInfo.entry,
          url,
          binding,
          requestedHeaders,
        ],
        (_k, value) =>
          typeof value === 'function' ? `__fn_${getFnId(value)}` : value,
      );
      const modules = getModulesMap(origin);
      let module = modules.get(key);
      if (!module) {
        module = {
          default: () => ({
            render() {
              throw Error('A Service SSR provider cannot render into a DOM.');
            },
            destroy() {},
            async renderStream(info) {
              const headers = selectBridgeServiceForwardHeaders(
                new Headers(info.headers),
                requestedHeaders,
                binding.allowForwardHeaders,
              );
              const requestInfo = {
                ...info,
                moduleName: binding.moduleName,
                headers,
              };
              const resolvedFetch =
                (await binding.resolveFetch?.({
                  id,
                  remoteName: match.remote.name,
                  expose,
                  url,
                  request: requestInfo,
                })) ?? binding.fetch;
              return fetchBridgeService(requestInfo, {
                ...binding,
                headers,
                url,
                ...(resolvedFetch ? { fetch: resolvedFetch } : {}),
              });
            },
          }),
        };
        // Match a compiled ESM namespace so static MF default imports select
        // the provider rather than the namespace object itself.
        Object.defineProperty(module, '__esModule', { value: true });
        modules.set(key, module);
      }
      return { factory: () => module };
    },
  };
}
