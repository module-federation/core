import React, {
  Suspense,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  getInstance,
  loadRemote,
  type ModuleFederation,
} from '@module-federation/enhanced/runtime';
import { asError } from './utils';
import type {
  BridgeHostRouterState,
  CreateReactRemote,
  CreateReactRemoteFactoryConfig,
  CreateReactRemoteOptions,
  FactoryCreateReactRemote,
  FactoryCreateReactRemoteOptions,
  FactoryPrefetchOptions,
  FactoryReactRemoteByIdProps,
  FactoryReactRemoteComponent,
  ReactRemoteAutoInject,
  ReactRemoteBoundComponent,
  ReactRemoteComponent,
  ReactRemoteComponentPrefetchOptions,
  ReactRemoteFactoryResult,
  ReactRemoteProps,
  RemoteSource,
  ResolvedReactRemoteAutoInject,
} from './reactRemoteTypes';
export type {
  BridgeHostRouterHookContext,
  BridgeHostRouterState,
  CreateReactRemoteFactoryConfig,
  CreateReactRemoteOptions,
  FactoryCreateReactRemote,
  FactoryCreateReactRemoteOptions,
  FactoryPrefetchOptions,
  FactoryReactRemoteByIdProps,
  FactoryReactRemoteComponent,
  ReactRemoteAutoInject,
  ReactRemoteAutoInjectOptions,
  ReactRemoteBoundComponent,
  ReactRemoteComponentPrefetchOptions,
  ReactRemoteErrorInfo,
  ReactRemoteFactoryResult,
  ReactRemotePlugin,
  ReactRemoteProps,
  ReactRemoteSSRFallbackInfo,
  ResolvedReactRemoteAutoInject,
  SSRFallbackMode,
} from './reactRemoteTypes';
import type { RemoteAppWrapperProps } from './remote/RemoteAppWrapper';
import {
  isBridgeProviderFactory,
  mergeReactRemotePlugins,
  type ReactRemotePlugin,
  type ReactRemoteResolvedPluginMount,
} from './remote/plugin-types';
import {
  ensureGlobalBridgeProvenance,
  getBridgeLoadedRemoteInfo,
  hasBridgeProvenance,
  installBridgeProvenance,
} from './remote/provenance';
import {
  useHostBridgeRouter,
  useResolvedHostRouter,
  type ResolvedHostBridgeRouter,
} from './routing/host-context';
import {
  createBrowserNavigation,
  isBridgeNavigation,
  isDataRouterLike,
  isHostRouterHooksInput,
  isHostRouterInstanceWrapper,
  isTanStackRouterLike,
  type BridgeHostRouterInput,
} from './routing/navigation';
import { normalizeBasename } from './routing/path';
import type { BridgeProviderInstance } from './types';
import { prefetch as runPrefetch } from './prefetch';

type Namespace = Record<string, any> & { [key: symbol]: unknown };
const moduleId = Symbol.for('mf_module_id');

function isValidReactComponentType(value: unknown): boolean {
  if (typeof value === 'function') return true;
  if (!value || typeof value !== 'object') return false;
  const tag = (value as { $$typeof?: symbol }).$$typeof;
  return (
    tag === Symbol.for('react.memo') ||
    tag === Symbol.for('react.forward_ref') ||
    tag === Symbol.for('react.lazy')
  );
}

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

function selectProtocol(
  match: RemoteMatch | undefined,
  id: string,
  hint?: CreateReactRemoteOptions['render'],
  resolvedExport?: unknown,
) {
  const snapshot = match?.remoteSnapshot;
  const expose = match?.expose;
  const metadata =
    snapshot && expose && 'modules' in snapshot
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
  const protocol: 'component' | 'bridge' =
    metadata?.render ||
    hint ||
    (isBridgeProviderFactory(resolvedExport) ? 'bridge' : 'component');
  return {
    protocol,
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
  loadProvider?: RemoteAppWrapperProps['loadProvider'];
  pluginMount?: ReactRemoteResolvedPluginMount;
};
export type RemoteResource<P extends object> = {
  prepare: () => Promise<PreparedRemote<P>>;
};

function resolveCreateReactRemoteOptions<
  Source extends RemoteSource,
  Export extends string,
  Opts extends CreateReactRemoteOptions<Source, Export>,
>(first: Opts | Source, second?: Omit<Opts, 'remote'>): Opts {
  if (typeof first === 'function') {
    return { ...(second as Omit<Opts, 'remote'>), remote: first } as Opts;
  }
  return first;
}

function isOptionNoSSR(options: { ssr?: boolean; noSSR?: boolean }): boolean {
  return Boolean(options.noSSR || options.ssr === false);
}

function resolveDefaultFederationInstance(): ModuleFederation | null {
  return (
    getInstance() ||
    (
      globalThis as {
        __FEDERATION__?: {
          __INSTANCES__?: Array<ModuleFederation>;
        };
      }
    ).__FEDERATION__?.__INSTANCES__?.[0] ||
    null
  );
}

function createBoundPrefetch<P extends object>(
  getOptions: () => CreateReactRemoteOptions,
  factoryPlugins?: readonly ReactRemotePlugin[],
  resolveInstance: () =>
    | ModuleFederation
    | null
    | undefined = resolveDefaultFederationInstance,
) {
  return async function prefetchRemote(
    prefetchOptions: ReactRemoteComponentPrefetchOptions<P> = {},
  ): Promise<unknown> {
    const baseOptions = getOptions();
    const activeInstance =
      prefetchOptions.instance ??
      baseOptions.instance ??
      resolveInstance() ??
      undefined;
    const activePlugins = mergeReactRemotePlugins(
      baseOptions.plugins,
      factoryPlugins,
      activeInstance,
    );
    const isNoSSR =
      prefetchOptions.noSSR !== undefined || prefetchOptions.ssr !== undefined
        ? isOptionNoSSR(prefetchOptions)
        : isOptionNoSSR(baseOptions);
    const basename = prefetchOptions.basename ?? baseOptions.basename;
    const memoryRoute = prefetchOptions.memoryRoute ?? baseOptions.memoryRoute;
    const targetId = prefetchOptions.id ?? baseOptions.id;

    if (targetId && activeInstance) {
      return runPrefetch({
        id: targetId,
        instance: activeInstance,
        url: prefetchOptions.url,
        basename,
        memoryRoute,
        props: prefetchOptions.props as Record<string, unknown> | undefined,
        dataFetchParams: prefetchOptions.dataFetchParams,
        preloadComponentResource: prefetchOptions.preloadComponentResource,
        noSSR: isNoSSR,
        signal: prefetchOptions.signal,
        plugins: activePlugins,
      });
    }

    if (activeInstance) {
      installBridgeProvenance(activeInstance);
    }
    const loadedValue = await baseOptions.remote();
    if (!activeInstance) {
      return loadedValue;
    }
    const exportName = baseOptions.exportName || 'default';
    let source = getBridgeLoadedRemoteInfo(activeInstance, loadedValue);
    if (!source && loadedValue && typeof loadedValue === 'object') {
      source = getBridgeLoadedRemoteInfo(
        activeInstance,
        (loadedValue as Namespace)[exportName],
      );
    }
    const discoveredId =
      source?.id ??
      (loadedValue &&
      (typeof loadedValue === 'object' || typeof loadedValue === 'function')
        ? ((loadedValue as Namespace)[moduleId] as string | undefined)
        : undefined);
    const match = source?.remoteMatchInfo;
    if (
      discoveredId &&
      activePlugins.some((plugin) => Boolean(plugin.prefetch))
    ) {
      const metadata =
        match?.remoteSnapshot &&
        match.expose &&
        'modules' in match.remoteSnapshot
          ? match.remoteSnapshot.modules.find(
              (item) =>
                item.modulePath === match.expose ||
                item.moduleName === match.expose.replace(/^\.\//, ''),
            )
          : undefined;
      for (const plugin of activePlugins) {
        if (!plugin.prefetch) continue;
        const outcome = await plugin.prefetch({
          id: discoveredId,
          instance: activeInstance,
          expose: match?.expose,
          remoteSnapshot: match?.remoteSnapshot,
          metadata,
          url: prefetchOptions.url,
          basename,
          memoryRoute,
          props: prefetchOptions.props as Record<string, unknown> | undefined,
          noSSR: isNoSSR,
          preloadComponentResource: prefetchOptions.preloadComponentResource,
          signal: prefetchOptions.signal,
        });
        if (outcome?.handled) {
          return outcome.result;
        }
      }
    }
    if (discoveredId) {
      return runPrefetch({
        id: discoveredId,
        instance: activeInstance,
        url: prefetchOptions.url,
        basename,
        memoryRoute,
        props: prefetchOptions.props as Record<string, unknown> | undefined,
        dataFetchParams: prefetchOptions.dataFetchParams,
        preloadComponentResource: prefetchOptions.preloadComponentResource,
        noSSR: isNoSSR,
        signal: prefetchOptions.signal,
        plugins: activePlugins,
      });
    }
    return loadedValue;
  };
}

interface InternalHostRouterBinding {
  useHostRouter: NonNullable<CreateReactRemoteFactoryConfig['useHostRouter']>;
  inferBasename: boolean;
  isServer: boolean;
}

const InternalFactoryHostRouterContext =
  /* @__PURE__ */ React.createContext<InternalHostRouterBinding | null>(null);

function BridgeRemoteMount<P extends object>({
  getOptions,
  RemoteApp,
  id,
  instance,
  instanceId,
  loadProvider,
  serverProvider,
  pluginMount,
  loadPluginMount,
  activePlugins,
  businessProps,
  isServer,
}: {
  getOptions: () => CreateReactRemoteOptions;
  RemoteApp: React.ComponentType<RemoteAppWrapperProps>;
  id: string;
  instance: ModuleFederation | undefined;
  instanceId: string | undefined;
  loadProvider: NonNullable<RemoteAppWrapperProps['loadProvider']>;
  serverProvider: BridgeProviderInstance | undefined;
  pluginMount: ReactRemoteResolvedPluginMount | undefined;
  loadPluginMount: RemoteAppWrapperProps['loadPluginMount'];
  activePlugins: readonly ReactRemotePlugin[];
  businessProps: P;
  isServer: boolean;
}) {
  const latestOptions = getOptions();
  const hasMemoryRoute = Boolean(latestOptions.memoryRoute);
  const hostBinding = useContext(InternalFactoryHostRouterContext);
  const rawFactoryHostResult = hostBinding?.useHostRouter({
    explicitBasename: latestOptions.basename,
    inferBasename: hostBinding.inferBasename,
    hasMemoryRoute,
    isServer: hostBinding.isServer,
  });
  const factoryHostState = normalizeHostRouterResult(rawFactoryHostResult);

  const contextHostRouter = useHostBridgeRouter();
  const propHostRouter = useResolvedHostRouter(
    latestOptions.router !== undefined
      ? latestOptions.router
      : factoryHostState?.router,
  );
  const activeHostRouter: ResolvedHostBridgeRouter | null =
    propHostRouter ?? contextHostRouter;

  const browserFallbackNavigationRef = useRef<
    ReturnType<typeof createBrowserNavigation> | undefined
  >(undefined);

  const basename =
    latestOptions.basename !== undefined
      ? normalizeBasename(latestOptions.basename)
      : hasMemoryRoute
        ? undefined
        : factoryHostState?.basename !== undefined
          ? normalizeBasename(factoryHostState.basename)
          : activeHostRouter?.basename;
  const resolvedNavigation = hasMemoryRoute
    ? undefined
    : (latestOptions.navigation ??
      factoryHostState?.navigation ??
      activeHostRouter?.navigation ??
      (!isServer && basename !== undefined
        ? (browserFallbackNavigationRef.current ??= createBrowserNavigation())
        : undefined));
  const navigation = hostBinding
    ? !isServer && basename !== undefined && !hasMemoryRoute
      ? resolvedNavigation
      : latestOptions.navigation
    : resolvedNavigation;

  return (
    <RemoteApp
      key={hostBinding ? basename : undefined}
      loadProvider={loadProvider}
      instance={instance ?? factoryHostState?.instance ?? undefined}
      moduleName={id}
      ssrInstanceId={instanceId}
      ssrProvider={serverProvider}
      pluginMount={pluginMount}
      loadPluginMount={loadPluginMount}
      plugins={activePlugins}
      loading={latestOptions.loading}
      hasFallback={Boolean(latestOptions.fallback)}
      ssrFallback={latestOptions.ssrFallback}
      onSSRFallback={latestOptions.onSSRFallback}
      remoteProps={businessProps as Record<string, unknown>}
      routing={{
        basename,
        memoryRoute: latestOptions.memoryRoute,
        navigation,
      }}
    />
  );
}

function createConsumer<P extends object>(
  getOptions: () => CreateReactRemoteOptions,
  RemoteApp: React.ComponentType<RemoteAppWrapperProps>,
  useEnvironment: UseRemoteEnvironment,
) {
  return function RemoteConsumer(props: P) {
    const options = getOptions();
    const noSSR = isOptionNoSSR(options);
    const instance =
      options.instance || resolveDefaultFederationInstance() || undefined;
    const activePlugins = useMemo(
      () => mergeReactRemotePlugins(options.plugins, undefined, instance),
      [options.plugins, instance],
    );
    const [attempt, setAttempt] = useState(0);
    const retry = useCallback(() => setAttempt((value) => value + 1), []);
    const environment = useEnvironment(getOptions, attempt, instance);
    const { instanceId, serverBridge, ClientOnlyRemote } = environment;

    const resource = useMemo(() => {
      const bridgeComponent =
        (
          id: string,
          loadProvider: NonNullable<RemoteAppWrapperProps['loadProvider']>,
          serverProvider?: BridgeProviderInstance,
          pluginMount?: ReactRemoteResolvedPluginMount,
          loadPluginMount?: RemoteAppWrapperProps['loadPluginMount'],
        ) =>
        (businessProps: P) => (
          <BridgeRemoteMount
            getOptions={getOptions}
            RemoteApp={RemoteApp}
            id={id}
            instance={instance}
            instanceId={instanceId}
            loadProvider={loadProvider}
            serverProvider={serverProvider}
            pluginMount={pluginMount}
            loadPluginMount={loadPluginMount}
            activePlugins={activePlugins}
            businessProps={businessProps}
            isServer={environment.target === 'server'}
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
            const exportName = options.exportName || 'default';
            if (
              !source &&
              provenanceAvailable &&
              value &&
              typeof value === 'object'
            ) {
              // Bundler interop may create another namespace after the factory
              // returns. Identify only the export actually requested here.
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
            const resolvedExport = module[exportName];
            const { protocol, metadata } =
              match && !recovered
                ? selectProtocol(match, id, options.render, resolvedExport)
                : {
                    protocol:
                      options.render ||
                      (isBridgeProviderFactory(resolvedExport)
                        ? 'bridge'
                        : 'component'),
                    metadata: undefined,
                  };
            if (protocol !== 'bridge' && environment.target === 'server')
              environment.skip();

            if (protocol === 'bridge') {
              let pluginMount: ReactRemoteResolvedPluginMount | undefined;
              const currentPlugins = mergeReactRemotePlugins(
                options.plugins,
                undefined,
                instance,
              );
              for (const plugin of currentPlugins) {
                if (!plugin.resolveMount) continue;
                const payload = plugin.resolveMount({
                  id,
                  instance,
                  target: environment.target,
                  protocol,
                  snapshot: match?.remoteSnapshot,
                  metadata,
                  noSSR,
                  injectScript: options.injectScript,
                  injectLink: options.injectLink,
                });
                if (payload !== undefined) {
                  pluginMount = { plugin, payload };
                  break;
                }
              }
              if (options.exportName && options.exportName !== 'default')
                throw new Error(
                  'Bridge exposes use the default provider export.',
                );
              const loadProvider = async () => {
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
                  pluginMount,
                ),
                loadProvider,
                pluginMount,
              };
            }

            // Plain React component: render directly inline with zero extra DOM wrapper,
            // sharing host React Context and starting zero routing listeners.
            if (!isValidReactComponentType(resolvedExport)) {
              throw new Error(
                `Make sure that ${id} has the correct export when export is ${String(
                  exportName,
                )}`,
              );
            }
            return {
              Component: resolvedExport as React.ComponentType<P>,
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
                async () => (await prepare()).pluginMount,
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
      noSSR,
      options.injectScript,
      options.injectLink,
      activePlugins,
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
          {noSSR ? (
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

/** Internal builder injecting browser or server Bridge renderer at the package entry point. */
export function createInternalReactRemoteFactory(
  RemoteApp: React.ComponentType<RemoteAppWrapperProps>,
  useEnvironment: UseRemoteEnvironment,
): CreateReactRemote {
  return function createReactRemote<P extends object = Record<string, unknown>>(
    first: CreateReactRemoteOptions | RemoteSource,
    second?: Omit<CreateReactRemoteOptions, 'remote'>,
  ): ReactRemoteBoundComponent<P> {
    const options = resolveCreateReactRemoteOptions(first, second);
    ensureGlobalBridgeProvenance();
    installBridgeProvenance(options.instance);
    const Component = createConsumer<P>(
      () => options,
      RemoteApp,
      useEnvironment,
    ) as ReactRemoteBoundComponent<P>;
    Component.prefetch = createBoundPrefetch<P>(() => options);
    return Component;
  } as CreateReactRemote;
}

export function createInternalReactRemoteComponentFactory(
  RemoteApp: React.ComponentType<RemoteAppWrapperProps>,
  useEnvironment: UseRemoteEnvironment,
): ReactRemoteComponent {
  return function ReactRemote<P extends object = Record<string, unknown>>({
    props,
    ...options
  }: ReactRemoteProps<P>) {
    const current = useRef(options);
    current.current = options;
    const Component = useMemo(() => {
      ensureGlobalBridgeProvenance();
      installBridgeProvenance(current.current.instance);
      return createConsumer<P>(
        () => current.current,
        RemoteApp,
        useEnvironment,
      );
    }, []);
    return <Component {...(props as P)} />;
  } as ReactRemoteComponent;
}

export function resolveAutoInject(
  autoInject: ReactRemoteAutoInject | undefined,
): ResolvedReactRemoteAutoInject {
  if (autoInject === false) {
    return { instance: false, router: false, ssr: false };
  }
  if (autoInject === undefined || autoInject === true) {
    return { instance: true, router: true, ssr: true };
  }
  return {
    instance: autoInject.instance !== false,
    router: autoInject.router !== false,
    ssr: autoInject.ssr !== false,
  };
}

function normalizeHostRouterResult(
  value: BridgeHostRouterState | BridgeHostRouterInput | null | undefined,
): BridgeHostRouterState | undefined {
  if (!value) return undefined;
  if (
    isBridgeNavigation(value) ||
    isHostRouterHooksInput(value) ||
    isDataRouterLike(value) ||
    isTanStackRouterLike(value)
  ) {
    const extra = value as BridgeHostRouterState & {
      autoInject?: ReactRemoteAutoInject;
    };
    return {
      router: value,
      ...(extra.instance !== undefined ? { instance: extra.instance } : {}),
      ...(extra.basename !== undefined ? { basename: extra.basename } : {}),
      ...(extra.navigation !== undefined
        ? { navigation: extra.navigation }
        : {}),
      ...(extra.autoInject !== undefined
        ? { autoInject: extra.autoInject }
        : {}),
    } as BridgeHostRouterState;
  }
  if (isHostRouterInstanceWrapper(value)) {
    const state = value as BridgeHostRouterState & {
      router: BridgeHostRouterInput;
      splat?: string;
      routerBasename?: string;
    };
    const router =
      state.splat !== undefined || state.routerBasename !== undefined
        ? ({
            router: state.router,
            ...(state.basename !== undefined
              ? { basename: state.basename }
              : {}),
            ...(state.splat !== undefined ? { splat: state.splat } : {}),
            ...(state.routerBasename !== undefined
              ? { routerBasename: state.routerBasename }
              : {}),
          } as BridgeHostRouterInput)
        : state.router;
    return {
      ...state,
      router,
    };
  }
  return value;
}

/**
 * Create meta-framework-bound `createReactRemote`, `ReactRemote`, and `prefetch` APIs.
 *
 * Meta-frameworks (Modern.js, TanStack Start, etc.) only provide a thin
 * `useHostRouter` hook; `autoInject`, `inferBasename`, `memoryRoute` isolation,
 * browser fallback (`createBrowserNavigation()`), plugin sharing, and explicit
 * option precedence are all handled uniformly by `@module-federation/react`.
 */
export function createPublicReactRemoteFactory(
  CoreCreateReactRemote: CreateReactRemote,
  CoreReactRemote: ReactRemoteComponent,
  isServerEntry: boolean,
) {
  return function createReactRemoteFactory(
    config: CreateReactRemoteFactoryConfig = {},
  ): ReactRemoteFactoryResult {
    const BaseCreateReactRemote =
      config.createReactRemote ?? CoreCreateReactRemote;
    const BaseReactRemote = config.ReactRemote ?? CoreReactRemote;
    const defaultInferBasename = config.defaultInferBasename ?? true;
    const factoryPlugins = config.plugins;
    const resolveInstance =
      config.getInstance ?? resolveDefaultFederationInstance;
    const loadRemoteById =
      config.loadRemoteById ??
      ((id: string, active?: ModuleFederation | null) =>
        active ? active.loadRemote(id) : loadRemote(id));

    const combinePlugins = (
      localPlugins?: readonly ReactRemotePlugin[],
    ): readonly ReactRemotePlugin[] | undefined => {
      if (!localPlugins?.length && !factoryPlugins?.length) return undefined;
      if (!localPlugins?.length) return factoryPlugins;
      if (!factoryPlugins?.length) return localPlugins;
      return mergeReactRemotePlugins(localPlugins, factoryPlugins);
    };

    type InternalInput =
      | (ReactRemoteProps & {
          inferBasename?: boolean;
          injectInstance?: boolean;
          injectRouter?: boolean;
        })
      | (FactoryReactRemoteByIdProps & {
          inferBasename?: boolean;
          injectInstance?: boolean;
          injectRouter?: boolean;
        });

    function useResolvedRemoteInput(
      input: InternalInput,
      injectInstance: boolean,
      extraInstance?: ModuleFederation | null,
    ): ReactRemoteProps {
      const id = 'id' in input ? input.id : undefined;
      const rawRemote = 'remote' in input ? input.remote : undefined;
      const hasExplicitInstance = input.instance !== undefined;
      const activeInstance = hasExplicitInstance
        ? input.instance
        : injectInstance
          ? (extraInstance ?? resolveInstance() ?? undefined)
          : undefined;
      const resolvedRemote = useMemo(() => {
        if (rawRemote) return rawRemote;
        if (typeof id === 'string' && id) {
          return () => {
            const active = hasExplicitInstance
              ? input.instance
              : activeInstance ||
                (injectInstance ? (extraInstance ?? resolveInstance()) : null);
            return loadRemoteById(id, active);
          };
        }
        throw new Error(
          'ReactRemote requires either a `remote` loader function or a remote `id`.',
        );
      }, [
        id,
        rawRemote,
        hasExplicitInstance,
        input.instance,
        activeInstance,
        injectInstance,
        extraInstance,
      ]);
      const combinedPlugins = useMemo(
        () => combinePlugins(input.plugins),
        [input.plugins],
      );

      const {
        inferBasename: _infer,
        injectInstance: _injInst,
        injectRouter: _injRouter,
        ...rest
      } = input as InternalInput & { id?: string };

      return {
        ...rest,
        ...(hasExplicitInstance
          ? { instance: input.instance }
          : activeInstance
            ? { instance: activeInstance }
            : {}),
        ...(combinedPlugins ? { plugins: combinedPlugins } : {}),
        remote: resolvedRemote,
      } as ReactRemoteProps;
    }

    function DirectFactoryRemote({
      injectInstance = true,
      injectRouter = false,
      inferBasename = false,
      ...input
    }: InternalInput) {
      const resolved = useResolvedRemoteInput(input, injectInstance);
      const isServer = isServerEntry || typeof window === 'undefined';
      const hostBinding = useMemo<InternalHostRouterBinding | null>(() => {
        if (!injectRouter || !config.useHostRouter) return null;
        return {
          useHostRouter: config.useHostRouter,
          inferBasename,
          isServer,
        };
      }, [injectRouter, inferBasename, isServer]);

      const element = React.createElement(
        BaseReactRemote as React.ComponentType<ReactRemoteProps>,
        resolved,
      );
      return (
        <InternalFactoryHostRouterContext.Provider value={hostBinding}>
          {element}
        </InternalFactoryHostRouterContext.Provider>
      );
    }

    function DirectFactoryRemoteWithRouterInstance({
      injectInstance = true,
      injectRouter = false,
      inferBasename = false,
      ...input
    }: InternalInput) {
      const isServer = isServerEntry || typeof window === 'undefined';
      const rawHostResult = config.useHostRouter!({
        explicitBasename: input.basename,
        inferBasename,
        hasMemoryRoute: Boolean(input.memoryRoute),
        isServer,
      });
      const hostState = normalizeHostRouterResult(rawHostResult);
      const resolved = useResolvedRemoteInput(
        input,
        injectInstance,
        hostState?.instance,
      );
      const hostBinding = useMemo<InternalHostRouterBinding | null>(() => {
        if (!injectRouter || !config.useHostRouter) return null;
        return {
          useHostRouter: config.useHostRouter,
          inferBasename,
          isServer,
        };
      }, [injectRouter, inferBasename, isServer]);

      const element = React.createElement(
        BaseReactRemote as React.ComponentType<ReactRemoteProps>,
        resolved,
      );
      return (
        <InternalFactoryHostRouterContext.Provider value={hostBinding}>
          {element}
        </InternalFactoryHostRouterContext.Provider>
      );
    }

    function FactoryRemoteDispatcher(props: InternalInput) {
      const { injectInstance = true } = props;
      const hasExplicitInstance = props.instance !== undefined;
      const staticInstance = hasExplicitInstance
        ? props.instance
        : injectInstance
          ? (resolveInstance() ?? null)
          : null;
      if (
        injectInstance &&
        !hasExplicitInstance &&
        !staticInstance &&
        config.useHostRouter
      ) {
        return <DirectFactoryRemoteWithRouterInstance {...props} />;
      }
      return <DirectFactoryRemote {...props} />;
    }

    const FactoryReactRemote = function FactoryReactRemote(
      input: ReactRemoteProps | FactoryReactRemoteByIdProps,
    ) {
      return (
        <FactoryRemoteDispatcher
          {...input}
          injectInstance
          injectRouter={Boolean(config.useHostRouter)}
          inferBasename={false}
        />
      );
    } as FactoryReactRemoteComponent;

    const createReactRemote = function createReactRemote(
      first: FactoryCreateReactRemoteOptions | RemoteSource,
      second?: Omit<FactoryCreateReactRemoteOptions, 'remote'>,
    ) {
      const options = resolveCreateReactRemoteOptions(first, second);
      const { autoInject, ssr, ...rest } = options;
      const inject = resolveAutoInject(autoInject);
      const combinedPlugins = combinePlugins(rest.plugins);
      const coreOptions: CreateReactRemoteOptions = {
        ...rest,
        ...(combinedPlugins ? { plugins: combinedPlugins } : {}),
        ...(rest.noSSR === undefined && ssr !== undefined
          ? { noSSR: !ssr }
          : {}),
      };
      if (!inject.instance && !inject.router && !inject.ssr) {
        return BaseCreateReactRemote(coreOptions);
      }
      const BoundComponent = function FactoryCreatedReactRemote(
        props: Record<string, unknown>,
      ) {
        const isServer = isServerEntry || typeof window === 'undefined';
        const enableHostRouter = Boolean(
          config.useHostRouter && inject.router && (!isServer || inject.ssr),
        );
        return (
          <FactoryRemoteDispatcher
            {...(coreOptions as ReactRemoteProps)}
            props={props}
            injectInstance={inject.instance}
            injectRouter={enableHostRouter}
            inferBasename={defaultInferBasename}
          />
        );
      } as ReactRemoteBoundComponent<Record<string, unknown>>;
      BoundComponent.prefetch = createBoundPrefetch(
        () => coreOptions,
        factoryPlugins,
        inject.instance ? resolveInstance : () => undefined,
      );
      return BoundComponent;
    } as FactoryCreateReactRemote;

    const factoryPrefetch = (
      prefetchOptions: FactoryPrefetchOptions,
    ): Promise<unknown> => {
      const activeInstance =
        prefetchOptions.instance !== undefined
          ? prefetchOptions.instance
          : (resolveInstance() ?? undefined);
      const plugins = mergeReactRemotePlugins(
        prefetchOptions.plugins,
        factoryPlugins,
        activeInstance,
      );
      return runPrefetch({
        id: prefetchOptions.id,
        instance: activeInstance,
        url: prefetchOptions.url,
        basename: prefetchOptions.basename,
        memoryRoute: prefetchOptions.memoryRoute,
        props: prefetchOptions.props,
        dataFetchParams: prefetchOptions.dataFetchParams,
        preloadComponentResource: prefetchOptions.preloadComponentResource,
        ssr: prefetchOptions.ssr,
        noSSR: prefetchOptions.noSSR,
        signal: prefetchOptions.signal,
        plugins,
      });
    };

    return {
      createReactRemote,
      ReactRemote: FactoryReactRemote,
      prefetch: factoryPrefetch,
    };
  };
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
