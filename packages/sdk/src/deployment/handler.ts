import {
  createDeploymentClient,
  DeploymentSnapshotExpiredError,
  formatDeploymentResult,
  isSnapshotExpiredError,
  resolveChildSnapshotStep,
  SNAPSHOT_EXPIRED_CODE,
} from './client';
import type {
  DeploymentApplicationRef,
  DeploymentClientResult,
  DeploymentDiscoveryContext,
  DeploymentStore,
  DiscoveryPhase,
  ProjectModuleInfoOptions,
  SidDriftPolicy,
  SnapshotAssetsMode,
} from './types';

const DEFAULT_PUBLIC_IMMUTABLE_CACHE_CONTROL =
  'public, max-age=31536000, immutable';
const DEFAULT_PRIVATE_IMMUTABLE_CACHE_CONTROL =
  'private, max-age=31536000, immutable';

const VALID_PHASES = new Set<DiscoveryPhase>([
  'initial',
  'completion',
  'route',
  'eager',
]);

const VALID_ASSETS_MODES = new Set<SnapshotAssetsMode>(['sync', 'all', 'none']);

function parsePhase(value: unknown): DiscoveryPhase | undefined {
  if (typeof value === 'string' && VALID_PHASES.has(value as DiscoveryPhase)) {
    return value as DiscoveryPhase;
  }
  return undefined;
}

function parseAssetsMode(value: unknown): SnapshotAssetsMode | undefined {
  if (
    typeof value === 'string' &&
    VALID_ASSETS_MODES.has(value as SnapshotAssetsMode)
  ) {
    return value as SnapshotAssetsMode;
  }
  return undefined;
}

function parseOptionalBoolean(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value;
  if (value === 'true' || value === '1') return true;
  if (value === 'false' || value === '0') return false;
  return undefined;
}

function isValidApplicationRef(
  value: unknown,
): value is DeploymentApplicationRef {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.moduleName === 'string' &&
    candidate.moduleName.length > 0 &&
    typeof candidate.expose === 'string' &&
    candidate.expose.length > 0 &&
    typeof candidate.versionOrUrl === 'string' &&
    candidate.versionOrUrl.length > 0
  );
}

function parseConsumerChain(
  rawChain: unknown,
  fallbackConsumer: DeploymentApplicationRef,
): DeploymentApplicationRef[] {
  if (Array.isArray(rawChain) && rawChain.length > 0) {
    const valid = rawChain.filter(isValidApplicationRef);
    if (valid.length === rawChain.length) {
      return valid;
    }
  }
  return [fallbackConsumer];
}

export interface DiscoveryHandlerOptions {
  rootSource: string;
  readDeployment: DeploymentStore['read'];
  /** Default phase when the request does not specify one. @default 'eager' */
  defaultPhase?: DiscoveryPhase;
  /**
   * Controls how the handler responds when the requested `sid` differs from the
   * current active snapshot's `sid`.
   * - `'latest'` (default): return HTTP 200 with the latest snapshot and
   *   `Cache-Control: no-store` so stale URLs are never cached with new data.
   * - `'reject'`: respond with HTTP 409 `MF_DEPLOYMENT_SNAPSHOT_EXPIRED`.
   * @default 'latest'
   */
  sidDriftPolicy?: SidDriftPolicy;
  /** Default snapshot projection applied to returned `moduleInfo`. */
  projection?: ProjectModuleInfoOptions | false;
  /**
   * Cache-Control header used for GET `sid`-pinned `'completion'` and `'route'`
   * responses whose lookup parameters are in the URL query string.
   * Defaults to `'public, max-age=31536000, immutable'` when `getConsumerContext`
   * is not configured, and `'private, max-age=31536000, immutable'` when
   * `getConsumerContext` is provided to prevent shared CDN cross-tenant leakage.
   */
  immutableCacheControl?: string;
  getConsumerContext?: (request: Request) =>
    | Promise<
        Partial<DeploymentDiscoveryContext> & {
          source?: string;
          deploymentId?: string;
        }
      >
    | (Partial<DeploymentDiscoveryContext> & {
        source?: string;
        deploymentId?: string;
      });
}

/**
 * Standard Web Request -> Response HTTP handler wrapping deployment reads for
 * BFF / Serverless / Edge discovery endpoints. Supports progressive phases
 * (`initial`, `completion`, `route`, `eager`), configurable `sid` drift handling
 * (returning the latest snapshot with `Cache-Control: no-store` by default, or
 * HTTP 409 when `sidDriftPolicy: 'reject'`), and immutable CDN edge caching on
 * `sid`-matched completion/route GET hits.
 */
export function createDiscoveryHandler(options: DiscoveryHandlerOptions) {
  const {
    rootSource,
    readDeployment,
    defaultPhase,
    sidDriftPolicy = 'latest',
    projection,
    immutableCacheControl,
    getConsumerContext,
  } = options;
  const effectiveImmutableCacheControl =
    immutableCacheControl ??
    (getConsumerContext
      ? DEFAULT_PRIVATE_IMMUTABLE_CACHE_CONTROL
      : DEFAULT_PUBLIC_IMMUTABLE_CACHE_CONTROL);

  return async function handleDiscoveryRequest(
    request: Request,
  ): Promise<Response> {
    try {
      let body: Record<string, unknown> = {};
      if (request.method === 'POST') {
        body = (await request.json().catch(() => ({}))) as Record<
          string,
          unknown
        >;
      }
      const url = new URL(request.url);
      const custom = getConsumerContext
        ? await getConsumerContext(request)
        : undefined;

      const source =
        custom?.source ??
        (typeof body.source === 'string' ? body.source : undefined) ??
        url.searchParams.get('source') ??
        rootSource;
      const deploymentId =
        custom?.deploymentId ??
        (typeof body.deploymentId === 'string'
          ? body.deploymentId
          : undefined) ??
        url.searchParams.get('deploymentId') ??
        undefined;

      const phase =
        custom?.phase ??
        parsePhase(body.phase) ??
        parsePhase(url.searchParams.get('phase')) ??
        defaultPhase;
      const requestedSid =
        custom?.sid ??
        (typeof body.sid === 'string' && body.sid ? body.sid : undefined) ??
        url.searchParams.get('sid') ??
        undefined;

      const queryAssetsMode =
        parseAssetsMode(body.assetsMode) ??
        parseAssetsMode(url.searchParams.get('assetsMode'));
      const queryIncludeShared =
        parseOptionalBoolean(body.includeShared) ??
        parseOptionalBoolean(url.searchParams.get('includeShared'));

      const effectiveProjection: ProjectModuleInfoOptions | false | undefined =
        projection === false
          ? false
          : queryAssetsMode !== undefined || queryIncludeShared !== undefined
            ? {
                ...(projection || {}),
                ...(queryAssetsMode !== undefined
                  ? { assetsMode: queryAssetsMode }
                  : {}),
                ...(queryIncludeShared !== undefined
                  ? { includeShared: queryIncludeShared }
                  : {}),
              }
            : projection;

      const consumer =
        custom?.consumer ??
        (isValidApplicationRef(body.consumer) ? body.consumer : null);

      const parentMountId =
        custom?.parentMountId ??
        (typeof body.parentMountId === 'string'
          ? body.parentMountId
          : undefined) ??
        url.searchParams.get('parentMountId') ??
        undefined;

      const ctx: DeploymentDiscoveryContext = {
        consumer,
        pathname:
          custom?.pathname ??
          (typeof body.pathname === 'string' ? body.pathname : undefined) ??
          url.searchParams.get('pathname') ??
          '/',
        search:
          custom?.search ??
          (typeof body.search === 'string' ? body.search : undefined) ??
          url.searchParams.get('search') ??
          '',
        basename:
          custom?.basename ??
          (typeof body.basename === 'string' ? body.basename : undefined) ??
          url.searchParams.get('basename') ??
          '/',
        mountId:
          custom?.mountId ??
          (typeof body.mountId === 'string' ? body.mountId : undefined) ??
          url.searchParams.get('mountId') ??
          'root',
        ...(parentMountId ? { parentMountId } : {}),
        ...(phase ? { phase } : {}),
        ...(requestedSid ? { sid: requestedSid } : {}),
        signal: request.signal,
      };

      let result: DeploymentClientResult;
      if (!consumer) {
        const client = createDeploymentClient({
          rootSource: source,
          rootDeploymentId: deploymentId,
          readDeployment,
          projection: effectiveProjection,
          strictSid: sidDriftPolicy === 'reject',
        });
        result = await client.getApplications(ctx);
      } else {
        // Resolve nested child deployments statelessly from the root deployment
        // along `consumerChain` so serverless/multi-pod handlers require zero
        // cross-request memory while preserving fixedChildren and sid validation.
        const chain = parseConsumerChain(body.consumerChain, consumer);
        let currentSnapshot = await readDeployment({
          source,
          deploymentId,
          signal: request.signal,
        });
        if (!currentSnapshot) {
          if (deploymentId) {
            throw new DeploymentSnapshotExpiredError(
              `Pinned root deployment "${source}@${deploymentId}" could not be restored.`,
              { source },
            );
          }
          throw new Error(`Unknown root deployment source "${source}".`);
        }
        let currentSource = source;
        let currentPinned = false;
        for (const hop of chain) {
          const resolved = await resolveChildSnapshotStep({
            parentSources: currentSnapshot.sources || {},
            parentFixedChildren: currentSnapshot.fixedChildren,
            parentBundledChildren: currentSnapshot.bundledChildren,
            parentLabel: `source "${currentSource}"`,
            consumer: hop,
            readDeployment,
            signal: request.signal,
          });
          currentSnapshot = resolved.snapshot;
          currentSource = resolved.childSource.source;
          currentPinned = resolved.pinned;
        }
        if (
          sidDriftPolicy === 'reject' &&
          !currentPinned &&
          requestedSid !== undefined &&
          currentSnapshot.sid !== undefined &&
          requestedSid !== currentSnapshot.sid
        ) {
          throw new DeploymentSnapshotExpiredError(
            `Deployment source "${currentSource}" changed from sid "${requestedSid}" to "${currentSnapshot.sid}".`,
            {
              source: currentSource,
              expectedSid: requestedSid,
              receivedSid: currentSnapshot.sid,
            },
          );
        }
        result = formatDeploymentResult(
          currentSnapshot,
          ctx,
          effectiveProjection,
        );
      }
      const isImmutableEdgeCacheable = Boolean(
        request.method === 'GET' &&
        requestedSid &&
        result.sid === requestedSid &&
        (phase === 'completion' || phase === 'route') &&
        url.searchParams.get('sid') === requestedSid &&
        url.searchParams.get('phase') === phase &&
        (phase !== 'route' || url.searchParams.has('pathname')),
      );

      return new Response(JSON.stringify(result), {
        status: 200,
        headers: {
          'content-type': 'application/json',
          'cache-control': isImmutableEdgeCacheable
            ? effectiveImmutableCacheControl
            : 'no-store',
        },
      });
    } catch (error) {
      const isExpired = isSnapshotExpiredError(error);
      const expired = isExpired ? error : undefined;
      return new Response(
        JSON.stringify({
          error: error instanceof Error ? error.message : String(error),
          ...(isExpired
            ? {
                code: SNAPSHOT_EXPIRED_CODE,
                ...(expired?.source ? { source: expired.source } : {}),
                ...(expired?.expectedSid
                  ? { expectedSid: expired.expectedSid }
                  : {}),
                ...(expired?.receivedSid
                  ? { receivedSid: expired.receivedSid }
                  : {}),
              }
            : {}),
        }),
        {
          status: isExpired ? 409 : 400,
          headers: {
            'content-type': 'application/json',
            'cache-control': 'no-store',
          },
        },
      );
    }
  };
}
