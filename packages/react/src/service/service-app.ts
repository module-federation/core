import { getServiceUrl, type ModuleInfo } from '@module-federation/sdk';
import type { ModuleFederation } from '@module-federation/enhanced/runtime';
import type { ReactRemotePlugin } from '../remote/plugin-types';
import {
  clearPrefetchedBridgeServices,
  createServicePrefetchStore,
  getInstanceServicePrefetchStore,
  prefetchBridgeService,
  receiveBridgeService,
  type ServicePrefetchStore,
} from './browser';
import { loadServiceClient } from './client';
import {
  collectBrowserServicePreloadAssets,
  resolveBrowserService,
  type BrowserBridgeServiceOptions,
  type BrowserServiceRequest,
} from './config';
import type { BridgeServiceClient } from './protocol';

export interface ServiceAppPluginOptions extends BrowserBridgeServiceOptions {
  /** Default request timeout in milliseconds for Service SSR requests. */
  timeoutMs?: number;
  /** Default TTL in milliseconds for unclaimed browser Service prefetches. @default 15000 */
  ttlMs?: number;
}

function normalizeExposeKey(expose: string | undefined): string {
  if (!expose || expose === '.' || expose === './') return '.';
  return expose.replace(/^\.\//, '');
}

function findServiceMetadata(
  snapshot: ModuleInfo | undefined,
  expose: string | undefined,
) {
  if (
    !snapshot ||
    typeof snapshot !== 'object' ||
    !('modules' in snapshot) ||
    !Array.isArray((snapshot as { modules?: unknown }).modules) ||
    !expose
  ) {
    return undefined;
  }
  const target = normalizeExposeKey(expose);
  return (
    snapshot as {
      modules: Array<{
        moduleName?: string;
        modulePath?: string;
        render?: string;
        servicePath?: string;
        assets?: {
          js?: { sync?: string[]; async?: string[] };
          css?: { sync?: string[]; async?: string[] };
        };
      }>;
    }
  ).modules.find(
    (item) =>
      item.modulePath === expose ||
      normalizeExposeKey(item.modulePath) === target ||
      normalizeExposeKey(item.moduleName) === target,
  );
}

/**
 * Pure-memory synchronous Service App plugin for `createReactRemote` and
 * `createReactRemoteFactory`.
 *
 * Provides both synchronous frame-1 streaming SSR/hydration handoff and
 * consume-once Service prefetching backed by a closure-scoped lazy store
 * (zero `globalThis` capability registries, zero extra async chunks, and
 * 0 B bundled when unused).
 */
export function serviceApp(
  options?: ServiceAppPluginOptions,
): ReactRemotePlugin {
  let closureStore: ServicePrefetchStore | undefined;
  let trackedHostStores: WeakSet<ServicePrefetchStore> | undefined;
  let hostStoreRefs: Set<WeakRef<ServicePrefetchStore>> | undefined;
  const resolveStore = (
    instance?: ModuleFederation | null,
  ): ServicePrefetchStore => {
    const hostStore = getInstanceServicePrefetchStore(instance);
    if (hostStore) {
      if (typeof WeakRef === 'function') {
        trackedHostStores ??= new WeakSet();
        if (!trackedHostStores.has(hostStore)) {
          trackedHostStores.add(hostStore);
          hostStoreRefs ??= new Set();
          hostStoreRefs.add(new WeakRef(hostStore));
        }
      }
      return hostStore;
    }
    return (closureStore ??= createServicePrefetchStore());
  };
  const override = options && Object.keys(options).length ? options : undefined;

  return {
    name: 'service-app',

    resolveMount(context) {
      if (
        context.target !== 'browser' ||
        context.protocol !== 'bridge' ||
        context.noSSR
      ) {
        return undefined;
      }
      const metadata = context.metadata;
      if (
        !metadata ||
        !Object.prototype.hasOwnProperty.call(metadata, 'servicePath')
      ) {
        return undefined;
      }
      if (
        typeof location !== 'undefined' &&
        new URLSearchParams(location.search).get('csr')
      ) {
        return undefined;
      }
      const snapshot = context.snapshot;
      const preloadAssets = collectBrowserServicePreloadAssets(
        snapshot,
        metadata,
        {
          injectScript: context.injectScript,
          injectLink: context.injectLink,
        },
      );
      const serviceBaseUrl =
        snapshot && 'serviceBaseUrl' in snapshot
          ? (snapshot as { serviceBaseUrl?: string }).serviceBaseUrl
          : undefined;
      const resolved = resolveBrowserService(context.instance, context.id, {
        directUrl:
          serviceBaseUrl && typeof metadata.servicePath === 'string'
            ? getServiceUrl(serviceBaseUrl, metadata.servicePath)
            : undefined,
        requireIngress: true,
        override,
      });
      return resolved && preloadAssets
        ? { ...resolved, preloadAssets }
        : resolved;
    },

    bridgeMount: {
      receive({ element, instanceId, instance, request, payload }) {
        return receiveBridgeService(
          element,
          instanceId,
          request,
          payload as BrowserServiceRequest,
          resolveStore(instance),
        );
      },
      loadClient({ client, instance }) {
        return loadServiceClient(client as BridgeServiceClient, instance);
      },
    },

    resolveRenderMeta({ instance, moduleName, mountPayload }) {
      const resolved =
        mountPayload ||
        resolveBrowserService(instance, moduleName, { override });
      return resolved ? { service: resolved } : undefined;
    },

    prefetch(context) {
      if (typeof window === 'undefined' || context.noSSR) {
        return undefined;
      }
      const resolvedUrl = context.url || window.location?.href;
      if (resolvedUrl) {
        try {
          if (
            new URL(resolvedUrl, window.location?.href).searchParams.get('csr')
          ) {
            return undefined;
          }
        } catch {
          // ignore malformed URL
        }
      }
      const metadata =
        context.metadata ??
        findServiceMetadata(context.remoteSnapshot, context.expose);
      if (
        !metadata ||
        !Object.prototype.hasOwnProperty.call(metadata, 'servicePath')
      ) {
        return undefined;
      }
      const snapshotObj = context.remoteSnapshot as
        | (ModuleInfo & { serviceBaseUrl?: string })
        | undefined;
      const resolvedService = resolveBrowserService(
        context.instance,
        context.id,
        {
          directUrl:
            snapshotObj?.serviceBaseUrl &&
            typeof metadata.servicePath === 'string'
              ? getServiceUrl(snapshotObj.serviceBaseUrl, metadata.servicePath)
              : undefined,
          override,
        },
      );
      if (!resolvedService) {
        return { handled: true, result: undefined };
      }
      const preloadAssets =
        context.preloadComponentResource !== false
          ? collectBrowserServicePreloadAssets(snapshotObj, metadata)
          : undefined;
      const handle = prefetchBridgeService(
        {
          ...resolvedService,
          ...(options?.ttlMs !== undefined ? { ttlMs: options.ttlMs } : {}),
          ...(preloadAssets ? { preloadAssets } : {}),
          ...(context.signal ? { signal: context.signal } : {}),
          request: {
            url: resolvedUrl || window.location.href,
            ...(context.basename !== undefined
              ? { basename: context.basename }
              : {}),
            ...(context.memoryRoute !== undefined
              ? { memoryRoute: context.memoryRoute }
              : {}),
            ...(context.props !== undefined ? { props: context.props } : {}),
          },
        },
        resolveStore(context.instance),
      );
      return { handled: true, result: handle };
    },

    clearPrefetchCache(reason) {
      if (closureStore) {
        clearPrefetchedBridgeServices(reason, closureStore);
      }
      if (hostStoreRefs) {
        for (const ref of hostStoreRefs) {
          const target = ref.deref();
          if (target) {
            clearPrefetchedBridgeServices(reason, target);
          }
        }
        hostStoreRefs.clear();
        trackedHostStores = undefined;
      }
    },
  };
}
