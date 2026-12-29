export {
  normalizeBasename,
  stripBasename,
  joinBasename,
  sliceRawPathnameBase,
  inferBasenameFromSplat,
  formatBridgeLocation,
  resolveInitialBridgeLocation,
  type BridgeLocationObject,
  type BridgeLocationLike,
  type BridgeInitialLocation,
  type ResolveInitialBridgeLocationOptions,
} from './path';

export {
  createBrowserNavigation,
  createBridgeMountWindow,
  createHostRouterInstanceAdapter,
  readBrowserLogicalLocation,
  isBridgeNavigation,
  isDataRouterLike,
  isTanStackRouterLike,
  isHostRouterHooksInput,
  isHostRouterInstanceWrapper,
  type CreateBrowserNavigationOptions,
  type BridgeNavigateFn,
  type BridgeHostDataRouterLike,
  type BridgeHostTanStackRouterLike,
  type BridgeHostRouterHooksInput,
  type BridgeHostRouterInstanceWrapper,
  type BridgeHostRouterInput,
  type BridgeMountWindow,
} from './navigation';

export {
  BridgeHostRouterContext,
  BridgeRouterProvider,
  useHostBridgeRouter,
  useResolvedHostRouter,
  type ResolvedHostBridgeRouter,
  type BridgeRouterProviderProps,
} from './host-context';

export {
  useBridgeNavigationSync,
  BridgeRouterSync,
  connectBridgeRouter,
  type UseBridgeNavigationSyncOptions,
  type BridgeNavigationSyncHandle,
  type BridgeRouterSyncProps,
  type ConnectBridgeRouterOptions,
  type ConnectedBridgeRouter,
} from './sync';
