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
} from '../utils';
import { federationRuntime } from '../provider/plugin';
import { BRIDGE_ROUTING, type BridgeRouting } from '../provider/routing';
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

export const RemoteAppWrapper = forwardRef<
  HTMLDivElement,
  RemoteAppWrapperProps
>(function RemoteAppWrapper(props, ref) {
  const { moduleName, providerInfo, loadProvider, className, style, loading } =
    props;
  const instance = props.instance || federationRuntime.instance;
  const instanceId = props.ssrInstanceId;
  const [serverHTML] = useState(() => readRemoteSSRHTML(instanceId));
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
  const [prepared, setPrepared] = useState<Owner>();
  const [paintedOwner, setPaintedOwner] = useState<Owner>();
  const [error, setError] = useState<Error>();

  useEffect(() => {
    const element = dom.current!;
    const controller = new AbortController();
    const initialProps = latest.current;
    let hydration: ReturnType<typeof claimRemoteHydration>;
    let service: ReturnType<typeof receiveBridgeService> | undefined;
    let resolvedService: BrowserServiceRequest | undefined =
      initialProps.service;
    let localRecovery = Boolean(initialProps.hasFallback);
    let renderedProps: RemoteAppWrapperProps | undefined;
    let clientRelease: (() => void) | undefined;
    let destroyed = false;
    let failed = false;
    const handleFailure = (failure: unknown) => {
      if (!owner.active || failed) return;
      failed = true;
      clientRelease?.();
      if (localRecovery && !owner.provider) element.replaceChildren();
      else if (!localRecovery) hydration?.runtime.fallback?.(failure);
      setError(asError(failure));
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
            if (owner.active) setError(asError(failure));
          });
      },
    };
    ownerRef.current = owner;
    const destroy = async () => {
      if (destroyed || !owner.provider) return;
      destroyed = true;
      const info = getRenderInfo();
      const context: BridgeOperationContext = {
        side: 'consumer',
        framework: 'react',
        operation: 'destroy',
        reason: 'unmount',
      };
      instance?.bridgeHook?.lifecycle.beforeBridgeDestroy.emit(info, context);
      try {
        await owner.provider.destroy({ moduleName, dom: element });
      } finally {
        clientRelease?.();
      }
      instance?.bridgeHook?.lifecycle.afterBridgeDestroy.emit(info, {
        context,
      });
    };
    // Defer provider creation so StrictMode replay cannot create an orphan Root.
    owner.queue = Promise.resolve()
      .then(async () => {
        if (!owner.active) return;
        hydration = claimRemoteHydration(instanceId, element);
        const serviceOptions =
          initialProps.service || (await initialProps.loadService?.());
        if (serviceOptions) resolvedService = serviceOptions;
        if (!owner.active) return;
        if (!hydration && serviceOptions) {
          if (!instanceId)
            throw Error('Service hydration requires React 18 or newer.');
          localRecovery = true;
          const { receiveBridgeService } = await import('../service/browser');
          if (!owner.active) return;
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
              signal: controller.signal,
            },
            serviceOptions,
          );
          hydration = service;
          void service.done.catch(handleFailure);
        }
        if (hydration) {
          // Hide CSR loading placeholder as soon as the first styled HTML chunk paints.
          void hydration.session.painted?.then(() => {
            if (owner.active) setPaintedOwner(owner);
          });
          // Observe post-ready progressive stream errors independently of ready.
          void hydration.session.done.catch(handleFailure);
        }
        let factory;
        if (hydration && serviceOptions) {
          const readyPromise =
            hydration.session.ready || hydration.session.done;
          const clientSource = hydration.session.clientReady
            ? hydration.session.clientReady
            : readyPromise.then((s) => s.client);
          const loadClientPromise = clientSource.then(
            async (selectedClient) => {
              if (!owner.active) return undefined;
              if (!selectedClient || !instance)
                throw Error('Service response has no client description');
              const { loadServiceClient } = await import('../service/client');
              if (!owner.active) return undefined;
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
          if (!owner.active) {
            selected.release();
            return;
          }
          clientRelease = selected.release;
          factory = selected.factory;
        } else factory = loadProvider ? await loadProvider() : providerInfo;
        if (!owner.active) return;
        const provider = await factory?.();
        if (
          !provider ||
          typeof provider.render !== 'function' ||
          typeof provider.destroy !== 'function'
        )
          throw new Error(
            `Bridge '${moduleName}' must provide render and destroy methods.`,
          );
        owner.provider = provider;
        if (!owner.active) {
          await destroy();
          return;
        }
        if (hydration) {
          const claimed = hydration;
          const activeService = resolveFallbackService();
          await hydrateRemoteRoot(
            provider,
            claimed.session,
            activeService
              ? defineNonEnumerableRenderMeta(
                  { ...initialParams },
                  initialParams.signal,
                  activeService,
                )
              : initialParams,
            () => owner.active,
            (failure) => {
              if (!localRecovery) claimed.runtime.fallback?.(failure);
            },
          );
          renderedProps = initialProps;
        }
        if (owner.active) setPrepared(owner);
      })
      .catch(handleFailure);
    return () => {
      owner.active = false;
      // Producer abort listeners may synchronously cancel hydration readers.
      // Mark transport cancellation first so that cleanup cannot trigger recovery.
      service?.release();
      if (!service && instanceId)
        hydration?.runtime.release(instanceId, element);
      controller.abort();
      void owner.queue.then(destroy).catch((failure) => console.error(failure));
    };
  }, [moduleName, providerInfo, loadProvider, instance, instanceId]);

  // This effect runs after React commits children=null on the mount container.
  // Only then may the producer Root own its children.
  useEffect(() => {
    if (!prepared?.active) return;
    prepared.canRender = true;
    prepared.update();
  }, [prepared]);

  useEffect(() => {
    if (ownerRef.current?.canRender) ownerRef.current.update();
  }, [props.remoteProps, props.routing, props.fallback]);

  if (error) throw error;
  return (
    <>
      {props.service &&
      !prepared?.active &&
      !paintedOwner?.active &&
      !serverHTML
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
          className,
          style,
        })}
        suppressHydrationWarning={Boolean(serverHTML)}
        {...(serverHTML
          ? { dangerouslySetInnerHTML: serverHTML }
          : { children: props.service || prepared?.active ? null : loading })}
      />
    </>
  );
});
