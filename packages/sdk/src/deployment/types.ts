import type {
  GlobalModuleInfo,
  Manifest,
  ProviderModuleInfo,
  SlimGlobalModuleInfo,
} from '../types';

export type DiscoveryPhase = 'initial' | 'completion' | 'route' | 'eager';

export type DiscoveryPriority = 'high' | 'low' | 'auto';

export type SidDriftPolicy = 'latest' | 'reject';

export type SnapshotAssetsMode = 'sync' | 'all' | 'none';

export interface ProjectModuleInfoOptions {
  /**
   * Controls which expose assets are preserved in projected `moduleInfo`.
   * - `'sync'` (default): keep only `assets.js.sync` and `assets.css.sync` (omits `async`).
   * - `'all'`: keep both `sync` and `async` assets.
   * - `'none'`: omit `assets` completely while keeping protocol fields (`render`, `servicePath`).
   * @default 'sync'
   */
  assetsMode?: SnapshotAssetsMode;
  /**
   * Whether to keep non-empty `shared` entries for shared-preload deduplication.
   * Empty `shared: []` arrays are always stripped.
   * @default false
   */
  includeShared?: boolean;
  /**
   * Optional allowlist of expose names or paths to retain inside `modules`.
   */
  exposes?: readonly string[];
  /**
   * Omit `"remoteEntryType": "global"` because runtime-core defaults missing `remoteEntryType` to `'global'`.
   * @default true
   */
  omitDefaultRemoteEntryType?: boolean;
  /**
   * Prefer static string `publicPath` over `getPublicPath` expressions that require `new Function`.
   * @default true
   */
  preferStaticPublicPath?: boolean;
}

export interface ProjectGlobalModuleInfoOptions extends ProjectModuleInfoOptions {
  /** Optional allowlist of top-level keys to keep (along with their transitive `remotesInfo` closure). */
  keys?: readonly string[];
  /** Include transitive dependencies referenced by `remotesInfo` when `keys` is specified. @default true */
  includeTransitiveRemotes?: boolean;
  /** Optional consumer entry key whose `remotesInfo` should be scoped to retained modules. */
  consumerKey?: string;
}

export interface DeploymentRouteSkeleton {
  route: string;
  title?: string;
  meta?: Record<string, unknown>;
  discoverChildren?: boolean;
  props?: Record<string, unknown>;
}

export type DeploymentChildrenConfig =
  | false
  | {
      source: string;
      deploymentId?: string;
    };

export interface DeploymentApplicationConfig {
  manifestUrl: string;
  route: string;
  expose: string;
  children?: DeploymentChildrenConfig;
  props?: Record<string, unknown>;
  /** Optional display title preserved on lightweight route skeletons. */
  title?: string;
  /** Optional custom display metadata preserved on lightweight route skeletons. */
  meta?: Record<string, unknown>;
  /**
   * Optional rendering protocol hint for legacy producers whose manifest does
   * not emit `exposes[i].render` metadata (e.g. older Bridge/Vmok builds).
   */
  render?: 'bridge' | 'component';
}

export interface DeploymentConfig {
  consumer: string;
  consumerManifestUrl?: string;
  applications: DeploymentApplicationConfig[];
  remotes?: Record<string, string>;
  overrides?: Record<string, string>;
  sid?: string;
}

export interface DeploymentRemoteRoute extends DeploymentRouteSkeleton {
  route: string;
  moduleName: string;
  expose: string;
  versionOrUrl: string;
  discoverChildren: boolean;
  props?: Record<string, unknown>;
  /** Optional rendering protocol hint for legacy producers lacking manifest render metadata. */
  render?: 'bridge' | 'component';
}

export type DeploymentDiscoveredRoute =
  | DeploymentRemoteRoute
  | DeploymentRouteSkeleton;

export interface DeploymentChildSource {
  source: string;
  deploymentId?: string;
  producerManifestUrl: string;
  moduleName: string;
  expose: string;
  route: string;
}

export interface DeploymentSnapshot {
  version: 1;
  consumer: string;
  consumerManifestUrl?: string;
  sid?: string;
  routes: DeploymentRemoteRoute[];
  moduleInfo: GlobalModuleInfo;
  sources: Record<string, DeploymentChildSource>;
  fixedChildren?: Record<string, DeploymentSnapshot>;
  /**
   * Pre-bundled dynamic child snapshots for full-delivery mode. Unlike
   * `fixedChildren`, these retain independent `sid` validation while avoiding
   * extra network requests on child discovery.
   */
  bundledChildren?: Record<string, DeploymentSnapshot>;
}

export type GenerateDeploymentSnapshotFn = (
  manifest: Manifest,
  options?: {
    version?: string;
    remotes?: Record<string, string>;
    overrides?: Record<string, string>;
  },
) => ProviderModuleInfo;

export interface ResolvedProducer {
  manifestUrl: string;
  moduleName: string;
  /**
   * Optional canonical version identifier (e.g. semver `"1.2.3"`) returned by a
   * custom `resolveManifest` implementation. When omitted, `manifestUrl` is
   * used as the version key in `moduleInfo`, `routes`, and `sources`.
   */
  version?: string;
  manifest: Manifest;
  snapshot: ProviderModuleInfo;
}

export interface ResolveManifestOptions {
  signal?: AbortSignal;
  loadManifest?: (url: string, signal?: AbortSignal) => Promise<Manifest>;
  generateSnapshot?: GenerateDeploymentSnapshotFn;
}

export type RemoteReferenceResolverResult =
  | string
  | {
      manifestUrl?: string;
      remoteEntry?: string;
      globalName?: string;
    };

export interface ComputeDeploymentSnapshotOptions {
  signal?: AbortSignal;
  loadManifest?: (url: string, signal?: AbortSignal) => Promise<Manifest>;
  resolveManifest?: (
    manifestUrl: string,
    options?: ResolveManifestOptions,
  ) => Promise<ResolvedProducer>;
  generateSnapshot?: GenerateDeploymentSnapshotFn;
  readDeployment?: DeploymentStore['read'];
  resolveRemote?: (input: {
    consumer: string;
    moduleName: string;
    reference: string;
    signal?: AbortSignal;
  }) => Promise<RemoteReferenceResolverResult>;
}

export interface DeploymentStoreReadInput {
  source: string;
  deploymentId?: string;
  signal?: AbortSignal;
}

export interface DeploymentStore {
  save(source: string, deployment: DeploymentSnapshot): Promise<string>;
  read(
    input: DeploymentStoreReadInput,
  ): Promise<DeploymentSnapshot | undefined>;
  activate(source: string, deploymentId: string): Promise<void>;
  list(
    source: string,
  ): Promise<Array<{ deploymentId: string; active: boolean; sid?: string }>>;
}

export interface DeploymentApplicationRef {
  moduleName: string;
  expose: string;
  versionOrUrl: string;
}

export interface DeploymentDiscoveryContext {
  consumer: DeploymentApplicationRef | null;
  pathname: string;
  search: string;
  basename: string;
  mountId: string;
  parentMountId?: string;
  transactionId?: string;
  signal?: AbortSignal;
  /** Discovery phase requested by the caller (`'initial' | 'completion' | 'route' | 'eager'`). */
  phase?: DiscoveryPhase;
  /** Expected snapshot consistency ID bound on initial load. */
  sid?: string;
  /** Suggested fetch priority (`'low'` for idle completion, `'high'` for urgent navigation). */
  priority?: DiscoveryPriority;
}

export interface DeploymentClientOptions {
  rootSource: string;
  rootDeploymentId?: string;
  readDeployment: DeploymentStore['read'];
  /**
   * Slim snapshot projection applied to returned `moduleInfo`.
   * Defaults to `{ assetsMode: 'sync', includeShared: false }` for progressive
   * phases (`'initial'`, `'completion'`, `'route'`). Pass `false` to disable.
   */
  projection?: ProjectModuleInfoOptions | false;
  /**
   * When `true`, reject `sid` drift with `DeploymentSnapshotExpiredError`.
   * When `false` (default), advance the local SID ledger to the latest returned
   * `sid` instead of throwing so subsequent requests hit immutable caches.
   * @default false
   */
  strictSid?: boolean;
}

export interface HttpDeploymentClientOptions {
  /** Base discovery endpoint URL handled by `createDiscoveryHandler` or compatible server. */
  endpoint: string;
  /**
   * Trusted absolute base URL (e.g. `'https://portal.internal'`) used to resolve
   * a relative `endpoint` in Node / Edge SSR runtimes where `window.location.origin`
   * is unavailable. Ignored when `endpoint` is already an absolute `http(s):` URL.
   */
  baseUrl?: string;
  /** Optional deployment source identifier forwarded as query param. */
  source?: string;
  /** Optional pinned deploymentId forwarded as query param. */
  deploymentId?: string;
  /** Custom fetch implementation (defaults to global `fetch`). */
  fetch?: typeof fetch;
  /** Optional extra headers merged into every discovery request. */
  headers?: Record<string, string>;
  /** Optional snapshot assets projection override forwarded to the endpoint. */
  assetsMode?: SnapshotAssetsMode;
  /** Optional includeShared projection override forwarded to the endpoint. */
  includeShared?: boolean;
  /**
   * When `true`, reject `sid` drift with `DeploymentSnapshotExpiredError`.
   * When `false` (default), advance the local SID ledger to the latest returned
   * `sid` instead of throwing so subsequent requests hit immutable caches.
   * @default false
   */
  strictSid?: boolean;
}

export interface DeploymentClientLifecycle {
  onCommit(transactionId: string): void;
  onDiscard(transactionId: string, reason?: unknown): void;
  dehydrate(): unknown;
  hydrate(state: unknown): void;
}

export interface DeploymentClientResult {
  routes: DeploymentDiscoveredRoute[];
  moduleInfo: SlimGlobalModuleInfo;
  sid?: string;
  phase?: DiscoveryPhase;
  hasCompletion?: boolean;
}

export interface DeploymentClientEagerResult extends Omit<
  DeploymentClientResult,
  'routes'
> {
  routes: DeploymentRemoteRoute[];
}

export interface DeploymentClient {
  getApplications(
    ctx: DeploymentDiscoveryContext & { phase?: 'eager' | 'completion' },
  ): Promise<DeploymentClientEagerResult>;
  getApplications(
    ctx: DeploymentDiscoveryContext,
  ): Promise<DeploymentClientResult>;
  readonly lifecycle: DeploymentClientLifecycle;
}
