import type {
  ModuleFederation,
  ModuleFederationRuntimePlugin,
} from '@module-federation/enhanced/runtime';
import {
  getResourceUrl,
  isStaticResourcesEqual,
  loadScript,
  type Manifest,
  type ModuleInfo,
} from '@module-federation/sdk';
import { installBridgeProvenance } from '../remote/provenance';
import { attachReactRemotePlugin } from '../remote/plugin-types';
import { loadServiceClient } from './client';
import {
  registerBridgeServices,
  registerBridgeServiceIngress,
  type BrowserBridgeServiceOptions,
} from './config';
import { serviceApp } from './service-app';

function normalizeExposeKey(expose: string | undefined): string {
  if (!expose || expose === '.' || expose === './') return '.';
  return expose.replace(/^\.\//, '');
}

function hasServicePath(item: unknown): item is {
  moduleName?: string;
  modulePath?: string;
  render?: string;
  servicePath?: string;
} {
  return Boolean(
    item &&
    typeof item === 'object' &&
    Object.prototype.hasOwnProperty.call(item, 'servicePath'),
  );
}

function findSnapshotModule(snapshot: unknown, expose: string) {
  if (
    !snapshot ||
    typeof snapshot !== 'object' ||
    !('modules' in snapshot) ||
    !Array.isArray((snapshot as { modules?: unknown }).modules)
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
          css?: { sync?: string[]; async?: string[] };
          js?: { sync?: string[]; async?: string[] };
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

function canResolveSnapshotAssetUrl(
  snapshot: ModuleInfo,
  asset: string,
): boolean {
  if (/^(?:https?:)?\/\//i.test(asset)) return true;
  if ('getPublicPath' in snapshot && Boolean(snapshot.getPublicPath))
    return true;
  if (
    'publicPath' in snapshot &&
    typeof snapshot.publicPath === 'string' &&
    snapshot.publicPath !== '' &&
    snapshot.publicPath !== 'auto'
  ) {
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

function ensureServiceClientStylesheets(
  snapshot: ModuleInfo,
  expose: string,
): void {
  if (typeof document === 'undefined' || !document.head) return;
  const metadata = findSnapshotModule(snapshot, expose);
  const syncCss = metadata?.assets?.css?.sync;
  if (!syncCss?.length) return;
  const browserSnapshot =
    'ssrPublicPath' in snapshot
      ? { ...snapshot, ssrPublicPath: undefined }
      : snapshot;
  const rawNonce =
    document.querySelector<HTMLScriptElement>('script[nonce]')?.nonce;
  const nonce = rawNonce && rawNonce !== 'undefined' ? rawNonce : undefined;
  const existingLinks = Array.from(
    document.querySelectorAll<HTMLLinkElement>('link[href]'),
  );
  for (const asset of syncCss) {
    if (!asset || !canResolveSnapshotAssetUrl(browserSnapshot, asset)) continue;
    const resolved = getResourceUrl(browserSnapshot, asset);
    if (!resolved) continue;
    let url: string;
    try {
      url = new URL(resolved, document.baseURI).href;
    } catch {
      continue;
    }
    const exists = existingLinks.some((link) => {
      const rel = link.rel.toLowerCase().split(/\s+/);
      const media = link.media.trim().toLowerCase();
      const type = link.type.trim().toLowerCase().split(';', 1)[0].trim();
      return (
        rel.indexOf('stylesheet') !== -1 &&
        rel.indexOf('alternate') === -1 &&
        !link.disabled &&
        !link.hasAttribute('disabled') &&
        (!media || media === 'all') &&
        (!type || type === 'text/css') &&
        (link.href === url || isStaticResourcesEqual(link.href, url))
      );
    });
    if (exists) continue;
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = url;
    if (nonce) link.nonce = nonce;
    document.head.appendChild(link);
    existingLinks.push(link);
  }
}

function enrichSnapshotFromManifest(
  remoteSnapshot: ModuleInfo,
  manifestJson?: Manifest,
): ModuleInfo {
  if (!manifestJson || !remoteSnapshot || typeof remoteSnapshot !== 'object') {
    return remoteSnapshot;
  }
  let patched: ModuleInfo & { serviceBaseUrl?: string } = remoteSnapshot;
  let cloned = false;
  const ensureClone = () => {
    if (!cloned) {
      patched = { ...remoteSnapshot };
      cloned = true;
    }
    return patched;
  };
  const serviceBaseUrl = manifestJson.metaData?.serviceBaseUrl;
  if (
    serviceBaseUrl !== undefined &&
    !('serviceBaseUrl' in remoteSnapshot && remoteSnapshot.serviceBaseUrl)
  ) {
    ensureClone().serviceBaseUrl = serviceBaseUrl;
  }
  if (
    Array.isArray(manifestJson.exposes) &&
    'modules' in patched &&
    Array.isArray(patched.modules)
  ) {
    let modulesChanged = false;
    const nextModules = patched.modules.map((mod) => {
      const target = normalizeExposeKey(mod.modulePath || mod.moduleName);
      const expose = manifestJson.exposes.find(
        (item) =>
          normalizeExposeKey(item.path) === target ||
          normalizeExposeKey(item.name) === target,
      );
      if (!expose) return mod;
      const missingServicePath =
        Object.prototype.hasOwnProperty.call(expose, 'servicePath') &&
        !Object.prototype.hasOwnProperty.call(mod, 'servicePath');
      const missingRender =
        expose.render !== undefined && mod.render === undefined;
      if (!missingServicePath && !missingRender) return mod;
      modulesChanged = true;
      return {
        ...mod,
        ...(missingRender ? { render: expose.render } : {}),
        ...(missingServicePath ? { servicePath: expose.servicePath } : {}),
      };
    });
    if (modulesChanged) {
      (ensureClone() as { modules: typeof nextModules }).modules = nextModules;
    }
  }
  return patched;
}

function createServiceLazyModule(
  name: string,
  expose: string,
  snapshot: ModuleInfo,
  origin: ModuleFederation,
) {
  // Discover Service identity without evaluating a stale client application.
  // CSR-only mounts and SSR->CSR fallbacks use this lazy client loader.
  const clientExpose = expose === './' ? '.' : expose;
  const module = {
    default: async () => {
      if (
        !snapshot ||
        !('remoteEntry' in snapshot) ||
        typeof snapshot.remoteEntry !== 'string' ||
        !snapshot.remoteEntry
      ) {
        throw new Error(
          `Service App '${name}' cannot load CSR client without a resolved remoteEntry in its snapshot.`,
        );
      }
      const selected = await loadServiceClient(
        {
          name,
          expose: clientExpose,
          snapshot,
        },
        origin,
      );
      try {
        ensureServiceClientStylesheets(snapshot, clientExpose);
        const provider = selected.factory();
        const destroy = provider.destroy.bind(provider);
        provider.destroy = async (info) => {
          try {
            await destroy(info);
          } finally {
            selected.release();
          }
        };
        return provider;
      } catch (error) {
        selected.release();
        throw error;
      }
    },
  };
  const normalizedExpose = normalizeExposeKey(expose);
  const moduleIdValue =
    normalizedExpose === '.' ? name : `${name}/${normalizedExpose}`;
  Object.defineProperty(module, '__esModule', { value: true });
  Object.defineProperty(module, Symbol.for('mf_module_id'), {
    value: moduleIdValue,
    enumerable: false,
    configurable: true,
  });
  return module;
}

export default function bridgeServicePlugin(
  options: BrowserBridgeServiceOptions = {},
): ModuleFederationRuntimePlugin {
  let configuredInstances: WeakSet<ModuleFederation> | undefined;
  const setupInstance = (instance: ModuleFederation) => {
    configuredInstances ??= new WeakSet<ModuleFederation>();
    if (configuredInstances.has(instance)) return;
    configuredInstances.add(instance);
    installBridgeProvenance(instance);
    const configuredServices = options.services || {};
    const defaultOptions = {
      ...(options.direct ? { direct: true } : {}),
      ...(options.credentials !== undefined
        ? { credentials: options.credentials }
        : {}),
      ...(options.headers !== undefined ? { headers: options.headers } : {}),
      ...(options.fetch !== undefined ? { fetch: options.fetch } : {}),
    };
    registerBridgeServices(
      instance,
      configuredServices,
      Object.keys(defaultOptions).length ? defaultOptions : undefined,
    );
    if (typeof options.ingressPath === 'string' && options.ingressPath) {
      registerBridgeServiceIngress(instance, options.ingressPath);
    }
    attachReactRemotePlugin(instance, serviceApp(options));
  };
  const loadRemoteSnapshot: ModuleFederationRuntimePlugin['loadRemoteSnapshot'] =
    (args) => {
      const enriched = enrichSnapshotFromManifest(
        args.remoteSnapshot,
        args.manifestJson,
      );
      return enriched === args.remoteSnapshot
        ? args
        : { ...args, remoteSnapshot: enriched };
    };
  const generatePreloadAssets = (async ({ preloadOptions, remoteSnapshot }) => {
    if (
      !('modules' in remoteSnapshot) ||
      !Array.isArray(remoteSnapshot.modules) ||
      !remoteSnapshot.modules.length
    )
      return;
    const exposes = preloadOptions.preloadConfig.exposes;
    const allRequestedAreServices = exposes?.length
      ? exposes.every((expose) =>
          hasServicePath(findSnapshotModule(remoteSnapshot, expose)),
        )
      : remoteSnapshot.modules.every(hasServicePath);
    if (allRequestedAreServices)
      return { cssAssets: [], jsAssetsWithoutEntry: [], entryAssets: [] };
  }) as ModuleFederationRuntimePlugin['generatePreloadAssets'];

  return {
    name: 'bridge-service',
    init(args) {
      if (args?.origin) {
        setupInstance(args.origin);
      }
      return args;
    },
    loadRemoteSnapshot,
    generatePreloadAssets,
    beforeLoadRemote(match) {
      const snapshot = match.remoteSnapshot;
      const metadata = findSnapshotModule(snapshot, match.expose);
      if (!hasServicePath(metadata)) return;
      const module = createServiceLazyModule(
        match.remote.name,
        match.expose,
        snapshot!,
        match.origin,
      );
      return { factory: () => module };
    },
    apply(instance) {
      setupInstance(instance);
      const hasBeforeLoadRemote =
        typeof instance.remoteHandler?.hooks?.lifecycle?.beforeLoadRemote
          ?.on === 'function';
      if (
        hasBeforeLoadRemote ||
        typeof instance.remoteHandler?.hooks?.lifecycle?.loadEntry?.on !==
          'function'
      ) {
        return;
      }
      // Older MF 2.x / Vmok Host runtimes do not have `beforeLoadRemote`.
      // Intercept Service exposes via `loadEntry` / `getModuleFactory` so
      // `loadRemote(id)` resolves immediately from manifest metadata without
      // downloading `remoteEntry.js` or sync JS/CSS chunks ahead of Service POST.
      const resolvedSnapshots = new Map<string, ModuleInfo>();
      const pendingExposes = new Map<string, string>();
      const applyLoadRemoteSnapshot: ModuleFederationRuntimePlugin['loadRemoteSnapshot'] =
        (args) => {
          const enriched = enrichSnapshotFromManifest(
            args.remoteSnapshot,
            args.manifestJson,
          );
          if (args.moduleInfo?.name && enriched) {
            resolvedSnapshots.set(args.moduleInfo.name, enriched);
          }
          return enriched === args.remoteSnapshot
            ? args
            : { ...args, remoteSnapshot: enriched };
        };
      const lookupSnapshot = (remoteInfo: {
        name: string;
        version?: string;
        entry?: string;
      }): ModuleInfo | undefined =>
        resolvedSnapshots.get(remoteInfo.name) ||
        (instance.snapshotHandler?.getGlobalRemoteInfo?.(remoteInfo as any)
          ?.remoteSnapshot as ModuleInfo | undefined);

      return {
        loadRemoteSnapshot: applyLoadRemoteSnapshot,
        generatePreloadAssets,
        afterResolve(match) {
          if (match.remote?.name) {
            if (match.remoteSnapshot) {
              resolvedSnapshots.set(match.remote.name, match.remoteSnapshot);
            }
            if (match.expose) {
              pendingExposes.set(match.remote.name, match.expose);
            }
          }
          return match;
        },
        async loadEntry({ remoteInfo }) {
          const snapshot = lookupSnapshot(remoteInfo);
          if (
            !snapshot ||
            !('modules' in snapshot) ||
            !Array.isArray(snapshot.modules) ||
            !snapshot.modules.length ||
            !snapshot.modules.some(hasServicePath)
          ) {
            return;
          }
          const requestedExpose = pendingExposes.get(remoteInfo.name);
          if (
            requestedExpose &&
            !hasServicePath(findSnapshotModule(snapshot, requestedExpose))
          ) {
            // Current request targets a non-Service expose on a mixed remote:
            // let MF 2.x load the real remoteEntry natively.
            return;
          }
          let savedInitArgs: unknown[] | undefined;
          let realContainerPromise: Promise<any> | undefined;
          const loadRealContainer = () => {
            if (!realContainerPromise) {
              realContainerPromise = (async () => {
                const key = remoteInfo.entryGlobalName || remoteInfo.name;
                let container = (globalThis as Record<string, any>)[key];
                if (!container) {
                  await loadScript(remoteInfo.entry, {
                    attrs: {},
                    createScriptHook(url, attrs) {
                      return instance.loaderHook?.lifecycle?.createScript?.emit(
                        {
                          url,
                          attrs,
                          remoteInfo,
                        },
                      ) as any;
                    },
                  });
                  container = (globalThis as Record<string, any>)[key];
                }
                if (!container) {
                  throw new Error(
                    `Remote entry '${remoteInfo.entry}' did not publish ${key}`,
                  );
                }
                if (savedInitArgs && typeof container.init === 'function') {
                  await container.init(...savedInitArgs);
                }
                return container;
              })().catch((error) => {
                realContainerPromise = undefined;
                throw error;
              });
            }
            return realContainerPromise;
          };
          return {
            init(...args: unknown[]) {
              savedInitArgs = args;
            },
            async get(expose: string) {
              const currentSnapshot = lookupSnapshot(remoteInfo) || snapshot;
              const metadata = findSnapshotModule(currentSnapshot, expose);
              if (hasServicePath(metadata)) {
                const module = createServiceLazyModule(
                  remoteInfo.name,
                  expose,
                  currentSnapshot,
                  instance,
                );
                return () => module;
              }
              const realContainer = await loadRealContainer();
              return realContainer.get(expose);
            },
          } as any;
        },
        getModuleFactory({ expose, moduleInfo }) {
          const snapshot = lookupSnapshot(moduleInfo);
          const metadata = findSnapshotModule(snapshot, expose);
          if (!snapshot || !hasServicePath(metadata)) return;
          const module = createServiceLazyModule(
            moduleInfo.name,
            expose,
            snapshot,
            instance,
          );
          return () => module;
        },
      };
    },
  };
}
