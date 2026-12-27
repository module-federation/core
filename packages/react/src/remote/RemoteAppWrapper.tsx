/** Shared Bridge lifecycle used by legacy and unified consumers. */
import type { receiveBridgeService } from '../service/browser';
import {
  resolveBrowserService,
  type BrowserServiceRequest,
} from '../service/config';
import React, { forwardRef, useEffect, useRef, useState } from 'react';
import type { ModuleFederation } from '@module-federation/enhanced/runtime';
import type { BridgeOperationContext } from '@module-federation/bridge-shared';
import {
  asError,
  defineNonEnumerableRenderMeta,
  getBridgeContainerAttrs,
  LoggerInstance,
} from '../utils';
import { federationRuntime } from '../provider/plugin';
import { BRIDGE_ROUTING, type BridgeRouting } from '../provider/routing';
import type {
  ReactRemoteSSRFallbackInfo,
  SSRFallbackMode,
} from '../reactRemoteTypes';
import { getHttpErrorStatus } from '../ssr-stream/protocol';
import type {
  BridgeProviderInstance,
  ErrorFallbackProps,
  RenderParams,
} from '../types';
import {
  claimRemoteHydration,
  hydrateRemoteRoot,
  readRemoteSSRHTML,
} from './hydration';

type Provider = BridgeProviderInstance;
type ProviderFactory = () => Provider | Promise<Provider>;

export interface RemoteAppWrapperProps {
  moduleName: string;
  providerInfo?: ProviderFactory;
  loadProvider?: () => Promise<ProviderFactory>;
  instance?: ModuleFederation | null;
  remoteProps: Record<string, unknown>;
  routing?: BridgeRouting;
  loading?: React.ReactNode;
  fallback?: React.ComponentType<ErrorFallbackProps>;
  /** True when an outer consumer boundary owns local error recovery for this mount. */
  hasFallback?: boolean;
  className?: string;
  style?: React.CSSProperties;
  /** Stable Host React id shared by server composition and browser hydration. */
  ssrInstanceId?: string;
  /** Request-local producer instance, only present during server rendering. */
  ssrProvider?: BridgeProviderInstance;
  service?: BrowserServiceRequest;
  /** Resolve discovery while retaining an already streamed SSR container. */
  loadService?: () => Promise<BrowserServiceRequest | undefined>;
  /** Recovery strategy when remote SSR streaming or hydration fails. Defaults to `'csr'`. */
  ssrFallback?: SSRFallbackMode;
  /** Invoked when a remote SSR failure triggers automatic in-place CSR fallback. */
  onSSRFallback?: (info: ReactRemoteSSRFallbackInfo) => void;
}

const shallowEqualRecord = (
  a: Record<string, unknown> | undefined,
  b: Record<string, unknown> | undefined,
): boolean => {
  if (Object.is(a, b)) return true;
  if (!a || !b) return false;
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (let i = 0; i < keysA.length; i++) {
    const key = keysA[i];
    if (
      !Object.prototype.hasOwnProperty.call(b, key) ||
      !Object.is(a[key], b[key])
    ) {
      return false;
    }
  }
  return true;
};

const sameRouting = (
  a: BridgeRouting | undefined,
  b: BridgeRouting | undefined,
): boolean => {
  if (a === b) return true;
  if (!a || !b) return false;
  const sameMemoryRoute =
    a.memoryRoute === b.memoryRoute ||
    Boolean(
      a.memoryRoute &&
      b.memoryRoute &&
      a.memoryRoute.entryPath === b.memoryRoute.entryPath,
    );
  return (
    a.basename === b.basename &&
    sameMemoryRoute &&
    a.navigation === b.navigation
  );
};

export const RemoteAppWrapper = /* @__PURE__ */ forwardRef<
  HTMLDivElement,
  RemoteAppWrapperProps
>(function RemoteAppWrapper(props, ref) {
  const { moduleName, providerInfo, loadProvider, className, style, loading } =
    props;
  const instance = props.instance || federationRuntime.instance;
  const instanceId = props.ssrInstanceId;
  const [serverHTML, setServerHTML] = useState(() =>
    readRemoteSSRHTML(instanceId),
  );
  const dom = useRef<HTMLDivElement | null>(null);
  const latest = useRef(props);
  latest.current = props;
  type Owner = {
    active: boolean;
    canRender: boolean;
    provider?: Provider;
    update: () => void;
  };
  const ownerRef = useRef<Owner>();
  const [prepared, setPrepared] = useState<{ owner: Owner }>();
  const [paintedOwner, setPaintedOwner] = useState<Owner>();
  const [error, setError] = useState<Error>();

  useEffect(() => {
    const element = dom.current!;
    const controller = new AbortController();
    const ssrController = new AbortController();
    const initialProps = latest.current;
    const ssrFallbackMode: SSRFallbackMode = initialProps.ssrFallback ?? 'csr';
    let hydration: ReturnType<typeof claimRemoteHydration>;
    let service: ReturnType<typeof receiveBridgeService> | undefined;
    let resolvedService: BrowserServiceRequest | undefined =
      initialProps.service;
    let localRecovery = Boolean(initialProps.hasFallback);
    let attemptedSSR = false;
    let isServiceSSR = Boolean(initialProps.service);
    let isClientServiceSSR = false;
    let csrFallbackStarted = false;
    let runtimeFallback: ((error?: unknown) => void) | undefined;
    let renderedProps: RemoteAppWrapperProps | undefined;
    let clientRelease: (() => void) | undefined;
    let destroyed = false;
    let failed = false;

    const isSSRActive = () =>
      owner.active && !controller.signal.aborted && !csrFallbackStarted;

    const releaseClientScope = () => {
      if (!clientRelease) return;
      const release = clientRelease;
      clientRelease = undefined;
      try {
        release();
      } catch {
        // Best-effort client scope cleanup.
      }
    };

    const releaseSSRSession = () => {
      // Producer abort listeners may synchronously cancel hydration readers.
      // Release transport ownership first so cleanup cannot trigger recovery.
      if (service) {
        const activeService = service;
        service = undefined;
        hydration = undefined;
        activeService.release();
        if (instanceId && element.id !== instanceId) element.id = instanceId;
      } else if (hydration) {
        const activeHydration = hydration;
        hydration = undefined;
        if (instanceId) activeHydration.runtime.release(instanceId, element);
      }
      if (!ssrController.signal.aborted) ssrController.abort();
    };

    const ensureValidProvider = (candidate: unknown): Provider => {
      if (
        !candidate ||
        typeof (candidate as Provider).render !== 'function' ||
        typeof (candidate as Provider).destroy !== 'function'
      ) {
        throw new Error(
          `Bridge '${moduleName}' must provide render and destroy methods.`,
        );
      }
      return candidate as Provider;
    };

    const resolveFallbackService = (): BrowserServiceRequest | undefined =>
      resolvedService || resolveBrowserService(instance, moduleName);
    const getRenderInfo = () => {
      const { remoteProps, routing, fallback } = latest.current;
      const activeService = resolveFallbackService();
      const info: RenderParams = defineNonEnumerableRenderMeta(
        {
          ...remoteProps,
          moduleName,
          dom: element,
        },
        controller.signal,
        activeService,
      );
      if (fallback) info.fallback = fallback;
      // Keep the legacy flat mount fields for existing provider artifacts.
      if (routing?.basename !== undefined) info.basename = routing.basename;
      if (routing?.memoryRoute !== undefined)
        info.memoryRoute = routing.memoryRoute;
      if (routing?.navigation !== undefined) info[BRIDGE_ROUTING] = routing;
      return info;
    };
    const initialParams = getRenderInfo();

    const failTerminal = (failure: unknown) => {
      if (!owner.active || controller.signal.aborted || failed) return;
      failed = true;
      releaseClientScope();
      const shouldRequestDocumentRecovery =
        (ssrFallbackMode === 'document' && !isClientServiceSSR) ||
        !localRecovery;
      if (shouldRequestDocumentRecovery) {
        (hydration?.runtime.fallback || runtimeFallback)?.(failure);
      } else if (!owner.provider) {
        element.replaceChildren();
      }
      setError(asError(failure));
    };

    const owner = {
      active: true,
      canRender: false,
      provider: undefined as Provider | undefined,
      queue: Promise.resolve() as Promise<unknown>,
      update: () => {
        owner.queue = owner.queue
          .then(async () => {
            if (!owner.active || !owner.canRender || !owner.provider) return;
            const current = latest.current;
            if (
              renderedProps &&
              shallowEqualRecord(
                renderedProps.remoteProps,
                current.remoteProps,
              ) &&
              sameRouting(renderedProps.routing, current.routing) &&
              renderedProps.fallback === current.fallback
            )
              return;
            const info = getRenderInfo();
            const context: BridgeOperationContext = {
              side: 'consumer',
              framework: 'react',
              operation: 'render',
            };
            const extra =
              instance?.bridgeHook?.lifecycle.beforeBridgeRender.emit(
                info,
                context,
              );
            await owner.provider.render(
              defineNonEnumerableRenderMeta(
                {
                  ...info,
                  ...(extra as any)?.extraProps,
                },
                info.signal,
                info.service,
              ),
            );
            renderedProps = current;
            instance?.bridgeHook?.lifecycle.afterBridgeRender.emit(info, {
              context,
            });
          })
          .catch((failure) => {
            if (owner.active) failTerminal(failure);
          });
      },
    };
    ownerRef.current = owner;

    const destroyProvider = async (forFallback = false) => {
      if (destroyed || !owner.provider) {
        releaseClientScope();
        return;
      }
      destroyed = true;
      const target = owner.provider;
      const info = getRenderInfo();
      const context: BridgeOperationContext = {
        side: 'consumer',
        framework: 'react',
        operation: 'destroy',
        reason: 'unmount',
      };
      instance?.bridgeHook?.lifecycle.beforeBridgeDestroy.emit(info, context);
      try {
        await target.destroy({ moduleName, dom: element });
      } finally {
        releaseClientScope();
        if (forFallback) {
          owner.provider = undefined;
          destroyed = false;
        }
      }
      instance?.bridgeHook?.lifecycle.afterBridgeDestroy.emit(info, {
        context,
      });
    };

    const runCsrFallback = async () => {
      if (!owner.active || controller.signal.aborted) return;
      try {
        try {
          await destroyProvider(true);
        } catch (destroyError) {
          LoggerInstance.warn(
            `Bridge '${moduleName}' failed to destroy SSR provider before CSR fallback:`,
            destroyError,
          );
          owner.provider = undefined;
          destroyed = false;
        }
        if (!owner.active || controller.signal.aborted) return;
        element.replaceChildren();
        element.removeAttribute('data-mf-bridge-ssr');
        element.removeAttribute('data-mf-bridge-csr-fallback');
        renderedProps = undefined;
        setServerHTML(null);
        setPaintedOwner(undefined);
        setPrepared(undefined);
        const fallbackFactory = loadProvider
          ? await loadProvider()
          : providerInfo;
        if (!owner.active || controller.signal.aborted) return;
        const fallbackProvider = await fallbackFactory?.();
        if (!owner.active || controller.signal.aborted) {
          if (
            fallbackProvider &&
            typeof fallbackProvider.destroy === 'function'
          ) {
            try {
              await fallbackProvider.destroy({ moduleName, dom: element });
            } catch {
              // Best-effort cleanup after unmount during CSR fallback.
            }
          }
          return;
        }
        const validFallbackProvider = ensureValidProvider(fallbackProvider);
        owner.provider = validFallbackProvider;
        if (!owner.active || controller.signal.aborted) {
          await destroyProvider(false);
          return;
        }
        setServerHTML(null);
        setPrepared({ owner });
      } catch (csrError) {
        failTerminal(csrError);
      }
    };

    const handleFailure = (failure: unknown) => {
      if (!owner.active || controller.signal.aborted || failed) return;
      if (csrFallbackStarted) return;
      const canFallbackToCSR =
        attemptedSSR &&
        ssrFallbackMode === 'csr' &&
        getHttpErrorStatus(failure) !== 409 &&
        Boolean(loadProvider || providerInfo);
      if (!canFallbackToCSR) {
        failTerminal(failure);
        return;
      }
      csrFallbackStarted = true;
      owner.canRender = false;
      const ssrError = asError(failure);
      LoggerInstance.warn(
        `Bridge '${moduleName}' SSR failed; falling back to CSR.`,
        ssrError,
      );
      try {
        latest.current.onSSRFallback?.({
          moduleName,
          error: ssrError,
          mode: isServiceSSR ? 'service' : 'bridge',
        });
      } catch (callbackError) {
        LoggerInstance.warn(
          `Bridge '${moduleName}' onSSRFallback callback threw an error:`,
          callbackError,
        );
      }
      releaseSSRSession();
      owner.queue = owner.queue.catch(() => {}).then(runCsrFallback);
    };

    // Defer provider creation so StrictMode replay cannot create an orphan Root.
    owner.queue = Promise.resolve().then(async () => {
      try {
        if (!owner.active) return;
        hydration = claimRemoteHydration(instanceId, element);
        if (hydration) {
          attemptedSSR = true;
          runtimeFallback = hydration.runtime.fallback;
          // Hide CSR loading placeholder as soon as the first styled HTML chunk paints.
          void hydration.session.painted?.then(() => {
            if (isSSRActive()) setPaintedOwner(owner);
          });
          // Observe post-ready progressive stream errors independently of ready.
          void hydration.session.done.catch(handleFailure);
        }
        const serviceOptions =
          initialProps.service || (await initialProps.loadService?.());
        if (serviceOptions) resolvedService = serviceOptions;
        if (!owner.active || csrFallbackStarted) return;
        if (!hydration && serviceOptions) {
          if (!instanceId)
            throw Error('Service hydration requires React 18 or newer.');
          attemptedSSR = true;
          isServiceSSR = true;
          isClientServiceSSR = true;
          localRecovery = true;
          const { receiveBridgeService } = await import('../service/browser');
          if (!isSSRActive()) return;
          service = receiveBridgeService(
            element,
            instanceId,
            {
              moduleName,
              url: new URL(
                initialProps.routing?.navigation?.getLocation() ||
                  location.href,
                location.href,
              ).href,
              basename: initialProps.routing?.basename,
              memoryRoute: initialProps.routing?.memoryRoute,
              props: initialProps.remoteProps,
              signal: ssrController.signal,
            },
            serviceOptions,
          );
          hydration = service;
          void service.done.catch(handleFailure);
          void hydration.session.painted?.then(() => {
            if (isSSRActive()) setPaintedOwner(owner);
          });
          void hydration.session.done.catch(handleFailure);
        }
        let factory;
        if (hydration && serviceOptions) {
          isServiceSSR = true;
          const readyPromise =
            hydration.session.ready || hydration.session.done;
          const clientSource = hydration.session.clientReady
            ? hydration.session.clientReady
            : readyPromise.then((s) => s.client);
          const loadClientPromise = clientSource.then(
            async (selectedClient) => {
              if (!isSSRActive()) return undefined;
              if (!selectedClient || !instance)
                throw Error('Service response has no client description');
              const { loadServiceClient } = await import('../service/client');
              if (!isSSRActive()) return undefined;
              return loadServiceClient(selectedClient, instance);
            },
          );
          let selected:
            | Awaited<
                ReturnType<typeof import('../service/client').loadServiceClient>
              >
            | undefined;
          try {
            [selected] = await Promise.all([loadClientPromise, readyPromise]);
          } catch (err) {
            void loadClientPromise
              .then((res) => res?.release())
              .catch(() => {});
            throw err;
          }
          if (!selected) return;
          if (!isSSRActive()) {
            selected.release();
            return;
          }
          clientRelease = selected.release;
          factory = selected.factory;
        } else factory = loadProvider ? await loadProvider() : providerInfo;
        if (!owner.active || csrFallbackStarted) {
          releaseClientScope();
          return;
        }
        const provider = await factory?.();
        if (!owner.active || csrFallbackStarted) {
          if (provider && typeof provider.destroy === 'function') {
            try {
              await provider.destroy({ moduleName, dom: element });
            } catch {
              // Best-effort cleanup if cancelled during provider instantiation.
            }
          }
          releaseClientScope();
          return;
        }
        const validProvider = ensureValidProvider(provider);
        owner.provider = validProvider;
        if (!owner.active) {
          await destroyProvider(false);
          return;
        }
        if (hydration) {
          if (csrFallbackStarted) return;
          const claimed = hydration;
          const activeService = resolveFallbackService();
          await hydrateRemoteRoot(
            validProvider,
            claimed.session,
            defineNonEnumerableRenderMeta(
              { ...initialParams },
              ssrController.signal,
              activeService ?? initialParams.service,
            ),
            isSSRActive,
            (failure) => {
              if (!isSSRActive()) return;
              // React invokes `onRecoverableError` only after it has already
              // locally recovered the hydrated root (e.g. browser extension
              // mutations or minor text/attribute mismatches). Keep the live
              // hydrated root instead of tearing down and remounting CSR;
              // genuine stream, `$!`, or hydrate() failures already route to
              // `handleFailure` via `session.done` / `hydrateRemoteRoot`.
              LoggerInstance.warn(
                `Bridge '${moduleName}' reported a recoverable hydration mismatch:`,
                asError(failure),
              );
            },
          );
          if (!isSSRActive()) return;
          renderedProps = initialProps;
        }
        if (owner.active && !csrFallbackStarted) setPrepared({ owner });
      } catch (failure) {
        handleFailure(failure);
      }
    });
    return () => {
      owner.active = false;
      releaseSSRSession();
      controller.abort();
      void owner.queue
        .then(() => destroyProvider(false))
        .catch((failure) => console.error(failure));
    };
  }, [moduleName, providerInfo, loadProvider, instance, instanceId]);

  // This effect runs after React commits children=null on the mount container.
  // Only then may the producer Root own its children.
  useEffect(() => {
    if (!prepared?.owner.active) return;
    prepared.owner.canRender = true;
    prepared.owner.update();
  }, [prepared]);

  useEffect(() => {
    if (ownerRef.current?.canRender) ownerRef.current.update();
  }, [props.remoteProps, props.routing, props.fallback]);

  if (error) throw error;
  const preparedActive = Boolean(prepared?.owner.active);
  return (
    <>
      {props.service && !preparedActive && !paintedOwner?.active && !serverHTML
        ? loading
        : null}
      <div
        ref={(element) => {
          dom.current = element;
          if (typeof ref === 'function') ref(element);
          else if (ref) ref.current = element;
        }}
        {...getBridgeContainerAttrs({
          moduleName,
          instanceId,
          ssr: Boolean(serverHTML),
          hasFallback: props.hasFallback,
          csrFallback:
            Boolean(serverHTML) && (props.ssrFallback ?? 'csr') === 'csr',
          className,
          style,
        })}
        suppressHydrationWarning={Boolean(serverHTML)}
        {...(serverHTML
          ? { dangerouslySetInnerHTML: serverHTML }
          : { children: props.service || preparedActive ? null : loading })}
      />
    </>
  );
});
