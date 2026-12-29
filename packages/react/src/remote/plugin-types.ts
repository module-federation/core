import type { ModuleFederation } from '@module-federation/enhanced/runtime';
import type { ModuleInfo } from '@module-federation/sdk';
import type { BridgeProviderInstance, BridgeSSRRequest } from '../types';
import type { BridgeSSRBrowserRuntime, BridgeSSRBrowserSession } from '../ssr';

/** Non-enumerable instance-level slot for ReactRemote plugins (GC'd with the host instance). */
export const REACT_REMOTE_PLUGINS_SYMBOL = Symbol.for(
  'module-federation/react-remote-plugins',
);

/** Non-enumerable marker stamped on `createBridgeComponent` provider factories. */
export const BRIDGE_PROVIDER_SYMBOL = Symbol.for(
  'module-federation/bridge-provider',
);

export interface ReactRemoteResolveMountContext {
  id: string;
  instance: ModuleFederation;
  target: 'browser' | 'server';
  protocol: 'component' | 'bridge';
  snapshot?: ModuleInfo;
  metadata?: {
    moduleName?: string;
    modulePath?: string;
    render?: string;
    servicePath?: string;
    assets?: {
      js?: { sync?: string[]; async?: string[] };
      css?: { sync?: string[]; async?: string[] };
    };
  };
  noSSR?: boolean;
  injectScript?: boolean;
  injectLink?: boolean;
}

export interface ReactRemoteReceivedStream {
  runtime: BridgeSSRBrowserRuntime;
  session: BridgeSSRBrowserSession;
  done: Promise<void>;
  release(): void;
}

export interface ReactRemoteLoadedClient {
  factory: () => BridgeProviderInstance | Promise<BridgeProviderInstance>;
  release(): void;
}

export interface ReactRemoteBridgeMountHook {
  receive(params: {
    element: HTMLElement;
    instanceId: string;
    instance?: ModuleFederation | null;
    request: Omit<BridgeSSRRequest, 'identifierPrefix' | 'instanceId'>;
    payload: unknown;
  }): ReactRemoteReceivedStream;
  loadClient(params: {
    client: unknown;
    instance: ModuleFederation;
    payload: unknown;
  }): Promise<ReactRemoteLoadedClient>;
}

export interface ReactRemotePrefetchContext {
  id: string;
  instance: ModuleFederation;
  remote?: unknown;
  expose?: string;
  remoteSnapshot?: ModuleInfo;
  globalSnapshot?: unknown;
  metadata?: ReactRemoteResolveMountContext['metadata'];
  url?: string;
  basename?: string;
  memoryRoute?: BridgeSSRRequest['memoryRoute'];
  props?: Record<string, unknown>;
  noSSR?: boolean;
  preloadComponentResource?: boolean;
  signal?: AbortSignal;
}

export interface ReactRemotePrefetchHookResult {
  handled: boolean;
  result?: unknown;
}

export interface ReactRemotePlugin {
  readonly name: string;
  resolveMount?: (context: ReactRemoteResolveMountContext) => unknown;
  bridgeMount?: ReactRemoteBridgeMountHook;
  resolveRenderMeta?: (context: {
    instance?: ModuleFederation | null;
    moduleName: string;
    mountPayload?: unknown;
  }) => { service?: unknown } | undefined;
  prefetch?: (
    context: ReactRemotePrefetchContext,
  ) =>
    | ReactRemotePrefetchHookResult
    | Promise<ReactRemotePrefetchHookResult | undefined>
    | undefined;
  clearPrefetchCache?: (reason?: unknown) => void;
}

export interface ReactRemoteResolvedPluginMount {
  plugin: ReactRemotePlugin;
  payload: unknown;
}

type InstanceWithReactPlugins = ModuleFederation & {
  [REACT_REMOTE_PLUGINS_SYMBOL]?: ReactRemotePlugin[];
};

const EMPTY_PLUGINS: readonly ReactRemotePlugin[] = [];

export function attachReactRemotePlugin(
  instance: ModuleFederation,
  plugin: ReactRemotePlugin,
): void {
  const host = instance as InstanceWithReactPlugins;
  const existing = host[REACT_REMOTE_PLUGINS_SYMBOL];
  if (Array.isArray(existing)) {
    const idx = existing.findIndex((item) => item.name === plugin.name);
    if (idx !== -1) {
      existing[idx] = plugin;
    } else {
      existing.push(plugin);
    }
    return;
  }
  Object.defineProperty(host, REACT_REMOTE_PLUGINS_SYMBOL, {
    value: [plugin],
    enumerable: false,
    configurable: true,
    writable: true,
  });
}

export function getInstanceReactRemotePlugins(
  instance: ModuleFederation | null | undefined,
): readonly ReactRemotePlugin[] {
  const plugins = (instance as InstanceWithReactPlugins | null | undefined)?.[
    REACT_REMOTE_PLUGINS_SYMBOL
  ];
  return Array.isArray(plugins) && plugins.length ? plugins : EMPTY_PLUGINS;
}

export function mergeReactRemotePlugins(
  localPlugins?: readonly ReactRemotePlugin[],
  factoryPlugins?: readonly ReactRemotePlugin[],
  instance?: ModuleFederation | null,
): readonly ReactRemotePlugin[] {
  const instancePlugins = getInstanceReactRemotePlugins(instance);
  if (
    !localPlugins?.length &&
    !factoryPlugins?.length &&
    !instancePlugins.length
  ) {
    return EMPTY_PLUGINS;
  }
  const merged: ReactRemotePlugin[] = [];
  const seen = new Set<string>();
  const addAll = (list: readonly ReactRemotePlugin[] | undefined) => {
    if (!list?.length) return;
    for (const plugin of list) {
      if (!plugin || !plugin.name || seen.has(plugin.name)) continue;
      seen.add(plugin.name);
      merged.push(plugin);
    }
  };
  addAll(localPlugins);
  addAll(factoryPlugins);
  addAll(instancePlugins);
  return merged;
}

export function isBridgeProviderFactory(value: unknown): boolean {
  return Boolean(
    typeof value === 'function' &&
    (value as unknown as Record<symbol, unknown>)[BRIDGE_PROVIDER_SYMBOL] ===
      true,
  );
}
