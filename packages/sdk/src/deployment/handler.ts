import {
  createDeploymentClient,
  DeploymentSnapshotExpiredError,
  SNAPSHOT_EXPIRED_CODE,
} from './client';
import type {
  DeploymentApplicationRef,
  DeploymentDiscoveryContext,
  DeploymentStore,
  DiscoveryPhase,
  ProjectModuleInfoOptions,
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

export interface DiscoveryHandlerOptions {
  rootSource: string;
  readDeployment: DeploymentStore['read'];
  /** Default phase when the request does not specify one. @default 'eager' */
  defaultPhase?: DiscoveryPhase;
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
 * (`initial`, `completion`, `route`, `eager`), `sid` validation (HTTP 409 on
 * drift), and immutable CDN edge caching on `sid`-bound completion/route hits.
 */
export function createDiscoveryHandler(options: DiscoveryHandlerOptions) {
  const {
    rootSource,
    readDeployment,
    defaultPhase,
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

      const client = createDeploymentClient({
        rootSource: source,
        rootDeploymentId: deploymentId,
        readDeployment,
        projection: effectiveProjection,
      });

      const consumer =
        custom?.consumer ??
        (body.consumer && typeof body.consumer === 'object'
          ? (body.consumer as DeploymentApplicationRef)
          : null);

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
        ...(phase ? { phase } : {}),
        ...(requestedSid ? { sid: requestedSid } : {}),
        signal: request.signal,
      };

      const result = await client.getApplications(ctx);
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
      const isExpired = Boolean(
        error &&
        typeof error === 'object' &&
        (error as { code?: unknown }).code === SNAPSHOT_EXPIRED_CODE,
      );
      const expired = isExpired
        ? (error as DeploymentSnapshotExpiredError)
        : undefined;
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
