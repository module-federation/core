import {
  helpers,
  type ModuleFederation,
  type ModuleFederationRuntimePlugin,
} from '@module-federation/enhanced/runtime';
import type { ModuleInfo } from '@module-federation/sdk';
import {
  mergeReactRemotePlugins,
  type ReactRemotePlugin,
} from './remote/plugin-types';
import type { BridgeSSRRequest } from './types';

export type PrefetchOptions = {
  id: string;
  instance: ModuleFederation | null | undefined;
  dataFetchParams?: Record<string, unknown>;
  /**
   * Preload target expose sync JS & CSS assets in parallel.
   * @default true
   */
  preloadComponentResource?: boolean;
  /**
   * Target navigation URL forwarded to `fetchData(params, ctx)` as `ctx.url`
   * (and to Service App plugins when active).
   * Defaults to `window.location.href` when omitted.
   */
  url?: string;
  /**
   * Host mount basename prefix (e.g. `'/shop'`) forwarded to `fetchData(params, ctx)`
   * and to Service App plugins so the stream claim key matches `<ReactRemote />`.
   */
  basename?: string;
  /** Optional business props forwarded to Service App plugins (must match `<ReactRemote props={...} />`). */
  props?: Record<string, unknown>;
  /** Optional memory route configuration forwarded to Service App plugins. */
  memoryRoute?: BridgeSSRRequest['memoryRoute'];
  /** Explicit SSR toggle (`false` skips Service SSR prefetch). */
  ssr?: boolean;
  /** Legacy alias for `ssr: false`. */
  noSSR?: boolean;
  /** Optional AbortSignal forwarded to Service App plugins. */
  signal?: AbortSignal;
  /** Optional pure-memory plugins (e.g. `[serviceApp()]`). */
  plugins?: readonly ReactRemotePlugin[];
};

function normalizeExposeKey(expose: string): string {
  if (!expose || expose === '.' || expose === './') return '.';
  return expose.startsWith('./') ? expose : `./${expose.replace(/^\/+/, '')}`;
}

function getCandidateDataExposes(expose: string, isBrowser: boolean): string[] {
  const normalized = normalizeExposeKey(expose);
  const serverExpose = normalized === '.' ? './data' : `${normalized}.data`;
  const clientExpose = `${serverExpose}.client`;
  return isBrowser ? [clientExpose, serverExpose] : [serverExpose];
}

function inspectSnapshotForDataExpose(
  remoteSnapshot: unknown,
  expose: string,
  isBrowser: boolean,
): {
  hasModuleList: boolean;
  target?: Record<string, any>;
  dataExpose?: string;
} {
  if (
    !remoteSnapshot ||
    typeof remoteSnapshot !== 'object' ||
    !('modules' in remoteSnapshot) ||
    !Array.isArray((remoteSnapshot as { modules?: unknown }).modules)
  ) {
    return { hasModuleList: false };
  }
  const modules = (remoteSnapshot as { modules: Array<Record<string, any>> })
    .modules;
  const normalized = normalizeExposeKey(expose);
  const target = modules.find(
    (m) =>
      normalizeExposeKey(String(m?.modulePath || m?.moduleName || '')) ===
      normalized,
  );
  const candidates = getCandidateDataExposes(expose, isBrowser);
  for (const candidate of candidates) {
    const matched = modules.find(
      (m) =>
        normalizeExposeKey(String(m?.modulePath || m?.moduleName || '')) ===
        candidate,
    );
    if (matched) {
      return { hasModuleList: true, target, dataExpose: candidate };
    }
  }
  return { hasModuleList: true, target };
}

export async function prefetch(options: PrefetchOptions): Promise<unknown> {
  const { instance, id, dataFetchParams } = options;
  const preloadComponentResource = options.preloadComponentResource !== false;

  if (!id || !instance) {
    return undefined;
  }
  const matchedRemoteInfo = helpers.utils.matchRemoteWithNameAndExpose(
    instance.options.remotes,
    id,
  );
  if (!matchedRemoteInfo) {
    return undefined;
  }
  const { remote, expose } = matchedRemoteInfo;
  const { remoteSnapshot, globalSnapshot } =
    await instance.snapshotHandler.loadRemoteSnapshotInfo({
      moduleInfo: remote,
      id,
    });

  const isBrowser = typeof window !== 'undefined';
  const resolvedUrl =
    options.url ||
    (isBrowser && window.location?.href ? window.location.href : undefined);
  const snapshotMatch = inspectSnapshotForDataExpose(
    remoteSnapshot,
    expose,
    isBrowser,
  );
  const isNoSSR = Boolean(options.noSSR || options.ssr === false);

  const activePlugins = mergeReactRemotePlugins(
    options.plugins,
    undefined,
    instance,
  );
  for (const plugin of activePlugins) {
    if (!plugin.prefetch) continue;
    const outcome = await plugin.prefetch({
      id,
      instance,
      remote,
      expose,
      remoteSnapshot: remoteSnapshot as ModuleInfo | undefined,
      globalSnapshot,
      metadata: snapshotMatch.target,
      url: resolvedUrl,
      basename: options.basename,
      memoryRoute: options.memoryRoute,
      props: options.props,
      noSSR: isNoSSR,
      preloadComponentResource,
      signal: options.signal,
    });
    if (outcome?.handled) {
      return outcome.result;
    }
  }

  if (preloadComponentResource) {
    const remoteInfo = helpers.utils.getRemoteInfo(remote);
    Promise.resolve(
      instance.remoteHandler.hooks.lifecycle.generatePreloadAssets.emit({
        origin: instance,
        preloadOptions: {
          remote,
          preloadConfig: {
            nameOrAlias: remote.name,
            exposes: [expose],
          },
        },
        remote,
        remoteInfo,
        globalSnapshot,
        remoteSnapshot,
      }),
    ).then((assets) => {
      if (assets) {
        helpers.utils.preloadAssets(remoteInfo, instance, assets);
      }
    });
  }

  const prefetchContext = {
    isPrefetch: true as const,
    ...(resolvedUrl ? { url: resolvedUrl } : {}),
    ...(options.basename !== undefined ? { basename: options.basename } : {}),
  };

  // Fast path: load remoteEntry via `module.getEntry()` WITHOUT calling `init(shareScope)`
  // and invoke `<expose>.data(.client)` (`defineDataLoader`) directly.
  const remoteHandler = instance.remoteHandler as unknown as
    | {
        getRemoteModuleAndOptions?: (opts: { id: string }) => Promise<{
          module: {
            getEntry: (expose?: string) => Promise<{
              get?: (expose: string) => unknown;
            }>;
          };
        }>;
      }
    | undefined;

  if (typeof remoteHandler?.getRemoteModuleAndOptions === 'function') {
    if (!snapshotMatch.hasModuleList || snapshotMatch.dataExpose) {
      const candidates = snapshotMatch.dataExpose
        ? [snapshotMatch.dataExpose]
        : getCandidateDataExposes(expose, isBrowser);
      try {
        const { module } = await remoteHandler.getRemoteModuleAndOptions({
          id,
        });
        const remoteEntryExports = await module.getEntry(candidates[0]);
        if (
          remoteEntryExports &&
          typeof remoteEntryExports.get === 'function'
        ) {
          for (const dataExpose of candidates) {
            try {
              const factory = await remoteEntryExports.get(dataExpose);
              const mod = (
                typeof factory === 'function' ? await factory() : factory
              ) as { fetchData?: (...args: any[]) => unknown } | undefined;
              if (mod && typeof mod.fetchData === 'function') {
                const callParams = dataFetchParams
                  ? { ...dataFetchParams }
                  : undefined;
                const dataPromise = Promise.resolve().then(() =>
                  mod.fetchData!(callParams, prefetchContext),
                );
                dataPromise.catch(() => {});
                return dataPromise;
              }
            } catch {
              // try next candidate expose
            }
          }
        }
      } catch {
        // ignore if getEntry is unavailable
      }
    }
  }

  return undefined;
}

declare module '@module-federation/enhanced/runtime' {
  interface ModuleFederation {
    prefetch(
      options: Omit<PrefetchOptions, 'instance'>,
    ): ReturnType<typeof prefetch>;
  }
}

/**
 * Lightweight, React-free runtime plugin that attaches `instance.prefetch()`
 * without pulling in React or Service runtime dependencies.
 */
export function prefetchPlugin(): ModuleFederationRuntimePlugin {
  return {
    name: 'prefetch-plugin',
    apply(instance: ModuleFederation) {
      instance.prefetch = (options) =>
        prefetch({
          instance,
          ...options,
        });
    },
  };
}

export default prefetchPlugin;
