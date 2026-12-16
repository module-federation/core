import { createHooks } from './utils/hooks/createHooks';
import {
  isBrowserEnvValue,
  type CreateLinkHookReturnDom,
  type CreateScriptHookReturn,
  type GlobalModuleInfo,
  type ModuleInfo,
} from '@module-federation/sdk/core';
import {
  Options,
  PreloadRemoteArgs,
  RemoteEntryExports,
  Remote,
  Shared,
  ShareInfos,
  UserOptions,
  RemoteInfo,
  ShareScopeMap,
  InitScope,
  RemoteEntryInitOptions,
  CallFrom,
  ResourceLoadContext,
  LoadShareExtraOptions,
  SharedLoadContext,
  ResolvedCapabilities,
  Platform,
} from './type';
import {
  registerPlugins,
  unregisterPlugins,
  getRemoteEntry,
  error,
} from './utils';
import {
  getShortErrorMsg,
  RUNTIME_010,
  runtimeDescMap,
} from '@module-federation/error-codes';
import type { Module, RemoteModuleFactory } from './module';
import {
  AsyncHook,
  AsyncWaterfallHook,
  PluginSystem,
  SyncHook,
  SyncWaterfallHook,
} from './utils/hooks';
import type { ModuleFederation } from './index';
import type { RemoteHandler } from './remote';
import type { SharedHandler } from './shared';
import type { SnapshotHandler } from './plugins/snapshot/SnapshotHandler';
import { DEFAULT_SCOPE } from './constant';

type BridgeHookContext = object;
type BridgeHookResult = {
  context: BridgeHookContext;
  result?: unknown;
};
export class FederationCore {
  options: Options;
  hooks = new PluginSystem(
    createHooks({
      beforeInit: SyncWaterfallHook<{
        userOptions: UserOptions;
        options: Options;
        origin: ModuleFederation;
        /**
         * @deprecated shareInfo will be removed soon, please use userOptions directly!
         */
        shareInfo: ShareInfos;
      }>,
      init: [
        SyncHook<
          [
            {
              options: Options;
              origin: ModuleFederation;
            },
          ],
          void
        >,
      ],
      // maybe will change, temporarily for internal use only
      beforeInitContainer: AsyncWaterfallHook<{
        shareScope: ShareScopeMap[string];
        initScope: InitScope;
        remoteEntryInitOptions: RemoteEntryInitOptions;
        remoteInfo: RemoteInfo;
        origin: ModuleFederation;
      }>,
      // maybe will change, temporarily for internal use only
      initContainer: AsyncWaterfallHook<{
        shareScope: ShareScopeMap[string];
        initScope: InitScope;
        remoteEntryInitOptions: RemoteEntryInitOptions;
        remoteInfo: RemoteInfo;
        remoteEntryExports: RemoteEntryExports;
        origin: ModuleFederation;
        id?: string;
        remoteSnapshot?: ModuleInfo;
      }>,
    }),
  );
  version: string = __VERSION__;
  name: string;
  moduleCache: Map<string, Module> = new Map();
  snapshotHandler: SnapshotHandler;
  sharedHandler: SharedHandler;
  remoteHandler: RemoteHandler;
  declare readonly platform: Platform;
  readonly capabilities: Readonly<Partial<ResolvedCapabilities>>;
  shareScopeMap: ShareScopeMap;
  loaderHook = new PluginSystem(
    createHooks({
      // FIXME: may not be suitable , not open to the public yet
      getModuleInfo: [
        SyncHook<
          [
            {
              target: Record<string, any>;
              key: any;
            },
          ],
          { value: any | undefined; key: string } | void
        >,
      ],
      createScript: [
        SyncHook<
          [
            {
              url: string;
              attrs?: Record<string, any>;
              /**
               * The producer(remote) info bound to this resource.
               * Only present when the loader is invoked in a remote-related context
               * (e.g. preloadRemote / loading remoteEntry).
               */
              remoteInfo?: RemoteInfo;
              resourceContext?: ResourceLoadContext;
            },
          ],
          CreateScriptHookReturn
        >,
      ],
      createLink: [
        SyncHook<
          [
            {
              url: string;
              attrs?: Record<string, any>;
              /**
               * The producer(remote) info bound to this resource.
               * Only present when the loader is invoked in a remote-related context
               * (e.g. preloadRemote / loading remoteEntry).
               */
              remoteInfo?: RemoteInfo;
              resourceContext?: ResourceLoadContext;
            },
          ],
          CreateLinkHookReturnDom
        >,
      ],
      fetch: [
        AsyncHook<
          [string, RequestInit, RemoteInfo?, ResourceLoadContext?],
          Promise<Response> | void | false
        >,
      ],
      loadEntryError: [
        AsyncHook<
          [
            {
              getRemoteEntry: typeof getRemoteEntry;
              origin: ModuleFederation;
              remoteInfo: RemoteInfo;
              remoteEntryExports?: RemoteEntryExports | undefined;
              globalLoading: Record<
                string,
                Promise<void | RemoteEntryExports> | undefined
              >;
              uniqueKey: string;
            },
          ],
          Promise<Promise<RemoteEntryExports | undefined> | undefined>
        >,
      ],
      afterLoadEntry: AsyncHook<
        [
          {
            origin: ModuleFederation;
            remoteInfo: RemoteInfo;
            remoteEntryExports?: RemoteEntryExports | false | void;
            resourceContext?: ResourceLoadContext;
            cached?: boolean;
            error?: unknown;
            recovered?: boolean;
          },
        ],
        void
      >,
      beforeInitRemote: AsyncHook<
        [
          {
            id?: string;
            remoteInfo: RemoteInfo;
            remoteSnapshot?: ModuleInfo;
            origin: ModuleFederation;
          },
        ],
        void
      >,
      afterInitRemote: AsyncHook<
        [
          {
            id?: string;
            remoteInfo: RemoteInfo;
            remoteSnapshot?: ModuleInfo;
            remoteEntryExports?: RemoteEntryExports;
            error?: unknown;
            cached?: boolean;
            origin: ModuleFederation;
          },
        ],
        void
      >,
      beforeGetExpose: AsyncHook<
        [
          {
            id: string;
            expose: string;
            moduleInfo: RemoteInfo;
            remoteEntryExports: RemoteEntryExports;
            origin: ModuleFederation;
          },
        ],
        void
      >,
      afterGetExpose: AsyncHook<
        [
          {
            id: string;
            expose: string;
            moduleInfo: RemoteInfo;
            remoteEntryExports: RemoteEntryExports;
            moduleFactory?: RemoteModuleFactory;
            error?: unknown;
            origin: ModuleFederation;
          },
        ],
        void
      >,
      beforeExecuteFactory: AsyncHook<
        [
          {
            id: string;
            expose: string;
            moduleInfo: RemoteInfo;
            loadFactory: boolean;
            origin: ModuleFederation;
          },
        ],
        void
      >,
      afterExecuteFactory: AsyncHook<
        [
          {
            id: string;
            expose: string;
            moduleInfo: RemoteInfo;
            loadFactory: boolean;
            exposeModule?: unknown;
            error?: unknown;
            origin: ModuleFederation;
          },
        ],
        void
      >,
      getModuleFactory: [
        AsyncHook<
          [
            {
              remoteEntryExports: RemoteEntryExports;
              expose: string;
              moduleInfo: RemoteInfo;
            },
          ],
          | RemoteModuleFactory
          | Promise<RemoteModuleFactory | undefined>
          | undefined
        >,
      ],
    }),
  );
  bridgeHook = new PluginSystem(
    createHooks({
      beforeBridgeRender: [
        SyncHook<
          [Record<string, any>, BridgeHookContext?],
          void | Record<string, any>
        >,
      ],
      afterBridgeRender: [
        SyncHook<
          [Record<string, any>, BridgeHookResult?],
          void | Record<string, any>
        >,
      ],
      beforeBridgeDestroy: [
        SyncHook<
          [Record<string, any>, BridgeHookContext?],
          void | Record<string, any>
        >,
      ],
      afterBridgeDestroy: [
        SyncHook<
          [Record<string, any>, BridgeHookResult?],
          void | Record<string, any>
        >,
      ],
      afterBridgeRouteSync: [SyncHook<[BridgeHookResult], void>],
    }),
  );
  moduleInfo?: GlobalModuleInfo[string];

  constructor(
    userOptions: UserOptions,
    { shared, remote, snapshot, platform }: ResolvedCapabilities,
    available: Partial<ResolvedCapabilities>,
    validate?: {
      remote: (
        handlers: ReturnType<ResolvedCapabilities['remote']['create']>,
      ) => void;
      shared: (
        handler: ReturnType<ResolvedCapabilities['shared']['create']>,
      ) => void;
    },
  ) {
    this.capabilities = Object.freeze(available);
    const plugins = snapshot ? snapshot.plugins() : [];
    // TODO: Validate the details of the options
    // Initialize options with default values
    const defaultOptions: Options = {
      id: userOptions.id || '',
      name: userOptions.name,
      plugins,
      remotes: [],
      shared: {},
      inBrowser: platform.isBrowser(),
    };

    this.name = userOptions.name;
    this.options = defaultOptions;
    Object.defineProperty(this, 'platform', {
      value: platform,
      enumerable: true,
    });
    const handlers = remote.create(this);
    validate?.remote(handlers);
    this.snapshotHandler = handlers.snapshot as SnapshotHandler;
    handlers.remote.validateRemotes?.(userOptions.remotes, userOptions.plugins);
    const sharedHandler = shared.create(this);
    validate?.shared(sharedHandler);
    // A disabled capability hands back its contract-only stand-in; the
    // public type keeps the full handler, as it did before capabilities.
    this.sharedHandler = sharedHandler as SharedHandler;
    this.remoteHandler = handlers.remote as RemoteHandler;
    this.shareScopeMap = this.sharedHandler.shareScopeMap;
    this.options = initializeOptions(this, userOptions, [
      ...defaultOptions.plugins,
      ...(userOptions.plugins || []),
    ]);
  }

  initOptions(userOptions: UserOptions): Options {
    if (userOptions.name && userOptions.name !== this.options.name) {
      error(getShortErrorMsg(RUNTIME_010, runtimeDescMap));
    }
    this.remoteHandler.validateRemotes?.(
      userOptions.remotes,
      userOptions.plugins,
    );
    this.options = initializeOptions(this, userOptions, userOptions.plugins);
    return this.options;
  }

  async loadShare<T>(
    pkgName: string,
    extraOptions?: LoadShareExtraOptions,
  ): Promise<false | (() => T | undefined)> {
    return this.sharedHandler.loadShare(pkgName, extraOptions);
  }

  // The lib function will only be available if the shared set by eager or runtime init is set or the shared is successfully loaded.
  // 1. If the loaded shared already exists globally, then it will be reused
  // 2. If lib exists in local shared, it will be used directly
  // 3. If the local get returns something other than Promise, then it will be used directly
  loadShareSync<T>(
    pkgName: string,
    extraOptions?: LoadShareExtraOptions,
  ): () => T | never {
    return this.sharedHandler.loadShareSync(pkgName, extraOptions);
  }

  initializeSharing(
    shareScopeName = DEFAULT_SCOPE,
    extraOptions?: {
      initScope?: InitScope;
      from?: CallFrom;
      strategy?: Shared['strategy'];
      context?: SharedLoadContext;
    },
  ): Array<Promise<void>> {
    return this.sharedHandler.initializeSharing(shareScopeName, extraOptions);
  }

  initRawContainer(
    name: string,
    url: string,
    container: RemoteEntryExports,
  ): Module {
    return this.remoteHandler.initRawContainer(name, url, container);
  }

  // eslint-disable-next-line max-lines-per-function
  // eslint-disable-next-line @typescript-eslint/member-ordering
  async loadRemote<T>(
    id: string,
    options?: { loadFactory?: boolean; from: CallFrom },
  ): Promise<T | null> {
    return this.remoteHandler.loadRemote(id, options);
  }

  // eslint-disable-next-line @typescript-eslint/member-ordering
  async preloadRemote(preloadOptions: Array<PreloadRemoteArgs>): Promise<void> {
    return this.remoteHandler.preloadRemote(preloadOptions);
  }

  initShareScopeMap(
    scopeName: string,
    shareScope: ShareScopeMap[string],
    extraOptions: { hostShareScopeMap?: ShareScopeMap } = {},
  ): void {
    this.sharedHandler.initShareScopeMap(scopeName, shareScope, extraOptions);
  }

  formatOptions(globalOptions: Options, userOptions: UserOptions): Options {
    const shared = this.sharedHandler.formatShareInfos(
      globalOptions,
      userOptions,
    );
    const { userOptions: userOptionsRes, options: globalOptionsRes } =
      this.hooks.lifecycle.beforeInit.emit({
        origin: this,
        userOptions,
        options: globalOptions,
        shareInfo: shared,
      });

    const remotes = this.remoteHandler.formatAndRegisterRemote(
      globalOptionsRes,
      userOptionsRes,
    );

    const { allShareInfos } = this.sharedHandler.registerShared(
      globalOptionsRes,
      userOptionsRes,
    );

    const plugins = [...globalOptionsRes.plugins];

    if (userOptionsRes.plugins) {
      userOptionsRes.plugins.forEach((plugin) => {
        if (!plugins.includes(plugin)) {
          plugins.push(plugin);
        }
      });
    }

    const optionsRes: Options = {
      ...globalOptions,
      ...userOptions,
      plugins,
      remotes,
      shared: allShareInfos,
      id: userOptionsRes.id || globalOptions.id,
    };

    this.hooks.lifecycle.init.emit({
      origin: this,
      options: optionsRes,
    });
    return optionsRes;
  }

  registerPlugins(plugins: UserOptions['plugins']) {
    this.options.plugins = registerPlugins(plugins, this);
  }

  registerRemotes(remotes: Remote[], options?: { force?: boolean }): void {
    return this.remoteHandler.registerRemotes(remotes, options);
  }

  registerShared(shared: UserOptions['shared']) {
    this.sharedHandler.registerShared(this.options, {
      ...this.options,
      shared,
    });
  }
}

export const PLATFORM_UNAVAILABLE_MESSAGE =
  'No platform capability: pass capabilities.platform to load entries.';

const unavailable = () =>
  Promise.reject(new Error(PLATFORM_UNAVAILABLE_MESSAGE));

export const unavailablePlatform: Platform = {
  isBrowser: () => isBrowserEnvValue,
  loadScript: unavailable,
  loadEntry: unavailable,
};

function initializeOptions(
  host: ModuleFederation,
  options: UserOptions,
  plugins: UserOptions['plugins'],
): Options {
  const previous = host.options.plugins;
  const installed = new Set(Object.keys(host.hooks.registerPlugins));
  try {
    host.registerPlugins(plugins);
    return host.formatOptions(host.options, options);
  } catch (error) {
    const added = Object.keys(host.hooks.registerPlugins).filter(
      (name) => !installed.has(name),
    );
    unregisterPlugins(added, host);
    host.options.plugins = previous;
    throw error;
  }
}
