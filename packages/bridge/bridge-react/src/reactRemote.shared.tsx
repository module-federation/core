import {
  resolveBrowserService,
  type BrowserServicePreloadAssets,
  type BrowserServiceRequest,
} from './service/config';
import {
  getResourceUrl,
  getServiceUrl,
  type ModuleInfo,
} from '@module-federation/sdk';
import React, { Suspense, useCallback, useMemo, useRef, useState } from 'react';
import {
  getInstance,
  type ModuleFederation,
} from '@module-federation/enhanced/runtime';
import { asError } from './utils';
import type {
  CreateReactRemoteOptions,
  ReactRemoteProps,
  CreateReactRemote,
  ReactRemoteComponent,
} from './reactRemoteTypes';
export type {
  CreateReactRemoteOptions,
  ReactRemoteProps,
  ReactRemoteErrorInfo,
  ReactRemoteSSRFallbackInfo,
  SSRFallbackMode,
} from './reactRemoteTypes';
import type { RemoteAppWrapperProps } from './remote/RemoteAppWrapper';
import { createLazyComponentResource } from './lazy/createLazyComponent';
import { autoFetchDataPlugin } from './lazy';
import { initializeRemoteDataFetch } from './lazy/data-fetch/runtime-plugin';
import {
  ensureGlobalBridgeProvenance,
  getBridgeLoadedRemoteInfo,
  hasBridgeProvenance,
  installBridgeProvenance,
} from './remote/provenance';
import type { BridgeProviderInstance } from './types';

ensureGlobalBridgeProvenance();

type Namespace = Record<string, any> & { [key: symbol]: unknown };
const configured = new WeakSet<ModuleFederation>();
const moduleId = Symbol.for('mf_module_id');

function namespace(
  value: unknown,
  id?: string,
  individualExport = false,
): Namespace {
  if (!value || (typeof value !== 'object' && typeof value !== 'function'))
    throw new Error('A React remote must return an MF module namespace.');
  if (
    individualExport ||
    (typeof value === 'function' && !('default' in value)) ||
    ('$$typeof' in value && !('default' in value))
  ) {
    return Object.defineProperty({ default: value }, moduleId, { value: id });
  }
  if (!id || (value as Namespace)[moduleId] === id) return value as Namespace;
  const descriptors = Object.getOwnPropertyDescriptors(value);
  delete (descriptors as Record<symbol, unknown>)[moduleId];
  // Keep raw loadRemote exports unchanged, including frozen namespaces.
  return Object.defineProperty(
    Object.create(Object.getPrototypeOf(value), descriptors),
    moduleId,
    { value: id },
  );
}

export type RemoteMatch = Awaited<
  ReturnType<ModuleFederation['remoteHandler']['getRemoteModuleAndOptions']>
>['remoteMatchInfo'];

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

function collectBrowserServicePreloadAssets(
  snapshot: ModuleInfo | undefined,
  metadata:
    | {
        assets?: {
          js?: { sync?: string[] };
          css?: { sync?: string[] };
        };
      }
    | undefined,
  options: Pick<CreateReactRemoteOptions, 'injectScript' | 'injectLink'>,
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

function selectProtocol(
  match: RemoteMatch,
  id: string,
  hint?: CreateReactRemoteOptions['render'],
) {
  const { remoteSnapshot: snapshot, expose } = match;
  const metadata =
    snapshot && 'modules' in snapshot
      ? snapshot.modules.find(
          (item) =>
            item.modulePath === expose ||
            item.moduleName === expose.replace(/^\.\//, ''),
        )
      : undefined;
  const service =
    metadata && Object.prototype.hasOwnProperty.call(metadata, 'servicePath');
  if (service && metadata.render !== 'bridge')
    throw new Error(
      `Service App '${id}' requires the Bridge rendering protocol.`,
    );
  if (
    metadata?.render &&
    metadata.render !== 'bridge' &&
    metadata.render !== 'component'
  ) {
    throw new Error(
      `Remote '${id}' declares an unsupported rendering protocol.`,
    );
  }
  if (metadata?.render && hint && metadata.render !== hint) {
    throw new Error(
      `Remote '${id}' render hint conflicts with its manifest protocol.`,
    );
  }
  return {
    protocol: metadata?.render || hint || 'component',
    metadata,
  };
}

class RemoteBoundary extends React.Component<
  {
    children: React.ReactNode;
    fallback?: CreateReactRemoteOptions['fallback'];
    retry: () => void;
    resource: unknown;
  },
  { error?: Error; resource?: unknown }
> {
  state: { error?: Error; resource?: unknown } = {};
  static getDerivedStateFromProps(
    props: { resource: unknown },
    state: { resource?: unknown },
  ) {
    return props.resource !== state.resource
      ? { resource: props.resource, error: undefined }
      : null;
  }
  static getDerivedStateFromError(error: unknown) {
    return { error: asError(error) };
  }
  render() {
    if (this.state.error) {
      if (!this.props.fallback) throw this.state.error;
      return this.props.fallback({
        error: this.state.error,
        retry: this.props.retry,
      });
    }
    return this.props.children;
  }
}

export type PreparedRemote<P extends object> = {
  Component: React.ComponentType<P>;
  loadClient?: () => Promise<React.ComponentType<P>>;
  loadProvider?: RemoteAppWrapperProps['loadProvider'];
  service?: BrowserServiceRequest;
};
export type RemoteResource<P extends object> = {
  prepare: () => Promise<PreparedRemote<P>>;
};

function createConsumer<P extends object>(
  getOptions: () => CreateReactRemoteOptions,
  RemoteApp: React.ComponentType<RemoteAppWrapperProps>,
  useEnvironment: UseRemoteEnvironment,
) {
  return function RemoteConsumer(props: P) {
    const options = getOptions();
    const instance =
      options.instance ||
      getInstance() ||
      (
        globalThis as {
          __FEDERATION__?: { __INSTANCES__?: ModuleFederation[] };
        }
      ).__FEDERATION__?.__INSTANCES__?.[0];
    const [attempt, setAttempt] = useState(0);
    const retry = useCallback(() => setAttempt((value) => value + 1), []);
    const paramsKey = JSON.stringify(options.dataFetchParams);
    const environment = useEnvironment(getOptions, attempt, instance);
    const { instanceId, serverBridge, ClientOnlyRemote } = environment;
    const resource = useMemo(() => {
      const bridgeComponent =
        (
          id: string,
          loadProvider: NonNullable<RemoteAppWrapperProps['loadProvider']>,
          serverProvider?: BridgeProviderInstance,
          service?: BrowserServiceRequest,
          loadService?: RemoteAppWrapperProps['loadService'],
        ) =>
        (businessProps: P) => (
          <RemoteApp
            loadProvider={loadProvider}
            instance={instance}
            moduleName={id}
            ssrInstanceId={instanceId}
            ssrProvider={serverProvider}
            service={service}
            loadService={loadService}
            loading={getOptions().loading}
            hasFallback={Boolean(getOptions().fallback)}
            ssrFallback={getOptions().ssrFallback}
            onSSRFallback={getOptions().onSSRFallback}
            remoteProps={businessProps as Record<string, unknown>}
            routing={{
              basename: getOptions().basename,
              memoryRoute: getOptions().memoryRoute,
              navigation: getOptions().navigation,
            }}
          />
        );
      let prepared: Promise<PreparedRemote<P>> | undefined;
      const prepare = (): Promise<PreparedRemote<P>> =>
        (prepared ||= (() => {
          const work = (async (): Promise<PreparedRemote<P>> => {
            if (!instance)
              throw new Error(
                'An initialized MF runtime instance is required.',
              );
            installBridgeProvenance(instance);
            if (!configured.has(instance)) {
              instance.registerPlugins([autoFetchDataPlugin()]);
              configured.add(instance);
            }
            let id: string;
            let module: Namespace;
            let match: RemoteMatch | undefined;
            let recovered = false;
            // The loader executes the module before protocol discovery. SSR
            // reserves this work before it starts, including late Bridge jobs.
            const value = await options.remote();
            const provenanceAvailable = hasBridgeProvenance(instance);
            let source = getBridgeLoadedRemoteInfo(instance, value);
            let selectedNamespace: Namespace | undefined;
            if (
              !source &&
              provenanceAvailable &&
              value &&
              typeof value === 'object'
            ) {
              // Bundler interop may create another namespace after the factory
              // returns. Identify only the export actually requested here.
              const exportName = options.exportName || 'default';
              const selected = (value as Namespace)[exportName];
              source = getBridgeLoadedRemoteInfo(instance, selected);
              if (source) selectedNamespace = { [exportName]: selected };
            }
            if (source) {
              id = source.id;
              module = namespace(
                selectedNamespace || value,
                id,
                !selectedNamespace && !source.isModule,
              );
              recovered = source.recovered;
              match = source.remoteMatchInfo;
            } else {
              // Older runtimes only identify module namespaces. Never guess
              // the source of a default export or another runtime's object.
              module = namespace(value);
              const identity = !provenanceAvailable && module[moduleId];
              if (typeof identity !== 'string')
                throw new Error(
                  'The remote loader returned no MF module identity for this runtime instance. Load the value with the same updated runtime instance.',
                );
              id = identity;
              match = (
                await instance.remoteHandler.getRemoteModuleAndOptions({ id })
              ).remoteMatchInfo;
            }
            const { protocol, metadata } =
              match && !recovered
                ? selectProtocol(match, id, options.render)
                : {
                    protocol: options.render || 'component',
                    metadata: undefined,
                  };
            if (protocol !== 'bridge' && environment.target === 'server')
              environment.skip();
            if (recovered && protocol === 'component') {
              // A runtime fallback has no successful remote registry entry,
              // data loader or remote asset metadata to hydrate.
              return {
                Component: module[
                  options.exportName || 'default'
                ] as React.ComponentType<P>,
              };
            }
            const load = () => Promise.resolve(module);
            if (protocol === 'bridge') {
              let service: BrowserServiceRequest | undefined;
              if (
                environment.target === 'browser' &&
                metadata &&
                Object.prototype.hasOwnProperty.call(metadata, 'servicePath') &&
                !options.noSSR &&
                !new URLSearchParams(location.search).get('csr')
              ) {
                const snapshot = match?.remoteSnapshot;
                const preloadAssets = collectBrowserServicePreloadAssets(
                  snapshot,
                  metadata,
                  options,
                );
                const resolved = resolveBrowserService(instance, id, {
                  directUrl: getServiceUrl(
                    snapshot && 'serviceBaseUrl' in snapshot
                      ? snapshot.serviceBaseUrl
                      : undefined,
                    metadata.servicePath!,
                  ),
                  requireIngress: true,
                });
                service =
                  resolved && preloadAssets
                    ? { ...resolved, preloadAssets }
                    : resolved;
              }
              if (options.exportName && options.exportName !== 'default')
                throw new Error(
                  'Bridge exposes use the default provider export.',
                );
              const loadProvider = async () => {
                const module = await load();
                if (typeof module.default !== 'function')
                  throw new Error(
                    `Bridge '${id}' must have a default provider export.`,
                  );
                return module.default;
              };
              const serverProvider =
                environment.target === 'server'
                  ? await environment.prepareBridge(id, loadProvider, match)
                  : undefined;
              return {
                Component: bridgeComponent(
                  id,
                  loadProvider,
                  serverProvider,
                  service,
                ),
                loadProvider,
                service,
              };
            }
            const resolvedRemoteInfo = match?.remoteInfo && {
              ...match.remoteInfo,
              snapshot: match.remoteSnapshot,
              expose: match.expose,
            };
            if (match?.remoteInfo) {
              initializeRemoteDataFetch({
                id,
                moduleInfo: match.remoteInfo,
                remoteSnapshot: match.remoteSnapshot,
                host: instance,
              });
            }
            const lazy = createLazyComponentResource({
              resolvedRemoteInfo,
              cacheDataForMount: true,
              loader: load,
              instance,
              export: options.exportName || 'default',
              loading: options.loading ?? null,
              fallback: ({ error }: { error: Error }) => {
                // React error boundaries do not catch during server rendering.
                // Keep the lazy data/loader fallback in the server response.
                const fallback = getOptions().fallback;
                if (environment.target === 'server' && fallback) {
                  return fallback({ error: asError(error), retry });
                }
                throw error;
              },
              noSSR: options.noSSR,
              dataFetchParams: options.dataFetchParams,
              injectScript: options.injectScript,
              injectLink: options.injectLink,
              delayLoading: options.delayLoading,
            });
            return {
              Component: lazy.Component as React.ComponentType<P>,
              loadClient: async () => {
                const loaded = await lazy.loadClient();
                return (businessProps: P) => (
                  <loaded.Component {...businessProps} mfData={loaded.data} />
                );
              },
            };
          })();
          return (
            environment.target === 'server' ? environment.wait(work) : work
          ).catch((error) => {
            if (environment.target === 'server') environment.fail(error);
            const fallback = getOptions().fallback;
            if (environment.target === 'server' && fallback) {
              return {
                Component: () => fallback({ error: asError(error), retry }),
              };
            }
            throw error;
          });
        })());
      return {
        prepare,
        // The server has already selected Bridge for this container. Hydrate
        // its Host wrapper immediately, so parent updates cannot abandon an
        // unresolved classification Suspense boundary and discard remote DOM.
        Hydrate:
          serverBridge?.remote === options.remote && attempt === 0
            ? bridgeComponent(
                serverBridge.moduleName,
                async () => {
                  const selected = await prepare();
                  if (!selected.loadProvider)
                    throw new Error(
                      'The hydrated remote must retain its Bridge rendering protocol.',
                    );
                  return selected.loadProvider();
                },
                undefined,
                undefined,
                async () => (await prepare()).service,
              )
            : undefined,
        Lazy: React.lazy(async () => ({
          default: (await prepare()).Component,
        })),
      };
    }, [
      instance,
      options.remote,
      options.render,
      options.exportName,
      options.noSSR,
      options.injectScript,
      options.injectLink,
      paramsKey,
      attempt,
      environment,
      instanceId,
      serverBridge,
    ]);
    return (
      <RemoteBoundary
        key={attempt}
        resource={resource}
        fallback={options.fallback}
        retry={retry}
      >
        <Suspense fallback={options.loading ?? null}>
          {options.noSSR ? (
            <ClientOnlyRemote
              resource={resource}
              loading={options.loading ?? null}
              delayLoading={options.delayLoading}
              remoteProps={props}
            />
          ) : environment.target === 'browser' ? (
            <environment.BrowserRemote
              resource={resource}
              loading={options.loading ?? null}
              delayLoading={options.delayLoading}
              remoteProps={props}
            />
          ) : (
            React.createElement(
              resource.Lazy,
              props as React.Attributes &
                React.ComponentProps<typeof resource.Lazy>,
            )
          )}
        </Suspense>
      </RemoteBoundary>
    );
  };
}

/** Inject the existing router-aware or router-free Bridge renderer at the entry point. */
export function createReactRemoteFactory(
  RemoteApp: React.ComponentType<RemoteAppWrapperProps>,
  useEnvironment: UseRemoteEnvironment,
): CreateReactRemote {
  return function createReactRemote<P extends object = Record<string, unknown>>(
    options: CreateReactRemoteOptions,
  ): React.ComponentType<P> {
    ensureGlobalBridgeProvenance();
    installBridgeProvenance(options.instance);
    return createConsumer<P>(() => options, RemoteApp, useEnvironment);
  } as CreateReactRemote;
}

export function createReactRemoteComponentFactory(
  RemoteApp: React.ComponentType<RemoteAppWrapperProps>,
  useEnvironment: UseRemoteEnvironment,
): ReactRemoteComponent {
  return function ReactRemote<P extends object = Record<string, unknown>>({
    props,
    ...options
  }: ReactRemoteProps<P>) {
    const current = useRef(options);
    current.current = options;
    const Component = useMemo(
      () => createConsumer<P>(() => current.current, RemoteApp, useEnvironment),
      [],
    );
    return <Component {...(props as P)} />;
  } as ReactRemoteComponent;
}

interface BrowserEnvironment {
  target: 'browser';
  BrowserRemote: React.ComponentType<any>;
  instanceId?: string;
  serverBridge?: {
    moduleName: string;
    remote: CreateReactRemoteOptions['remote'];
  };
  ClientOnlyRemote: React.ComponentType<any>;
}
interface ServerEnvironment {
  target: 'server';
  instanceId: string;
  serverBridge?: never;
  ClientOnlyRemote: React.ComponentType<any>;
  skip: () => void;
  fail: (error: unknown) => void;
  wait: <T>(promise: Promise<T>) => Promise<T>;
  prepareBridge: (
    id: string,
    loadProvider: NonNullable<RemoteAppWrapperProps['loadProvider']>,
    match?: RemoteMatch,
  ) => Promise<BridgeProviderInstance | undefined>;
}
export type RemoteEnvironment = BrowserEnvironment | ServerEnvironment;
export type UseRemoteEnvironment = (
  getOptions: () => CreateReactRemoteOptions,
  attempt: number,
  instance: ModuleFederation | null | undefined,
) => RemoteEnvironment;
