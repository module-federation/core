import * as React from 'react';
import type { BridgeOperationContext } from '@module-federation/bridge-shared';
import type {
  BridgeProvider,
  CreateRootOptions,
  DestroyParams,
  HydrateParams,
  RenderParams,
  Root,
} from './types';
import { federationRuntime } from './provider/plugin';
import { BRIDGE_ROUTING } from './provider/routing';
import { RscShell, type RscPayload } from './provider/rsc-shell';
import { fetchBridgeService } from './service/fetch';
import { decodeFlightChunk } from './ssr-stream/flight-encoding';
import { bridgeIdentifierPrefix } from './ssr-stream/identity';

export { BRIDGE_RSC_SNAPSHOT_PROTOCOL, RscShell } from './provider/rsc-shell';
export type { RscPayload } from './provider/rsc-shell';

export interface BridgeRscFlightResponse {
  flight: ReadableStream<Uint8Array>;
  stylesheets?: string[];
  abort?: (reason?: unknown) => void;
}

export interface BridgeRscClientProviderParams {
  /** Mark this expose as a Service App for static MF manifest discovery. */
  isService?: boolean;
  /**
   * Decode a browser Flight stream into a React node / thenable.
   * Typically `createFromReadableStream` from `react-server-dom-rspack/client.browser`.
   */
  decodeRscStream: (
    stream: ReadableStream<Uint8Array>,
    info?: RenderParams,
  ) => RscPayload;
  /** `hydrateRoot` from `react-dom/client` (resolved via Producer's shared/fallback ReactDOM). */
  hydrateRoot: (
    container: Element,
    children: React.ReactNode,
    options?: CreateRootOptions,
  ) => Root;
  /** `createRoot` from `react-dom/client` (resolved via Producer's shared/fallback ReactDOM). */
  createRoot: (container: Element, options?: CreateRootOptions) => Root;
  defaultRootOptions?: CreateRootOptions;
  /**
   * Optional custom pure-Flight fetcher for CSR mounts and mounted prop updates.
   * Defaults to calling the same-origin Bridge Service ingress with `acceptMode: 'flight'`.
   */
  fetchFlight?: (
    info: RenderParams,
    signal: AbortSignal,
  ) => Promise<BridgeRscFlightResponse>;
}

type RootEntry = {
  root?: Root;
  hydrating: boolean;
  disposed: boolean;
  shellMarker?: string;
  identifierPrefix?: string;
  setPayload?: React.Dispatch<React.SetStateAction<RscPayload>>;
  pendingPayload?: RscPayload;
  abortHydrate?: () => void;
  /** Cancels an in-flight `render()` request BEFORE its payload is handed to React. */
  abortPending?: () => void;
  /** Streams whose payloads have already been handed to React, keyed in insertion order. */
  liveStreams: Map<RscPayload, () => void>;
};

let refreshSequence = 0;

function isThenable(value: unknown): value is PromiseLike<React.ReactNode> {
  return (
    value !== null &&
    (typeof value === 'object' || typeof value === 'function') &&
    typeof (value as PromiseLike<React.ReactNode>).then === 'function'
  );
}

async function resolveShellPayload(
  payload: RscPayload,
  signal?: AbortSignal,
): Promise<React.ReactNode> {
  if (!isThenable(payload)) return payload;
  if (!signal) return await payload;
  if (signal.aborted) return null;
  return await new Promise<React.ReactNode>((resolve, reject) => {
    const onAbort = () =>
      reject(signal.reason || new Error('Bridge RSC payload aborted'));
    signal.addEventListener('abort', onAbort, { once: true });
    Promise.resolve(payload).then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

function extractBusinessProps(info: RenderParams): Record<string, unknown> {
  const {
    moduleName: _moduleName,
    dom: _dom,
    basename: _basename,
    memoryRoute: _memoryRoute,
    [BRIDGE_ROUTING]: _routing,
    rootOptions: _rootOptions,
    snapshot: _snapshot,
    updates: _updates,
    flight: _flight,
    service: _service,
    signal: _signal,
    fallback: _fallback,
    ...props
  } = info;
  return props;
}

function readShellMarker(snapshot: unknown): string | undefined {
  if (
    snapshot &&
    typeof snapshot === 'object' &&
    !Array.isArray(snapshot) &&
    typeof (snapshot as { shellMarker?: unknown }).shellMarker === 'string'
  ) {
    return (snapshot as { shellMarker: string }).shellMarker;
  }
  return undefined;
}

function ensureStylesheets(hrefs?: string[]): void {
  if (!hrefs?.length || typeof document === 'undefined') return;
  const nonce =
    document.querySelector<HTMLScriptElement>('script[nonce]')?.nonce;
  for (const href of hrefs) {
    if (!href) continue;
    let url: string;
    try {
      url = new URL(href, document.baseURI).href;
    } catch {
      continue;
    }
    const exists = Array.prototype.some.call(
      document.querySelectorAll('link[rel="stylesheet"][href]'),
      (link: HTMLLinkElement) => link.href === url,
    );
    if (exists) continue;
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = url;
    if (nonce) link.nonce = nonce;
    document.head.appendChild(link);
  }
}

async function defaultFetchFlight(
  info: RenderParams,
  signal: AbortSignal,
  identifierPrefix: string,
): Promise<BridgeRscFlightResponse> {
  const service = info.service;
  if (!service?.url) {
    throw new Error(
      `Bridge RSC provider '${info.moduleName || 'unknown'}' requires a same-origin Service ingress for Flight requests.`,
    );
  }
  const baseHref =
    typeof location !== 'undefined' ? location.href : 'http://localhost/';
  const endpoint = new URL(service.url, baseHref);
  if (
    !service.direct &&
    typeof location !== 'undefined' &&
    endpoint.origin !== location.origin
  ) {
    throw new Error('Browser Service ingress must be same-origin.');
  }
  const routing = info[BRIDGE_ROUTING];
  const pageUrl = new URL(
    routing?.navigation?.getLocation() || baseHref,
    baseHref,
  ).href;
  const instanceId = `${info.moduleName || 'rsc'}-flight-${++refreshSequence}`;
  const rawNonce =
    typeof document !== 'undefined'
      ? document.querySelector<HTMLScriptElement>('script[nonce]')?.nonce
      : undefined;
  const nonce = rawNonce && rawNonce !== 'undefined' ? rawNonce : undefined;

  const result = await fetchBridgeService(
    {
      instanceId,
      identifierPrefix,
      url: pageUrl,
      moduleName: service.moduleName || info.moduleName,
      basename: info.basename,
      memoryRoute: info.memoryRoute,
      nonce,
      acceptMode: 'flight',
      props: extractBusinessProps(info),
      signal,
    },
    {
      url: endpoint.href,
      timeoutMs: service.timeoutMs,
      ...(service.credentials !== undefined
        ? { credentials: service.credentials }
        : {}),
      ...(service.headers !== undefined ? { headers: service.headers } : {}),
      ...(service.fetch !== undefined ? { fetch: service.fetch } : {}),
    },
  );

  if (result.mode !== 'rsc') {
    result.abort(
      new Error('Expected RSC Service response for Flight request.'),
    );
    throw new Error('Expected RSC Service response for Flight request.');
  }

  const reader = result.messages.getReader();
  const flight = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        while (true) {
          const next = await reader.read();
          if (next.done) {
            controller.close();
            reader.releaseLock();
            return;
          }
          const message = next.value;
          if (message.type === 'flight') {
            controller.enqueue(
              decodeFlightChunk(message.data, message.encoding),
            );
            return;
          }
          if (message.type === 'done') {
            controller.close();
            reader.releaseLock();
            return;
          }
        }
      } catch (error) {
        reader.releaseLock();
        controller.error(error);
      }
    },
    async cancel(reason) {
      result.abort(reason);
      await reader.cancel(reason).catch(() => {});
      reader.releaseLock();
    },
  });

  return {
    flight,
    stylesheets: result.stylesheets,
    abort: result.abort,
  };
}

function RscClientRoot({
  initialPayload,
  shellMarker,
  onRegister,
  onCommitPayload,
}: {
  initialPayload: RscPayload;
  shellMarker?: string;
  onRegister: (
    setter: React.Dispatch<React.SetStateAction<RscPayload>>,
  ) => void;
  onCommitPayload: (payload: RscPayload) => void;
}) {
  const [payload, setPayload] = React.useState<RscPayload>(
    () => initialPayload,
  );
  React.useEffect(() => {
    onRegister(setPayload);
  }, [onRegister]);
  React.useEffect(() => {
    onCommitPayload(payload);
  }, [payload, onCommitPayload]);
  return React.createElement(RscShell, { payload, marker: shellMarker });
}

function abortLiveStream(entry: RootEntry, payload: RscPayload): void {
  const abort = entry.liveStreams.get(payload);
  if (!abort) return;
  entry.liveStreams.delete(payload);
  abort();
}

function applyPayloadUpdate(entry: RootEntry, nextPayload: RscPayload): void {
  const setter = entry.setPayload;
  if (!setter) {
    if (
      entry.pendingPayload !== undefined &&
      entry.pendingPayload !== nextPayload
    ) {
      abortLiveStream(entry, entry.pendingPayload);
    }
    entry.pendingPayload = nextPayload;
    return;
  }
  const update = () => setter(() => nextPayload);
  if (typeof React.startTransition === 'function') {
    React.startTransition(update);
  } else {
    update();
  }
}

/**
 * Pure browser/WinterTC Bridge RSC Client Provider (zero Server Component code).
 *
 * - `hydrate`: consumes the initial Flight stream multiplexed with SSR HTML
 *   and hydrates the DOM subtree using the Producer's React/ReactDOM (shared
 *   with Host when compatible, or isolated fallback when incompatible).
 * - `render`: fetches a pure Flight stream (`acceptMode: 'flight'`) and either
 *   updates the hydrated root in place via `startTransition` (preserving client
 *   component state) or mounts a fresh CSR root via `createRoot`.
 * - `destroy`: aborts active Flight streams and unmounts the React root.
 */
export function createBridgeRscClientComponent<T = Record<string, unknown>>(
  params: BridgeRscClientProviderParams,
): BridgeProvider<T, Promise<void>> {
  return () => {
    const rootMap = new Map<HTMLElement, RootEntry>();
    const instance = federationRuntime.instance;

    const createRegisterHandler = (entry: RootEntry) => {
      return (setter: React.Dispatch<React.SetStateAction<RscPayload>>) => {
        entry.setPayload = setter;
        if (entry.pendingPayload !== undefined) {
          const pending = entry.pendingPayload;
          entry.pendingPayload = undefined;
          applyPayloadUpdate(entry, pending);
        }
      };
    };

    const createCommitHandler = (entry: RootEntry) => {
      return (committed: RscPayload) => {
        if (!entry.liveStreams.has(committed)) return;
        for (const [payload, abort] of entry.liveStreams) {
          if (payload === committed) break;
          if (payload === entry.pendingPayload) continue;
          entry.liveStreams.delete(payload);
          abort();
        }
      };
    };

    const disposeEntry = (entry: RootEntry) => {
      entry.disposed = true;
      entry.pendingPayload = undefined;
      entry.abortHydrate?.();
      entry.abortPending?.();
      // Unmount React BEFORE aborting live Flight streams so aborting a still-
      // streaming Suspense boundary never throws an uncaught error into the tree.
      entry.root?.unmount();
      for (const abort of entry.liveStreams.values()) {
        abort();
      }
      entry.liveStreams.clear();
    };

    return {
      async hydrate(info: HydrateParams) {
        if (info.signal?.aborted) return;
        const { dom, flight, snapshot, rootOptions, signal } = info;
        if (!flight) {
          throw new Error(
            `Bridge RSC hydration for '${info.moduleName || 'unknown'}' requires a Flight stream.`,
          );
        }
        const operationContext: BridgeOperationContext = {
          side: 'producer',
          framework: 'react',
          operation: 'render',
          reason: 'direct',
        };
        const mergedRootOptions: CreateRootOptions = {
          ...params.defaultRootOptions,
          ...rootOptions,
        };
        const shellMarker = readShellMarker(snapshot);

        const prevEntry = rootMap.get(dom);
        if (prevEntry) {
          disposeEntry(prevEntry);
          rootMap.delete(dom);
        }

        const hydrateController = new AbortController();
        const onOuterAbort = () => hydrateController.abort(signal?.reason);
        if (signal) {
          signal.addEventListener('abort', onOuterAbort, { once: true });
          if (signal.aborted) onOuterAbort();
        }

        // Register a placeholder RootEntry BEFORE awaiting the initial Flight
        // shell so concurrent `render()` calls queue onto this entry (never
        // creating a conflicting second `createRoot`) and `destroy()` calls
        // without an aborted signal cleanly cancel hydration instead of leaving
        // an orphan mount.
        const entry: RootEntry = {
          root: undefined,
          hydrating: true,
          disposed: false,
          shellMarker,
          identifierPrefix: mergedRootOptions.identifierPrefix,
          liveStreams: new Map(),
          abortHydrate: () => {
            signal?.removeEventListener('abort', onOuterAbort);
            hydrateController.abort(new Error('Bridge RSC hydration aborted'));
            void flight.cancel(hydrateController.signal.reason).catch(() => {});
          },
        };
        rootMap.set(dom, entry);

        const decoded = params.decodeRscStream(flight, info);
        let initialPayload: React.ReactNode;
        try {
          initialPayload = await resolveShellPayload(
            decoded,
            hydrateController.signal,
          );
        } catch (error) {
          signal?.removeEventListener('abort', onOuterAbort);
          entry.hydrating = false;
          entry.abortHydrate = undefined;
          if (entry.disposed || hydrateController.signal.aborted) {
            if (rootMap.get(dom) === entry && !entry.root) {
              rootMap.delete(dom);
            }
            return;
          }
          if (rootMap.get(dom) === entry && !entry.root) {
            rootMap.delete(dom);
          }
          throw error;
        }
        signal?.removeEventListener('abort', onOuterAbort);
        entry.abortHydrate = undefined;

        if (
          entry.disposed ||
          hydrateController.signal.aborted ||
          rootMap.get(dom) !== entry
        ) {
          entry.hydrating = false;
          if (rootMap.get(dom) === entry && !entry.root) {
            rootMap.delete(dom);
          }
          return;
        }

        const onRegister = createRegisterHandler(entry);
        const onCommitPayload = createCommitHandler(entry);
        entry.root = params.hydrateRoot(
          dom,
          React.createElement(RscClientRoot, {
            initialPayload,
            shellMarker,
            onRegister,
            onCommitPayload,
          }),
          mergedRootOptions,
        );
        entry.hydrating = false;

        instance?.bridgeHook?.lifecycle?.afterBridgeRender?.emit(info, {
          context: operationContext,
        });
      },

      async render(info: RenderParams) {
        if (info.signal?.aborted) return;
        const { dom, rootOptions, signal } = info;
        const existing = rootMap.get(dom);
        // Supersede any in-flight `render()` request that has not yet been
        // handed to React, but do NOT cancel an active `hydrate()` or a live
        // Flight stream already rendering inside React Suspense.
        existing?.abortPending?.();

        const controller = new AbortController();
        const onOuterAbort = () => controller.abort(signal?.reason);
        if (signal) {
          signal.addEventListener('abort', onOuterAbort, { once: true });
          if (signal.aborted) onOuterAbort();
        }
        let activeAbort: ((reason?: unknown) => void) | undefined;
        let activeFlight: ReadableStream<Uint8Array> | undefined;
        const abortStream = () => {
          signal?.removeEventListener('abort', onOuterAbort);
          const reason = new Error('Bridge RSC flight request superseded');
          if (!controller.signal.aborted) controller.abort(reason);
          activeAbort?.(reason);
          if (activeFlight && !activeFlight.locked) {
            void activeFlight.cancel(reason).catch(() => {});
          }
        };

        const mergedRootOptions: CreateRootOptions = {
          ...params.defaultRootOptions,
          ...rootOptions,
        };
        const identifierPrefix =
          existing?.identifierPrefix ||
          mergedRootOptions.identifierPrefix ||
          bridgeIdentifierPrefix(
            `${info.moduleName || 'rsc'}-${++refreshSequence}`,
            'mf-client',
          );

        const activeEntry: RootEntry =
          existing ||
          ({
            root: undefined,
            hydrating: false,
            disposed: false,
            identifierPrefix,
            abortPending: abortStream,
            liveStreams: new Map(),
          } satisfies RootEntry);
        activeEntry.abortPending = abortStream;
        if (!existing) {
          rootMap.set(dom, activeEntry);
        }

        const operationContext: BridgeOperationContext = {
          side: 'producer',
          framework: 'react',
          operation:
            existing?.root || existing?.hydrating ? 'update' : 'render',
          reason: 'direct',
        };

        const cleanupPendingCsrEntry = () => {
          if (activeEntry.abortPending === abortStream) {
            activeEntry.abortPending = undefined;
          }
          if (
            !activeEntry.hydrating &&
            !activeEntry.root &&
            rootMap.get(dom) === activeEntry &&
            !activeEntry.abortPending
          ) {
            rootMap.delete(dom);
          }
        };

        let response: BridgeRscFlightResponse;
        try {
          response = params.fetchFlight
            ? await params.fetchFlight(info, controller.signal)
            : await defaultFetchFlight(
                info,
                controller.signal,
                identifierPrefix,
              );
        } catch (error) {
          signal?.removeEventListener('abort', onOuterAbort);
          cleanupPendingCsrEntry();
          if (controller.signal.aborted || activeEntry.disposed) return;
          throw error;
        }

        activeAbort = response.abort;
        activeFlight = response.flight;
        if (
          controller.signal.aborted ||
          activeEntry.disposed ||
          rootMap.get(dom) !== activeEntry
        ) {
          response.abort?.(controller.signal.reason);
          void response.flight.cancel(controller.signal.reason).catch(() => {});
          signal?.removeEventListener('abort', onOuterAbort);
          cleanupPendingCsrEntry();
          return;
        }

        ensureStylesheets(response.stylesheets);
        const decoded = params.decodeRscStream(response.flight, info);
        let nextPayload: React.ReactNode;
        try {
          nextPayload = await resolveShellPayload(decoded, controller.signal);
        } catch (error) {
          if (isThenable(decoded)) {
            void Promise.resolve(decoded).catch(() => {});
          }
          signal?.removeEventListener('abort', onOuterAbort);
          cleanupPendingCsrEntry();
          if (controller.signal.aborted || activeEntry.disposed) return;
          throw error;
        }
        signal?.removeEventListener('abort', onOuterAbort);
        if (
          controller.signal.aborted ||
          activeEntry.disposed ||
          rootMap.get(dom) !== activeEntry
        ) {
          cleanupPendingCsrEntry();
          return;
        }

        // Hand-off to React: this request is no longer pending — track its stream
        // in `liveStreams` so it stays alive until a newer payload commits or destroy().
        if (activeEntry.abortPending === abortStream) {
          activeEntry.abortPending = undefined;
        }
        activeEntry.liveStreams.set(nextPayload, abortStream);

        if (activeEntry.root || activeEntry.hydrating) {
          applyPayloadUpdate(activeEntry, nextPayload);
        } else {
          const onRegister = createRegisterHandler(activeEntry);
          const onCommitPayload = createCommitHandler(activeEntry);
          activeEntry.root = params.createRoot(dom, {
            ...mergedRootOptions,
            identifierPrefix,
          });
          activeEntry.root.render(
            React.createElement(RscClientRoot, {
              initialPayload: nextPayload,
              onRegister,
              onCommitPayload,
            }),
          );
        }

        instance?.bridgeHook?.lifecycle?.afterBridgeRender?.emit(info, {
          context: operationContext,
        });
      },

      destroy(info: DestroyParams) {
        const { dom } = info;
        const entry = rootMap.get(dom);
        const operationContext: BridgeOperationContext = {
          side: 'producer',
          framework: 'react',
          operation: 'destroy',
          reason: 'direct',
        };
        instance?.bridgeHook?.lifecycle?.beforeBridgeDestroy?.emit(
          info,
          operationContext,
        );
        if (entry) {
          disposeEntry(entry);
          rootMap.delete(dom);
        }
        instance?.bridgeHook?.lifecycle?.afterBridgeDestroy?.emit(info, {
          context: operationContext,
        });
      },
    };
  };
}

export type {
  BridgeProvider,
  BridgeProviderInstance,
  CreateRootOptions,
  DestroyParams,
  HydrateParams,
  RenderParams,
  Root,
} from './types';
