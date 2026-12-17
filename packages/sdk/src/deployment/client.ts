import { childSourceKey } from './computeSnapshot';
import { projectDeploymentSnapshot } from './projectSnapshot';
import type {
  DeploymentApplicationRef,
  DeploymentChildSource,
  DeploymentClient,
  DeploymentClientOptions,
  DeploymentClientResult,
  DeploymentDiscoveryContext,
  DeploymentSnapshot,
  DeploymentStore,
  HttpDeploymentClientOptions,
  ProjectModuleInfoOptions,
} from './types';

export const SNAPSHOT_EXPIRED_CODE = 'MF_DEPLOYMENT_SNAPSHOT_EXPIRED';

export class DeploymentSnapshotExpiredError extends Error {
  readonly code = SNAPSHOT_EXPIRED_CODE;
  readonly source?: string;
  readonly expectedSid?: string;
  readonly receivedSid?: string;

  constructor(
    message = 'Deployment snapshot has expired.',
    options: {
      source?: string;
      expectedSid?: string;
      receivedSid?: string;
      cause?: unknown;
    } = {},
  ) {
    super(
      message,
      options.cause !== undefined ? { cause: options.cause } : undefined,
    );
    this.name = 'SnapshotExpiredError';
    this.source = options.source;
    this.expectedSid = options.expectedSid;
    this.receivedSid = options.receivedSid;
  }
}

export function isSnapshotExpiredError(
  error: unknown,
): error is DeploymentSnapshotExpiredError {
  return (
    error instanceof DeploymentSnapshotExpiredError ||
    Boolean(
      error &&
      typeof error === 'object' &&
      (error as { code?: unknown }).code === SNAPSHOT_EXPIRED_CODE,
    )
  );
}

interface SidLedger {
  getExpected(
    bucket: string,
    transactionId?: string,
    explicitSid?: string,
  ): string | undefined;
  getEpoch(bucket: string, seedSid?: string): number;
  assertMatches(
    bucket: string,
    receivedSid: string | undefined,
    options: {
      transactionId?: string;
      explicitSid?: string;
      source?: string;
      label?: string;
    },
  ): void;
  stage(
    bucket: string,
    sid: string | undefined,
    transactionId?: string,
    requestEpoch?: number,
  ): void;
  commit(transactionId: string): void;
  discard(transactionId: string): void;
  dehydrate(): Record<string, string>;
  hydrate(raw: unknown): void;
}

/**
 * Shared transactional SID ledger for direct and HTTP deployment clients.
 * Read priority is always: explicit request `sid` > committed `acceptedSids` > current tx `stagedSids`.
 */
function createSidLedger(): SidLedger {
  const accepted = new Map<string, string>();
  const epochs = new Map<string, number>();
  const sidEpochs = new Map<string, Map<string, number>>();
  const staged = new Map<
    string,
    Map<string, { sid: string; requestEpoch?: number }>
  >();

  const recordAccepted = (bucket: string, sid: string) => {
    const prev = accepted.get(bucket);
    let nextEpoch = epochs.get(bucket) ?? 0;
    if (prev !== sid) {
      nextEpoch += 1;
      epochs.set(bucket, nextEpoch);
      accepted.set(bucket, sid);
    } else if (nextEpoch === 0) {
      nextEpoch = 1;
      epochs.set(bucket, nextEpoch);
    }
    let history = sidEpochs.get(bucket);
    if (!history) {
      history = new Map();
      sidEpochs.set(bucket, history);
    }
    history.set(sid, nextEpoch);
  };

  const isStaleConcurrent = (
    bucket: string,
    requestEpoch: number | undefined,
    sid: string | undefined,
  ): boolean => {
    if (requestEpoch === undefined) return false;
    const currentSid = accepted.get(bucket);
    const currentEpoch = epochs.get(bucket) ?? 0;
    if (!currentSid || currentEpoch <= requestEpoch) return false;
    if (sid === undefined) return true;
    if (sid === currentSid) return false;
    const recorded = sidEpochs.get(bucket)?.get(sid);
    return recorded !== undefined && recorded < currentEpoch;
  };

  const getExpected = (
    bucket: string,
    transactionId?: string,
    explicitSid?: string,
  ): string | undefined => {
    if (explicitSid !== undefined) return explicitSid;
    const committed = accepted.get(bucket);
    if (committed !== undefined) return committed;
    if (transactionId) {
      return staged.get(transactionId)?.get(bucket)?.sid;
    }
    return undefined;
  };

  return {
    getExpected,
    getEpoch(bucket, seedSid) {
      if (!accepted.has(bucket) && seedSid) {
        recordAccepted(bucket, seedSid);
      }
      return epochs.get(bucket) ?? 0;
    },
    assertMatches(bucket, receivedSid, options) {
      const expectedSid = getExpected(
        bucket,
        options.transactionId,
        options.explicitSid,
      );
      if (
        expectedSid !== undefined &&
        receivedSid !== undefined &&
        expectedSid !== receivedSid
      ) {
        throw new DeploymentSnapshotExpiredError(
          `${options.label ?? `Deployment source "${bucket}"`} changed from sid "${expectedSid}" to "${receivedSid}".`,
          {
            source: options.source ?? bucket,
            expectedSid,
            receivedSid,
          },
        );
      }
    },
    stage(bucket, sid, transactionId, requestEpoch) {
      if (sid === undefined) return;
      if (isStaleConcurrent(bucket, requestEpoch, sid)) {
        return;
      }
      if (!transactionId) {
        recordAccepted(bucket, sid);
        return;
      }
      let tx = staged.get(transactionId);
      if (!tx) {
        tx = new Map();
        staged.set(transactionId, tx);
      }
      tx.set(bucket, { sid, requestEpoch });
    },
    commit(transactionId) {
      const tx = staged.get(transactionId);
      if (!tx) return;
      for (const [bucket, entry] of tx) {
        if (!isStaleConcurrent(bucket, entry.requestEpoch, entry.sid)) {
          recordAccepted(bucket, entry.sid);
        }
      }
      staged.delete(transactionId);
    },
    discard(transactionId) {
      staged.delete(transactionId);
    },
    dehydrate() {
      return Object.fromEntries(accepted.entries());
    },
    hydrate(raw) {
      if (!raw || typeof raw !== 'object') return;
      for (const [bucket, sid] of Object.entries(
        raw as Record<string, unknown>,
      )) {
        if (typeof sid === 'string') {
          recordAccepted(bucket, sid);
        }
      }
    },
  };
}

export interface ResolvedChildStep {
  childSource: DeploymentChildSource;
  snapshot: DeploymentSnapshot;
  pinned: boolean;
}

/**
 * Resolve one child hop from a parent snapshot's `sources` / `fixedChildren` /
 * `bundledChildren` index and validate consumer manifest compatibility.
 */
export async function resolveChildSnapshotStep(params: {
  parentSources: Record<string, DeploymentChildSource>;
  parentFixedChildren?: Record<string, DeploymentSnapshot>;
  parentBundledChildren?: Record<string, DeploymentSnapshot>;
  parentLabel: string;
  consumer: DeploymentApplicationRef;
  readDeployment: DeploymentStore['read'];
  signal?: AbortSignal;
}): Promise<ResolvedChildStep> {
  const {
    parentSources,
    parentFixedChildren,
    parentBundledChildren,
    parentLabel,
    consumer,
    readDeployment,
    signal,
  } = params;

  const key = childSourceKey(
    consumer.moduleName,
    consumer.expose,
    consumer.versionOrUrl,
  );
  const childSource = parentSources[key];
  if (!childSource) {
    throw new Error(
      `Unknown child deployment source for "${consumer.moduleName}" (${consumer.expose}) under ${parentLabel}.`,
    );
  }

  // Serve pinned child snapshots directly from parent deployment without drifting.
  const embeddedFixed = parentFixedChildren?.[key];
  if (embeddedFixed) {
    return {
      childSource,
      snapshot: embeddedFixed,
      pinned: true,
    };
  }

  // Serve full-delivery pre-bundled child snapshots without extra network calls,
  // while preserving independent source `sid` consistency checks.
  const embeddedBundled = parentBundledChildren?.[key];
  const childSnapshot =
    embeddedBundled ??
    (await readDeployment({
      source: childSource.source,
      deploymentId: childSource.deploymentId,
      signal,
    }));
  if (!childSnapshot) {
    if (childSource.deploymentId) {
      throw new DeploymentSnapshotExpiredError(
        `Pinned child deployment "${childSource.source}@${childSource.deploymentId}" could not be restored.`,
        { source: childSource.source },
      );
    }
    throw new Error(`Unknown child deployment source "${childSource.source}".`);
  }

  if (
    childSnapshot.consumerManifestUrl &&
    childSnapshot.consumerManifestUrl !== consumer.versionOrUrl
  ) {
    throw new Error(
      `Child deployment "${childSource.source}" expects consumer manifest "${childSnapshot.consumerManifestUrl}", which does not match parent-selected "${consumer.versionOrUrl}".`,
    );
  }

  return {
    childSource,
    snapshot: childSnapshot,
    pinned: Boolean(childSource.deploymentId),
  };
}

export function formatDeploymentResult(
  snapshot: DeploymentSnapshot,
  ctx: DeploymentDiscoveryContext,
  projection?: ProjectModuleInfoOptions | false,
): DeploymentClientResult {
  const phase = ctx.phase ?? 'eager';
  return projectDeploymentSnapshot(snapshot, {
    phase,
    pathname: ctx.pathname,
    basename: ctx.basename,
    ...(projection === false
      ? { projectModuleInfo: false }
      : projection
        ? { ...projection, projectModuleInfo: true }
        : {}),
  });
}

interface HttpMountAncestry {
  consumer: DeploymentApplicationRef;
  parentMountId?: string;
}

interface MountSourceRecord {
  source: string;
  deploymentId?: string;
  sources: Record<string, DeploymentChildSource>;
  fixedChildren?: Record<string, DeploymentSnapshot>;
  bundledChildren?: Record<string, DeploymentSnapshot>;
  consumer?: DeploymentApplicationRef;
  parentMountId?: string;
  sid?: string;
}

interface SerializedClientState {
  version: 1;
  acceptedSids: Record<string, string>;
  mounts: Record<string, MountSourceRecord>;
  ancestry?: Record<string, HttpMountAncestry>;
  mountSids?: Record<string, string>;
}

/**
 * Stateful runtime client for dynamic application discovery `load(ctx)` hooks.
 * Resolves root and child deployments by source index, tracks same-source `sid`
 * values (advancing on drift by default, or throwing when `strictSid: true`),
 * and isolates staging transactions until commit/discard.
 */
export function createDeploymentClient(
  options: DeploymentClientOptions,
): DeploymentClient {
  const {
    rootSource,
    rootDeploymentId,
    readDeployment,
    projection,
    strictSid = false,
  } = options;

  const sidLedger = createSidLedger();
  const committedMounts = new Map<string, MountSourceRecord>();
  const stagedMounts = new Map<string, Map<string, MountSourceRecord>>();

  // Mount records intentionally prefer current transaction staging over committed state.
  const getMountRecord = (
    mountId: string,
    transactionId?: string,
  ): MountSourceRecord | undefined => {
    if (transactionId) {
      const staged = stagedMounts.get(transactionId)?.get(mountId);
      if (staged) return staged;
    }
    return committedMounts.get(mountId);
  };

  const stageMountRecord = (
    mountId: string,
    record: MountSourceRecord,
    sid: string | undefined,
    transactionId?: string,
    requestEpoch?: number,
  ) => {
    if (!transactionId) {
      committedMounts.set(mountId, record);
    } else {
      let txMounts = stagedMounts.get(transactionId);
      if (!txMounts) {
        txMounts = new Map();
        stagedMounts.set(transactionId, txMounts);
      }
      txMounts.set(mountId, record);
    }
    sidLedger.stage(record.source, sid, transactionId, requestEpoch);
  };

  const getApplications = (async (
    ctx: DeploymentDiscoveryContext,
  ): Promise<DeploymentClientResult> => {
    ctx.signal?.throwIfAborted();

    if (!ctx.consumer) {
      const requestEpoch = sidLedger.getEpoch(rootSource, ctx.sid);
      const snapshot = await readDeployment({
        source: rootSource,
        deploymentId: rootDeploymentId,
        signal: ctx.signal,
      });
      if (!snapshot) {
        if (rootDeploymentId) {
          throw new DeploymentSnapshotExpiredError(
            `Pinned root deployment "${rootSource}@${rootDeploymentId}" could not be restored.`,
            { source: rootSource },
          );
        }
        throw new Error(`Unknown root deployment source "${rootSource}".`);
      }
      if (strictSid) {
        sidLedger.assertMatches(rootSource, snapshot.sid, {
          transactionId: ctx.transactionId,
          explicitSid: ctx.sid,
        });
      }
      stageMountRecord(
        ctx.mountId,
        {
          source: rootSource,
          deploymentId: rootDeploymentId,
          sources: snapshot.sources || {},
          fixedChildren: snapshot.fixedChildren,
          bundledChildren: snapshot.bundledChildren,
          sid: snapshot.sid,
        },
        snapshot.sid,
        ctx.transactionId,
        requestEpoch,
      );
      return formatDeploymentResult(snapshot, ctx, projection);
    }

    const parentRecord = ctx.parentMountId
      ? getMountRecord(ctx.parentMountId, ctx.transactionId)
      : undefined;
    if (!parentRecord) {
      throw new Error(
        `No deployment source context found for parent mount "${ctx.parentMountId ?? ''}" when discovering "${ctx.consumer.moduleName}".`,
      );
    }

    const {
      childSource,
      snapshot: childSnapshot,
      pinned,
    } = await resolveChildSnapshotStep({
      parentSources: parentRecord.sources,
      parentFixedChildren: parentRecord.fixedChildren,
      parentBundledChildren: parentRecord.bundledChildren,
      parentLabel: `mount "${ctx.parentMountId}"`,
      consumer: ctx.consumer,
      readDeployment,
      signal: ctx.signal,
    });

    // Only compare sid within the same independent (unpinned) source.
    if (strictSid && !pinned) {
      sidLedger.assertMatches(childSource.source, childSnapshot.sid, {
        transactionId: ctx.transactionId,
        explicitSid: ctx.sid,
      });
    }

    const effectiveSid = pinned ? undefined : childSnapshot.sid;
    stageMountRecord(
      ctx.mountId,
      {
        source: childSource.source,
        deploymentId: childSource.deploymentId,
        sources: childSnapshot.sources || {},
        fixedChildren: childSnapshot.fixedChildren,
        bundledChildren: childSnapshot.bundledChildren,
        consumer: ctx.consumer,
        ...(ctx.parentMountId ? { parentMountId: ctx.parentMountId } : {}),
        ...(effectiveSid !== undefined ? { sid: effectiveSid } : {}),
      },
      effectiveSid,
      ctx.transactionId,
    );

    return formatDeploymentResult(childSnapshot, ctx, projection);
  }) as DeploymentClient['getApplications'];

  const lifecycle = {
    onCommit(transactionId: string) {
      const txMounts = stagedMounts.get(transactionId);
      if (txMounts) {
        for (const [mountId, record] of txMounts) {
          committedMounts.set(mountId, record);
        }
        stagedMounts.delete(transactionId);
      }
      sidLedger.commit(transactionId);
    },
    onDiscard(transactionId: string) {
      stagedMounts.delete(transactionId);
      sidLedger.discard(transactionId);
    },
    dehydrate(): SerializedClientState {
      // Omit raw `fixedChildren` / `bundledChildren` snapshot payloads from SSR
      // hydration state so HTML scripts stay slim; `sources` retains exact
      // `source` + pinned `deploymentId` pointers, and `ancestry` / `mountSids`
      // allow browser `createHttpDeploymentClient` to hydrate 3+ layer chains seamlessly.
      const mounts: Record<string, MountSourceRecord> = {};
      const ancestry: Record<string, HttpMountAncestry> = {};
      const mountSids: Record<string, string> = {};
      const acceptedBySource = sidLedger.dehydrate();
      for (const [mountId, record] of committedMounts.entries()) {
        const sid =
          record.sid ??
          (record.deploymentId ? undefined : acceptedBySource[record.source]);
        mounts[mountId] = {
          source: record.source,
          ...(record.deploymentId ? { deploymentId: record.deploymentId } : {}),
          sources: record.sources,
          ...(record.consumer ? { consumer: record.consumer } : {}),
          ...(record.parentMountId
            ? { parentMountId: record.parentMountId }
            : {}),
          ...(sid !== undefined ? { sid } : {}),
        };
        if (record.consumer) {
          ancestry[mountId] = {
            consumer: record.consumer,
            ...(record.parentMountId
              ? { parentMountId: record.parentMountId }
              : {}),
          };
        }
        if (sid !== undefined) {
          mountSids[mountId] = sid;
        }
      }
      return {
        version: 1,
        acceptedSids: acceptedBySource,
        mounts,
        ...(Object.keys(ancestry).length > 0 ? { ancestry } : {}),
        ...(Object.keys(mountSids).length > 0 ? { mountSids } : {}),
      };
    },
    hydrate(raw: unknown) {
      if (!raw || typeof raw !== 'object') return;
      const state = raw as SerializedClientState;
      if (state.version !== 1) return;
      sidLedger.hydrate(state.acceptedSids);
      if (state.mounts && typeof state.mounts === 'object') {
        for (const [mountId, record] of Object.entries(state.mounts)) {
          if (record && typeof record === 'object') {
            committedMounts.set(mountId, record);
          }
        }
      }
    },
  };

  return {
    getApplications,
    lifecycle,
  };
}

interface SerializedHttpClientState {
  version: 1;
  acceptedSids: Record<string, string>;
  ancestry?: Record<string, HttpMountAncestry>;
  mountSids?: Record<string, string>;
  mounts?: Record<string, Partial<MountSourceRecord>>;
}

/**
 * Browser / Edge HTTP client paired with `createDiscoveryHandler`.
 * Sends GET requests for root discovery (enabling immutable CDN edge caching on
 * `sid`-bound `completion` and `route` phases), forwards `ctx.priority` to
 * `fetch(..., { priority })`, sends stateless `consumerChain` ancestry for nested
 * child discovery, and maps HTTP 409 `SNAPSHOT_EXPIRED_CODE` to
 * `DeploymentSnapshotExpiredError`.
 */
export function createHttpDeploymentClient(
  options: HttpDeploymentClientOptions,
): DeploymentClient {
  const {
    endpoint,
    baseUrl,
    source,
    deploymentId,
    fetch: customFetch,
    headers,
    assetsMode,
    includeShared,
    strictSid = false,
  } = options;

  const sidLedger = createSidLedger();
  const committedAncestry = new Map<string, HttpMountAncestry>();
  const stagedAncestry = new Map<string, Map<string, HttpMountAncestry>>();

  const sidBucketKey = (ctx: DeploymentDiscoveryContext) =>
    ctx.mountId || 'root';

  const getAncestry = (
    mountId: string,
    transactionId?: string,
  ): HttpMountAncestry | undefined => {
    if (transactionId) {
      const staged = stagedAncestry.get(transactionId)?.get(mountId);
      if (staged) return staged;
    }
    return committedAncestry.get(mountId);
  };

  const stageAncestry = (
    mountId: string,
    entry: HttpMountAncestry,
    transactionId?: string,
  ) => {
    if (!transactionId) {
      committedAncestry.set(mountId, entry);
      return;
    }
    let tx = stagedAncestry.get(transactionId);
    if (!tx) {
      tx = new Map();
      stagedAncestry.set(transactionId, tx);
    }
    tx.set(mountId, entry);
  };

  const buildConsumerChain = (
    ctx: DeploymentDiscoveryContext,
  ): DeploymentApplicationRef[] => {
    if (!ctx.consumer) return [];
    const chain: DeploymentApplicationRef[] = [ctx.consumer];
    const visited = new Set<string>([ctx.mountId]);
    let cursor = ctx.parentMountId;
    while (cursor && !visited.has(cursor)) {
      visited.add(cursor);
      const ancestor = getAncestry(cursor, ctx.transactionId);
      if (!ancestor) break;
      chain.unshift(ancestor.consumer);
      cursor = ancestor.parentMountId;
    }
    return chain;
  };

  const getApplications = (async (
    ctx: DeploymentDiscoveryContext,
  ): Promise<DeploymentClientResult> => {
    ctx.signal?.throwIfAborted();
    const fetchImpl = customFetch ?? globalThis.fetch;
    if (typeof fetchImpl !== 'function') {
      throw new Error(
        'createHttpDeploymentClient requires a global or custom fetch implementation.',
      );
    }

    const bucket = sidBucketKey(ctx);
    const expectedSid = sidLedger.getExpected(
      bucket,
      ctx.transactionId,
      ctx.sid,
    );
    const requestEpoch = sidLedger.getEpoch(bucket, expectedSid);
    const isAbsoluteEndpoint = /^https?:\/\//i.test(endpoint);
    const hasBrowserOrigin =
      typeof window !== 'undefined' &&
      Boolean(window.location?.origin) &&
      window.location.origin !== 'null';
    const resolvedBaseUrl = isAbsoluteEndpoint
      ? undefined
      : baseUrl || (hasBrowserOrigin ? window.location.origin : undefined);
    if (!isAbsoluteEndpoint && !resolvedBaseUrl && !customFetch) {
      throw new Error(
        `createHttpDeploymentClient requires an absolute endpoint URL or a trusted "baseUrl" option outside browsers (received "${endpoint}").`,
      );
    }
    const url = new URL(endpoint, resolvedBaseUrl || 'http://localhost');

    if (source) url.searchParams.set('source', source);
    if (deploymentId) url.searchParams.set('deploymentId', deploymentId);
    if (ctx.phase) url.searchParams.set('phase', ctx.phase);
    if (expectedSid) url.searchParams.set('sid', expectedSid);
    if (ctx.phase !== 'completion') {
      url.searchParams.set('pathname', ctx.pathname || '/');
      if (ctx.search) {
        url.searchParams.set('search', ctx.search);
      }
      if (ctx.basename && ctx.basename !== '/') {
        url.searchParams.set('basename', ctx.basename);
      }
    }
    if (assetsMode) url.searchParams.set('assetsMode', assetsMode);
    if (includeShared !== undefined) {
      url.searchParams.set('includeShared', String(includeShared));
    }

    const requestUrl =
      isAbsoluteEndpoint || Boolean(baseUrl)
        ? url.toString()
        : `${url.pathname}${url.search}${url.hash}`;

    const consumerChain = ctx.consumer ? buildConsumerChain(ctx) : undefined;
    const requestInit: RequestInit & { priority?: string } = {
      method: ctx.consumer ? 'POST' : 'GET',
      headers: {
        ...(ctx.consumer ? { 'content-type': 'application/json' } : {}),
        ...(headers || {}),
      },
      ...(ctx.signal ? { signal: ctx.signal } : {}),
      ...(ctx.priority ? { priority: ctx.priority } : {}),
      ...(ctx.consumer
        ? {
            body: JSON.stringify({
              consumer: ctx.consumer,
              consumerChain,
              pathname: ctx.pathname,
              search: ctx.search,
              basename: ctx.basename,
              mountId: ctx.mountId,
              parentMountId: ctx.parentMountId,
              phase: ctx.phase,
              sid: expectedSid,
              ...(source ? { source } : {}),
              ...(deploymentId ? { deploymentId } : {}),
              ...(assetsMode ? { assetsMode } : {}),
              ...(includeShared !== undefined ? { includeShared } : {}),
            }),
          }
        : {}),
    };

    const response = await fetchImpl(requestUrl, requestInit);
    const payload = (await response.json().catch(() => ({}))) as Record<
      string,
      unknown
    >;

    if (response.status === 409 || payload?.code === SNAPSHOT_EXPIRED_CODE) {
      throw new DeploymentSnapshotExpiredError(
        typeof payload?.error === 'string'
          ? payload.error
          : 'Deployment snapshot has expired.',
        {
          source: typeof payload?.source === 'string' ? payload.source : source,
          expectedSid:
            typeof payload?.expectedSid === 'string'
              ? payload.expectedSid
              : expectedSid,
          receivedSid:
            typeof payload?.receivedSid === 'string'
              ? payload.receivedSid
              : undefined,
        },
      );
    }

    if (!response.ok) {
      throw new Error(
        typeof payload?.error === 'string'
          ? payload.error
          : `Discovery endpoint failed with HTTP ${response.status}`,
      );
    }

    const result = payload as unknown as DeploymentClientResult;
    if (strictSid) {
      sidLedger.assertMatches(bucket, result.sid, {
        transactionId: ctx.transactionId,
        explicitSid: ctx.sid,
        source,
        label: `Deployment mount "${bucket}"`,
      });
    }

    sidLedger.stage(bucket, result.sid, ctx.transactionId, requestEpoch);
    if (ctx.consumer) {
      stageAncestry(
        ctx.mountId,
        {
          consumer: ctx.consumer,
          ...(ctx.parentMountId ? { parentMountId: ctx.parentMountId } : {}),
        },
        ctx.transactionId,
      );
    }
    return result;
  }) as DeploymentClient['getApplications'];

  return {
    getApplications,
    lifecycle: {
      onCommit(transactionId: string) {
        sidLedger.commit(transactionId);
        const txAncestry = stagedAncestry.get(transactionId);
        if (txAncestry) {
          for (const [mountId, entry] of txAncestry) {
            committedAncestry.set(mountId, entry);
          }
          stagedAncestry.delete(transactionId);
        }
      },
      onDiscard(transactionId: string) {
        sidLedger.discard(transactionId);
        stagedAncestry.delete(transactionId);
      },
      dehydrate(): SerializedHttpClientState {
        return {
          version: 1,
          acceptedSids: sidLedger.dehydrate(),
          ...(committedAncestry.size > 0
            ? { ancestry: Object.fromEntries(committedAncestry.entries()) }
            : {}),
        };
      },
      hydrate(raw: unknown) {
        if (!raw || typeof raw !== 'object') return;
        const state = raw as SerializedHttpClientState;
        if (state.version !== 1) return;
        // When hydrating from SSR `createDeploymentClient.dehydrate()`, prefer
        // mountId-bucketed `mountSids` over source-bucketed `acceptedSids`.
        sidLedger.hydrate(state.mountSids ?? state.acceptedSids);
        if (state.ancestry && typeof state.ancestry === 'object') {
          for (const [mountId, entry] of Object.entries(state.ancestry)) {
            if (entry && typeof entry === 'object' && entry.consumer) {
              committedAncestry.set(mountId, entry);
            }
          }
        } else if (state.mounts && typeof state.mounts === 'object') {
          for (const [mountId, record] of Object.entries(state.mounts)) {
            if (record && typeof record === 'object' && record.consumer) {
              committedAncestry.set(mountId, {
                consumer: record.consumer,
                ...(record.parentMountId
                  ? { parentMountId: record.parentMountId }
                  : {}),
              });
            }
          }
        }
      },
    },
  };
}

/**
 * In-memory atomic DeploymentStore reference implementation for tests, local
 * development, and custom adapters.
 */
export function createMemoryDeploymentStore(): DeploymentStore {
  const snapshots = new Map<string, Map<string, DeploymentSnapshot>>();
  const activeIds = new Map<string, string>();
  let sequence = 0;

  return {
    async save(source, deployment) {
      let bucket = snapshots.get(source);
      if (!bucket) {
        bucket = new Map();
        snapshots.set(source, bucket);
      }
      const deploymentId = `dep_${++sequence}`;
      bucket.set(
        deploymentId,
        JSON.parse(JSON.stringify(deployment)) as DeploymentSnapshot,
      );
      return deploymentId;
    },
    async read({ source, deploymentId, signal }) {
      signal?.throwIfAborted();
      const bucket = snapshots.get(source);
      if (!bucket) return undefined;
      const targetId = deploymentId ?? activeIds.get(source);
      if (!targetId) return undefined;
      const found = bucket.get(targetId);
      return found
        ? (JSON.parse(JSON.stringify(found)) as DeploymentSnapshot)
        : undefined;
    },
    async activate(source, deploymentId) {
      const bucket = snapshots.get(source);
      if (!bucket || !bucket.has(deploymentId)) {
        throw new Error(
          `Cannot activate unknown deployment "${deploymentId}" for source "${source}".`,
        );
      }
      activeIds.set(source, deploymentId);
    },
    async list(source) {
      const bucket = snapshots.get(source);
      if (!bucket) return [];
      const current = activeIds.get(source);
      return [...bucket.entries()].map(([deploymentId, snapshot]) => ({
        deploymentId,
        active: deploymentId === current,
        ...(snapshot.sid ? { sid: snapshot.sid } : {}),
      }));
    },
  };
}
