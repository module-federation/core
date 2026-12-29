import * as React from 'react';
import type { ModuleFederation } from '@module-federation/enhanced/runtime';
import { BRIDGE_ROUTING, type BridgeRouting } from './provider/routing';
import type {
  BridgeMemoryRoute,
  BridgeMemoryRouteEntry,
  BridgeMemoryRouteOptions,
  NormalizedBridgeMemoryRoute,
} from './memoryRoute';

export type {
  BridgeMemoryRoute,
  BridgeMemoryRouteEntry,
  BridgeMemoryRouteOptions,
  NormalizedBridgeMemoryRoute,
};

export type ErrorFallbackProps = {
  error: unknown;
  resetErrorBoundary: (...args: unknown[]) => void;
};

export interface BridgeNavigationSnapshot {
  url: string;
  state?: unknown;
  key?: string;
}

/** A router-owned URL, including its basename, search and hash. */
export interface BridgeNavigation {
  /** Format a full logical host location as a browser or hash href. */
  createHref?: (to: string) => string;
  getLocation: () => string;
  /** Read the authoritative host location snapshot including `state` and `key`. */
  getSnapshot?: () => BridgeNavigationSnapshot;
  subscribe: (listener: () => void) => () => void;
  navigate: (
    to: string | number,
    options?: { replace?: boolean; state?: unknown },
  ) => void | Promise<void>;
  /** Navigate host history by a relative delta (e.g. `-1` for back). */
  go?: (delta: number) => void | Promise<void>;
}

/**
 * Options for creating a React root
 */
export interface CreateRootOptions {
  identifierPrefix?: string;
  onRecoverableError?: (error: unknown, errorInfo: unknown) => void;
  transitionCallbacks?: unknown;
}

/**
 * Interface for a React root object
 */
export interface Root {
  render(children: React.ReactNode): void;
  unmount(): void;
}

/**
 * Type for a root element, which can be either an HTMLElement or a React root
 */
export type RootType = HTMLElement | Root;

export type BridgeServiceAcceptMode = 'html+flight' | 'flight';

export type BridgeStreamMode = 'ssr' | 'rsc';

export type BridgeFlightEncoding = 'utf8' | 'base64';

export type BridgeHydrationMode = 'progressive' | 'complete' | 'flight';

/**
 * Parameters for the render function
 */
export interface RenderParams {
  moduleName?: string;
  basename?: string;
  [BRIDGE_ROUTING]?: BridgeRouting;
  memoryRoute?: BridgeMemoryRoute;
  dom: HTMLElement;
  signal?: AbortSignal;
  /** Same-origin Service ingress metadata used by RSC client providers for flight refreshes. */
  service?: import('./service/config').BrowserServiceRequest;
  /**
   * Options to pass to createRoot for React 18 and 19
   * @example
   * {
   *   identifierPrefix: 'app-',
   *   onRecoverableError: (err) => console.error(err)
   * }
   */
  rootOptions?: CreateRootOptions;
  [key: string]: unknown;
}

/**
 * Parameters for the destroy function
 */
export interface DestroyParams {
  moduleName: string;
  dom: HTMLElement;
}

/**
 * Parameters for the provider function
 */
export interface ProviderParams {
  moduleName?: string;
  basename?: string;
  navigation?: BridgeNavigation;
  memoryRoute?: BridgeMemoryRoute;
  style?: React.CSSProperties;
  className?: string;
}

/**
 * Parameters for the render function, extending ProviderParams
 */
export interface RenderFnParams extends ProviderParams {
  dom: HTMLElement;
  fallback?: React.ComponentType<{ error: Error }>;
  [key: string]: unknown;
}

/**
 * Parameters for the provider function
 */
export interface ProviderFnParams<T> {
  /** Execute application SSR in a separately configured HTTP service. */
  isService?: boolean;
  rootComponent: React.ComponentType<T>;
  render?: (
    App: React.ReactElement,
    id?: HTMLElement | string,
    info?: RenderParams & BridgeRendererContext,
  ) => RootType | Promise<RootType>;
  renderStream?: (
    App: React.ReactElement,
    info: BridgeSSRRequest & BridgeRendererContext,
  ) => Promise<BridgeSSRResult | BridgeSSRMessageResult>;
  hydrate?: (
    App: React.ReactElement,
    container: HTMLElement,
    info: HydrateParams & BridgeRendererContext,
  ) => RootType | Promise<RootType>;
  hydrateRoot?: (
    container: Element | DocumentFragment,
    children: React.ReactNode,
    options?: CreateRootOptions,
  ) => Root;
  createRoot?: (
    container: Element | DocumentFragment,
    options?: CreateRootOptions,
  ) => Root;
  /**
   * Default options to pass to createRoot for React 18 and 19
   * These options will be used when creating a root unless overridden by rootOptions in render params
   * @example
   * {
   *   identifierPrefix: 'app-',
   *   onRecoverableError: (err) => console.error(err)
   * }
   */
  defaultRootOptions?: CreateRootOptions;
}

/** Producer-local metadata. Never serialized into the Host's SSR request. */
export interface BridgeRendererContext {
  rootComponent: React.ComponentType<any>;
}

/**
 * Parameters for the remote component
 */
export interface RemoteComponentProps<T = Record<string, unknown>> {
  props?: T;
  fallback?: React.ComponentType<{ error: Error }>;
  loading?: React.ReactNode;
  [key: string]: unknown;
}

/**
 * Parameters for the remote component loader
 */
export interface RemoteComponentParams<
  T = Record<string, unknown>,
  E extends keyof T = keyof T,
> {
  loader: () => Promise<T>;
  /** Optional runtime and Router integration shared by all Bridge consumers. */
  instance?: ModuleFederation | null;
  basename?: string;
  memoryRoute?: ProviderParams['memoryRoute'];
  navigation?: BridgeNavigation;
  loading: React.ReactNode;
  fallback: React.ComponentType<{ error: Error }>;
  export?: E;
  props?: T;
}

/**
 * Interface for a remote module provider
 */
export interface RemoteModule {
  provider: () => {
    render: (info: RenderFnParams) => void;
    destroy: (info: { dom: any }) => void;
  };
}

/**
 * Parameters for a remote app component
 */
export interface RemoteAppParams extends ProviderParams {
  moduleName: string;
  providerInfo: NonNullable<RemoteModule['provider']>;
  exportName: string | number | symbol;
  fallback: React.ComponentType<ErrorFallbackProps>;
}

/** Phantom business-props metadata. It does not add a runtime provider field. */
declare const bridgeProviderProps: unique symbol;
export type BridgeProvider<
  Props = Record<string, unknown>,
  RenderResult extends void | Promise<void> = void | Promise<void>,
> = (() => BridgeProviderInstance<RenderResult>) & {
  readonly [bridgeProviderProps]?: Props;
};

/** A mounted provider. The factory keeps business-props inference separately. */
export interface BridgeProviderInstance<
  RenderResult extends void | Promise<void> = void | Promise<void>,
> {
  render(info: RenderParams): RenderResult;
  destroy(info: DestroyParams): void;
  hydrate?(info: HydrateParams): void | Promise<void>;
  renderStream?(
    info: BridgeSSRRequest,
  ): Promise<BridgeSSRResult | BridgeSSRMessageResult>;
}

export interface HydrateParams extends RenderParams {
  snapshot: unknown;
  updates?: ReadableStream<unknown>;
  /** Initial RSC Flight stream multiplexed alongside SSR HTML frames. */
  flight?: ReadableStream<Uint8Array>;
}

/** Application props and mount inputs rendered by the producer. */
export interface BridgeSSRRenderParams {
  moduleName?: string;
  basename?: string;
  memoryRoute?: RenderParams['memoryRoute'];
  props: Record<string, unknown>;
}

export interface BridgeSSRRequest extends BridgeSSRRenderParams {
  instanceId: string;
  identifierPrefix: string;
  url: string;
  headers?: Record<string, string>;
  nonce?: string;
  /**
   * Representation requested from the producer:
   * - `'html+flight'` (default): initial SSR HTML + multiplexed Flight stream (for RSC) or standard SSR.
   * - `'flight'`: Flight-only stream without producer HTML SSR (for client-side updates / mounts).
   */
  acceptMode?: BridgeServiceAcceptMode;
  signal: AbortSignal;
  /** Server-local producer ownership, never sent in messages or HTTP payloads. */
  work?: { track<T>(promise: Promise<T>): Promise<T> };
}

interface BridgeSSRStream {
  client?: import('./service/protocol').BridgeServiceClient;
  mode?: BridgeStreamMode;
  stylesheets?: string[];
  stream: ReadableStream<Uint8Array>;
  flight?: ReadableStream<Uint8Array>;
  abort(reason?: unknown): void;
}

interface BridgeSSRHydration {
  snapshot: Promise<unknown>;
  updates: ReadableStream<unknown>;
  shellMarker: string;
}

/** Complete renderers provide a final snapshot; progressive renderers may omit it. */
export type BridgeSSRResult = BridgeSSRStream &
  (
    | { snapshot: Promise<unknown>; hydration?: BridgeSSRHydration }
    | { snapshot?: never; hydration: BridgeSSRHydration }
  );

export type BridgeSSRMessage =
  | { type: 'client'; client: import('./service/protocol').BridgeServiceClient }
  | { type: 'html'; html: string }
  | { type: 'ready'; snapshot: unknown }
  | { type: 'update'; value: unknown }
  | { type: 'data'; snapshot: unknown }
  | { type: 'flight'; data: string; encoding?: BridgeFlightEncoding }
  | { type: 'done' };

/** Complete producer-owned messages. Consumers preserve their order. */
export interface BridgeSSRMessageResult {
  client?: import('./service/protocol').BridgeServiceClient;
  protocol: 'module-federation/bridge-ssr/producer/v1';
  mode?: BridgeStreamMode;
  stylesheets?: string[];
  hydration: BridgeHydrationMode;
  messages: ReadableStream<BridgeSSRMessage>;
  abort(reason?: unknown): void;
}
