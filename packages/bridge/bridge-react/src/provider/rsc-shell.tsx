import * as React from 'react';

export const BRIDGE_RSC_SNAPSHOT_PROTOCOL =
  'module-federation/bridge-rsc/snapshot/v1';

export type RscPayload = PromiseLike<React.ReactNode> | React.ReactNode;

function isThenable<T>(value: unknown): value is PromiseLike<T> {
  return (
    value !== null &&
    (typeof value === 'object' || typeof value === 'function') &&
    typeof (value as PromiseLike<T>).then === 'function'
  );
}

function useThenable<T>(thenable: PromiseLike<T>): T {
  const reactUse = (React as { use?: <V>(usable: PromiseLike<V>) => V }).use;
  if (typeof reactUse === 'function') {
    return reactUse(thenable);
  }
  const tracked = thenable as PromiseLike<T> & {
    status?: 'pending' | 'fulfilled' | 'rejected';
    value?: T;
    reason?: unknown;
  };
  if (tracked.status === 'fulfilled') return tracked.value as T;
  if (tracked.status === 'rejected') throw tracked.reason;
  if (tracked.status !== 'pending') {
    tracked.status = 'pending';
    tracked.then(
      (value) => {
        tracked.status = 'fulfilled';
        tracked.value = value;
      },
      (reason) => {
        tracked.status = 'rejected';
        tracked.reason = reason;
      },
    );
  }
  throw tracked;
}

function RscContent({ payload }: { payload: RscPayload }) {
  if (isThenable<React.ReactNode>(payload)) {
    return useThenable(payload);
  }
  return payload ?? null;
}

/** Shared server/client RSC shell ensuring 1:1 DOM & hydration marker parity. */
export function RscShell({
  payload,
  marker,
}: {
  payload: RscPayload;
  marker?: string;
}) {
  return React.createElement(
    React.Fragment,
    null,
    React.createElement(RscContent, { payload }),
    marker ? React.createElement('template', { id: marker }) : null,
  );
}
