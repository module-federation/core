import React, { useEffect, useMemo, useRef, useState } from 'react';
import { asError } from '../utils';
import { DelayedLoading } from './assets';
import type {
  RemoteResource,
  UseRemoteEnvironment,
} from '../reactRemote.shared';

function ClientOnlyRemote<P extends object>({
  resource,
  loading,
  delayLoading,
  remoteProps,
}: {
  resource: RemoteResource<P>;
  loading: React.ReactNode;
  delayLoading?: number;
  remoteProps: P;
}) {
  const [state, setState] = useState<{
    resource: RemoteResource<P>;
    Component?: React.ComponentType<P>;
    error?: Error;
  }>();
  const pending = useRef<{
    resource: RemoteResource<P>;
    promise: Promise<React.ComponentType<P>>;
  }>();
  useEffect(() => {
    let active = true;
    if (pending.current?.resource !== resource) {
      pending.current = {
        resource,
        promise: resource.prepare().then((result) => result.Component),
      };
    }
    const commit = (next: NonNullable<typeof state>) => {
      if (!active) return;
      setState(next);
    };
    pending.current.promise.then(
      (Component) => commit({ resource, Component }),
      (error) => commit({ resource, error: asError(error) }),
    );
    return () => {
      active = false;
    };
  }, [resource]);
  if (state?.resource !== resource)
    return (
      <DelayedLoading delayLoading={delayLoading}>{loading}</DelayedLoading>
    );
  if (state.error) throw state.error;
  const Component = state.Component!;
  return <Component {...remoteProps} />;
}

const subscribe = () => () => {};
// This is a per-mount decision, not an external "hydration finished" signal.
// Seed the snapshot when React hydrates and keep it stable afterwards: changing
// it at commit would interrupt nested Suspense boundaries still hydrating.
const useClientMount = React.useSyncExternalStore
  ? () => {
      const [store] = useState(() => {
        let clientMount = true;
        return {
          getSnapshot: () => clientMount,
          getServerSnapshot: () => (clientMount = false),
        };
      });
      return React.useSyncExternalStore(
        subscribe,
        store.getSnapshot,
        store.getServerSnapshot,
      );
    }
  : () => true;

function BrowserRemote<P extends object>({
  resource,
  remoteProps,
  ...loadingProps
}: {
  resource: RemoteResource<P> & {
    Hydrate?: React.ComponentType<P>;
    Lazy: React.ComponentType<P>;
  };
  remoteProps: P;
  loading: React.ReactNode;
  delayLoading?: number;
}) {
  const clientMount = useClientMount();
  if (clientMount)
    return (
      <ClientOnlyRemote
        resource={resource}
        remoteProps={remoteProps}
        {...loadingProps}
      />
    );
  const Component = resource.Hydrate || resource.Lazy;
  return <Component {...remoteProps} />;
}

export const useBrowserEnvironment: UseRemoteEnvironment = (
  getOptions,
  attempt,
) => {
  const options = getOptions();
  const instanceId = `mf-bridge-${React.useId()}`;
  const [serverBridge] = useState(() => {
    if (typeof document === 'undefined' || !instanceId) return;
    const container = document.getElementById(instanceId);
    const moduleName = container?.getAttribute('data-mf-bridge');
    if (moduleName && container?.hasAttribute('data-mf-bridge-ssr'))
      return { moduleName, remote: options.remote };
  });
  return useMemo(
    () => ({
      target: 'browser' as const,
      BrowserRemote,
      instanceId,
      serverBridge,
      ClientOnlyRemote,
    }),
    [instanceId, serverBridge, attempt],
  );
};
