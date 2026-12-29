import type * as React from 'react';
import type { ModuleFederation } from '@module-federation/enhanced/runtime';
import type { ReactRemotePlugin } from './remote/plugin-types';
import type { BridgeHostRouterInput } from './routing/navigation';
import type {
  BridgeNavigation,
  BridgeProvider,
  BridgeSSRRequest,
  ProviderParams,
} from './types';

export type RemoteSource = () => unknown;

export interface ReactRemoteErrorInfo {
  error: Error;
  retry: () => void;
}

export type SSRFallbackMode = 'csr' | 'error' | 'document';

export interface ReactRemoteSSRFallbackInfo {
  moduleName: string;
  error: Error;
  mode: 'service' | 'bridge';
}

export interface CreateReactRemoteOptions<
  Source extends RemoteSource = RemoteSource,
  Export extends string = string,
> {
  /** A function returning an MF export or module namespace, or its Promise. */
  remote: Source;
  /** Optional MF remote module ID hint (enables immediate `App.prefetch()` before loading). */
  id?: string;
  instance?: ModuleFederation | null;
  exportName?: Export;
  render?: 'component' | 'bridge';
  loading?: React.ReactNode;
  fallback?: (info: ReactRemoteErrorInfo) => React.ReactNode;
  /**
   * Explicit SSR toggle. When `false`, skips server rendering and renders only in the browser.
   */
  ssr?: boolean;
  /** Legacy alias for `ssr: false`. */
  noSSR?: boolean;
  /**
   * Recovery strategy when remote SSR streaming or hydration fails in the browser.
   * - `'csr'` (default): clean up failed SSR state and fall back in-place to CSR rendering.
   * - `'error'`: skip CSR fallback and propagate to `fallback` (or document recovery without `fallback`).
   * - `'document'`: skip CSR fallback and request full-document `?csr=1` recovery in Bridge SSR.
   */
  ssrFallback?: SSRFallbackMode;
  /** Called when a remote SSR failure triggers automatic in-place CSR fallback. */
  onSSRFallback?: (info: ReactRemoteSSRFallbackInfo) => void;
  injectScript?: boolean;
  injectLink?: boolean;
  delayLoading?: number;
  basename?: string;
  memoryRoute?: ProviderParams['memoryRoute'];
  navigation?: ProviderParams['navigation'];
  /**
   * Optional per-component host router binding (React Router hooks/Data Router,
   * TanStack Router, or `BridgeNavigation`). Overrides `<BridgeRouterProvider>`.
   */
  router?: BridgeHostRouterInput | null;
  /**
   * Pure-memory plugins (such as `serviceApp()` from `@module-federation/react/service`)
   * scoped to this remote component and its `.prefetch()` method.
   */
  plugins?: readonly ReactRemotePlugin[];
}

type RemoteModule<Source extends RemoteSource> =
  unknown extends Awaited<ReturnType<Source>>
    ? unknown
    : NonNullable<Awaited<ReturnType<Source>>>;

type ExportProps<Value> =
  Value extends BridgeProvider<infer Props>
    ? Props
    : Value extends React.JSXElementConstructor<infer Props>
      ? Props
      : Value extends React.ExoticComponent<infer Props>
        ? Props
        : never;

export type RemoteExportName<Source extends RemoteSource> =
  unknown extends RemoteModule<Source>
    ? string
    : [ExportProps<RemoteModule<Source>>] extends [never]
      ? Extract<
          {
            [Key in keyof RemoteModule<Source>]: Key extends 'default'
              ? [ExportProps<RemoteModule<Source>[Key]>] extends [never]
                ? never
                : Key
              : RemoteModule<Source>[Key] extends BridgeProvider<unknown>
                ? never
                : [ExportProps<RemoteModule<Source>[Key]>] extends [never]
                  ? never
                  : Key;
          }[keyof RemoteModule<Source>],
          string
        >
      : 'default';

export type InferRemoteProps<
  Source extends RemoteSource,
  Export extends string = 'default',
> =
  unknown extends RemoteModule<Source>
    ? Record<string, unknown>
    : Export extends keyof RemoteModule<Source>
      ? ExportProps<RemoteModule<Source>[Export]>
      : Export extends 'default'
        ? ExportProps<RemoteModule<Source>>
        : never;

type NoInference<Value> = [Value][Value extends unknown ? 0 : never];

type PropsField<Props> =
  Record<never, never> extends Props ? { props?: Props } : { props: Props };

export type ReactRemoteProps<Props extends object = Record<string, unknown>> =
  CreateReactRemoteOptions & PropsField<Props>;

/** Explicit Props are used when Source stays at its wide default. */
type ConsumerProps<
  Props extends object,
  Source extends RemoteSource,
  Export extends string,
> = RemoteSource extends Source ? Props : InferRemoteProps<Source, Export>;

/** Explicit Props preserve the full options type, including a dynamic export name. */
type DefaultRemoteExport<Source extends RemoteSource> =
  RemoteSource extends Source
    ? RemoteExportName<Source>
    : Extract<'default', RemoteExportName<Source>>;

export interface ReactRemoteComponentPrefetchOptions<
  Props = Record<string, unknown>,
> {
  /** Optional MF remote ID override (uses `options.id` or resolves via loader when omitted). */
  id?: string;
  instance?: ModuleFederation | null;
  props?: Partial<Props>;
  url?: string;
  basename?: string;
  memoryRoute?: BridgeSSRRequest['memoryRoute'];
  dataFetchParams?: Record<string, unknown>;
  preloadComponentResource?: boolean;
  ssr?: boolean;
  noSSR?: boolean;
  signal?: AbortSignal;
}

export type ReactRemoteBoundComponent<Props = Record<string, unknown>> =
  React.ComponentType<Props> & {
    prefetch: (
      options?: ReactRemoteComponentPrefetchOptions<Props>,
    ) => Promise<unknown>;
  };

/** Require `exportName` when the remote module type is known to omit `default`. */
type ExportNameRequirement<
  Source extends RemoteSource,
  Export extends string,
> = [Extract<'default', RemoteExportName<Source>>] extends [never]
  ? { exportName: Export }
  : { exportName?: Export };

type ShorthandCreateReactRemoteArgs<
  Source extends RemoteSource,
  Export extends string,
  Options extends CreateReactRemoteOptions<Source, Export>,
> = [Extract<'default', RemoteExportName<Source>>] extends [never]
  ? [options: Omit<Options, 'remote' | 'exportName'> & { exportName: Export }]
  : [options?: Omit<Options, 'remote'>];

/** Shared callable contract for Core and framework adapters. Supports both `(options)` and `(loader, options?)`. */
export interface CreateReactRemote {
  <
    Props extends object = Record<string, unknown>,
    Source extends RemoteSource = RemoteSource,
    Export extends RemoteExportName<Source> = DefaultRemoteExport<Source>,
  >(
    options: CreateReactRemoteOptions<Source, Export> &
      ExportNameRequirement<Source, Export>,
  ): ReactRemoteBoundComponent<ConsumerProps<Props, Source, Export>>;
  <
    Props extends object = Record<string, unknown>,
    Source extends RemoteSource = RemoteSource,
    Export extends RemoteExportName<Source> = DefaultRemoteExport<Source>,
  >(
    remote: Source,
    ...args: ShorthandCreateReactRemoteArgs<
      Source,
      Export,
      CreateReactRemoteOptions<Source, Export>
    >
  ): ReactRemoteBoundComponent<ConsumerProps<Props, Source, Export>>;
}

export interface ReactRemoteComponent {
  <
    Props extends object = Record<string, unknown>,
    Source extends RemoteSource = RemoteSource,
    Export extends RemoteExportName<Source> = DefaultRemoteExport<Source>,
  >(
    options: CreateReactRemoteOptions<Source, Export> &
      ExportNameRequirement<Source, Export> &
      PropsField<ConsumerProps<NoInference<Props>, Source, Export>>,
  ): React.ReactElement | null;
}

export interface ReactRemoteAutoInjectOptions {
  /**
   * Automatically resolve and inject the active Module Federation runtime
   * instance when `options.instance` is omitted.
   * @default true
   */
  instance?: boolean;
  /**
   * Automatically infer the active host route `basename` (when neither
   * `basename` nor `memoryRoute` is provided) and wire the host Router
   * or browser history `BridgeNavigation` adapter.
   * @default true
   */
  router?: boolean;
  /**
   * Enable framework SSR routing / context integration on the server.
   * @default true
   */
  ssr?: boolean;
}

export type ReactRemoteAutoInject = boolean | ReactRemoteAutoInjectOptions;

export interface ResolvedReactRemoteAutoInject {
  instance: boolean;
  router: boolean;
  ssr: boolean;
}

export interface BridgeHostRouterHookContext {
  explicitBasename?: string;
  inferBasename: boolean;
  hasMemoryRoute: boolean;
  isServer: boolean;
}

export interface BridgeHostRouterState {
  basename?: string;
  navigation?: BridgeNavigation;
  router?: BridgeHostRouterInput | null;
  instance?: ModuleFederation | null;
}

export interface CreateReactRemoteFactoryConfig {
  /**
   * Meta-framework hook that reads the host router / runtime context.
   * Return `null | undefined` outside a router context so browser mounts
   * fall back to `createBrowserNavigation()` automatically.
   */
  useHostRouter?: (
    context: BridgeHostRouterHookContext,
  ) =>
    | BridgeHostRouterState
    | BridgeHostRouterInput
    | (BridgeHostRouterInput & BridgeHostRouterState)
    | null
    | undefined;
  /** Optional default MF runtime instance resolver for the meta-framework. */
  getInstance?: () => ModuleFederation | null | undefined;
  /** Optional remote-by-id loader when `ReactRemote` is rendered with `id` instead of `remote`. */
  loadRemoteById?: (
    id: string,
    instance?: ModuleFederation | null,
  ) => Promise<unknown>;
  /** Default `inferBasename` setting for `createReactRemote` (defaults to `true`). */
  defaultInferBasename?: boolean;
  /** Pure-memory plugins shared across all remotes and `prefetch()` created by this factory. */
  plugins?: readonly ReactRemotePlugin[];
  /** Optional base `createReactRemote` implementation to delegate to (for layered factories/testing). */
  createReactRemote?: CreateReactRemote;
  /** Optional base `ReactRemote` component to delegate to (for layered factories/testing). */
  ReactRemote?: ReactRemoteComponent;
}

export type FactoryCreateReactRemoteOptions<
  Source extends RemoteSource = RemoteSource,
  Export extends string = string,
> = CreateReactRemoteOptions<Source, Export> & {
  /**
   * Controls meta-framework automatic injection of runtime `instance`,
   * host Router `basename` / `BridgeNavigation`, and SSR routing context.
   * @default true
   */
  autoInject?: ReactRemoteAutoInject;
};

export interface FactoryCreateReactRemote {
  <
    Props extends object = Record<string, unknown>,
    Source extends RemoteSource = RemoteSource,
    Export extends RemoteExportName<Source> = DefaultRemoteExport<Source>,
  >(
    options: FactoryCreateReactRemoteOptions<Source, Export> &
      ExportNameRequirement<Source, Export>,
  ): ReactRemoteBoundComponent<ConsumerProps<Props, Source, Export>>;
  <
    Props extends object = Record<string, unknown>,
    Source extends RemoteSource = RemoteSource,
    Export extends RemoteExportName<Source> = DefaultRemoteExport<Source>,
  >(
    remote: Source,
    ...args: ShorthandCreateReactRemoteArgs<
      Source,
      Export,
      FactoryCreateReactRemoteOptions<Source, Export>
    >
  ): ReactRemoteBoundComponent<ConsumerProps<Props, Source, Export>>;
}

export type FactoryReactRemoteByIdProps<
  Props extends object = Record<string, unknown>,
> = Omit<CreateReactRemoteOptions, 'remote'> & {
  id: string;
  remote?: never;
  props?: Props;
};

export interface FactoryReactRemoteComponent extends ReactRemoteComponent {
  <Props extends object = Record<string, unknown>>(
    options: FactoryReactRemoteByIdProps<Props>,
  ): React.ReactElement | null;
}

export interface FactoryPrefetchOptions {
  id: string;
  instance?: ModuleFederation | null;
  props?: Record<string, unknown>;
  url?: string;
  basename?: string;
  memoryRoute?: BridgeSSRRequest['memoryRoute'];
  dataFetchParams?: Record<string, unknown>;
  preloadComponentResource?: boolean;
  ssr?: boolean;
  noSSR?: boolean;
  signal?: AbortSignal;
  plugins?: readonly ReactRemotePlugin[];
}

export interface ReactRemoteFactoryResult {
  createReactRemote: FactoryCreateReactRemote;
  ReactRemote: FactoryReactRemoteComponent;
  prefetch: (options: FactoryPrefetchOptions) => Promise<unknown>;
}

export type { ReactRemotePlugin } from './remote/plugin-types';
