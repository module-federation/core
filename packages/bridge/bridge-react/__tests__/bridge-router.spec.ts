import { waitFor } from '@testing-library/react';
import { createBrowserRouter, createHashRouter, redirect } from 'react-router';
import {
  createBrowserRouter as createBrowserRouter6,
  createHashRouter as createHashRouter6,
} from 'react-router-dom';
import {
  createBridgeRouterConnector,
  type BridgeRouterAdapter,
  type BridgeRouterConnector,
  type BridgeRouterLocation,
  type BridgeRouterSnapshot,
} from '../../bridge-shared/src/router';

const tick = async () => {
  await Promise.resolve();
  await Promise.resolve();
};

function fixture(initial?: Partial<BridgeRouterSnapshot>) {
  let snapshot: BridgeRouterSnapshot = {
    location: { url: '/inventory/1', key: 'one' },
    action: 'POP',
    initialized: true,
    ...initial,
  };
  let history: BridgeRouterLocation = { ...snapshot.location };
  let hostLocation = history.url;
  const routerListeners = new Set<() => void>();
  const hostListeners = new Set<() => void>();
  const navigation = {
    getLocation: jest.fn(() => hostLocation),
    subscribe: jest.fn((listener: () => void) => {
      hostListeners.add(listener);
      return () => hostListeners.delete(listener);
    }),
  };
  const publishRouter = () => {
    for (const listener of routerListeners) listener();
  };
  const adapter: BridgeRouterAdapter = {
    getSnapshot: jest.fn(() => snapshot),
    subscribe: jest.fn((listener) => {
      routerListeners.add(listener);
      return () => routerListeners.delete(listener);
    }),
    getHistoryLocation: jest.fn(() => history),
    syncFromHistory: jest.fn(() => {
      snapshot = { ...snapshot, pendingLocation: { ...history } };
      publishRouter();
    }),
    notifyPeers: jest.fn(publishRouter),
  };
  return {
    adapter,
    navigation,
    routerListeners,
    hostListeners,
    snapshot: () => snapshot,
    history: () => history,
    setSnapshot(next: BridgeRouterSnapshot) {
      snapshot = next;
      publishRouter();
    },
    setHistory(next: BridgeRouterLocation) {
      history = next;
    },
    hostMove(url: string) {
      hostLocation = url;
      for (const listener of hostListeners) listener();
    },
  };
}

describe('shared Bridge Router connector', () => {
  it('attaches without synchronously reading or notifying a Router', async () => {
    const value = fixture();
    const connector = createBridgeRouterConnector({ onError: jest.fn() });
    connector.attach(value.adapter);
    expect(value.adapter.getSnapshot).not.toHaveBeenCalled();
    expect(value.adapter.notifyPeers).not.toHaveBeenCalled();
    await tick();
    expect(value.adapter.syncFromHistory).not.toHaveBeenCalled();
    expect(value.adapter.notifyPeers).not.toHaveBeenCalled();
    connector.dispose();
  });

  it.each(['none', 'browser', 'stale'])(
    'notifies an initial redirect once with a %s Host adapter',
    async (host) => {
      const value = fixture({ action: 'REPLACE' });
      if (host === 'stale') value.hostMove('/inventory/start');
      const connector = createBridgeRouterConnector({
        navigation: host === 'none' ? undefined : value.navigation,
        onError: jest.fn(),
      });
      connector.attach(value.adapter);
      await tick();
      connector.attach(value.adapter);
      connector.setNavigation(host === 'none' ? undefined : value.navigation);
      await tick();
      expect(value.adapter.notifyPeers).toHaveBeenCalledTimes(1);
      expect(value.adapter.syncFromHistory).not.toHaveBeenCalled();
      connector.dispose();
    },
  );

  it('does not cancel initial loading or an unrelated pending navigation merely on attach', async () => {
    for (const initialized of [false, true]) {
      const value = fixture({
        initialized,
        pendingLocation: { url: '/inventory/2', key: 'two' },
      });
      const connector = createBridgeRouterConnector({
        navigation: value.navigation,
        onError: jest.fn(),
      });
      connector.attach(value.adapter);
      await tick();
      expect(value.adapter.syncFromHistory).not.toHaveBeenCalled();
      expect(value.adapter.notifyPeers).not.toHaveBeenCalled();
      connector.dispose();
    }
  });

  it('notifies peers once for a completed push or same-URL replace', async () => {
    const value = fixture();
    const connector = createBridgeRouterConnector({ onError: jest.fn() });
    connector.attach(value.adapter);
    await tick();
    for (const action of ['PUSH', 'REPLACE'] as const) {
      const location = { url: '/inventory/2?tab=a#detail', key: action };
      value.setHistory(location);
      value.setSnapshot({ location, action, initialized: true });
      await tick();
    }
    expect(value.adapter.notifyPeers).toHaveBeenCalledTimes(2);
    expect(value.adapter.syncFromHistory).not.toHaveBeenCalled();
    connector.dispose();
  });

  it.each(['none', 'subscribed'])(
    'notifies a committed entry while the next navigation is pending (%s Host)',
    async (host) => {
      const value = fixture();
      const connector = createBridgeRouterConnector({
        navigation: host === 'none' ? undefined : value.navigation,
        onError: jest.fn(),
      });
      connector.attach(value.adapter);
      await tick();
      const location = { url: '/inventory/2', key: 'two' };
      value.setHistory(location);
      value.setSnapshot({
        location,
        action: 'PUSH',
        initialized: true,
        pendingLocation: { url: '/inventory/slow', key: 'slow' },
      });
      await tick();
      expect(value.adapter.notifyPeers).toHaveBeenCalledTimes(1);
      expect(value.adapter.syncFromHistory).not.toHaveBeenCalled();
      value.hostMove(location.url);
      await tick();
      expect(value.adapter.syncFromHistory).not.toHaveBeenCalled();
      expect(value.snapshot().pendingLocation?.key).toBe('slow');
      connector.dispose();
    },
  );

  it('does not restart a loader already processing the native POP target and entry key', async () => {
    const value = fixture();
    const connector = createBridgeRouterConnector({
      navigation: value.navigation,
      onError: jest.fn(),
    });
    connector.attach(value.adapter);
    await tick();
    const back = { url: '/inventory/previous', key: 'previous' };
    value.setHistory(back);
    value.setSnapshot({ ...value.snapshot(), pendingLocation: back });
    value.hostMove(back.url);
    await tick();
    expect(value.adapter.syncFromHistory).not.toHaveBeenCalled();
    value.setSnapshot({ location: back, action: 'POP', initialized: true });
    await tick();
    expect(value.adapter.notifyPeers).not.toHaveBeenCalled();
    connector.dispose();
  });

  it.each(['/outside', '/inventory/1'])(
    'cancels a different in-flight target after a Host move to %s',
    async (url) => {
      const value = fixture();
      const connector = createBridgeRouterConnector({
        navigation: value.navigation,
        onError: jest.fn(),
      });
      connector.attach(value.adapter);
      await tick();
      value.setSnapshot({
        ...value.snapshot(),
        pendingLocation: { url: '/inventory/slow', key: 'slow' },
      });
      value.setHistory({ url, key: 'host-new' });
      value.hostMove(url);
      await tick();
      expect(value.adapter.syncFromHistory).toHaveBeenCalledTimes(1);
      expect(value.adapter.notifyPeers).not.toHaveBeenCalled();
      connector.dispose();
    },
  );

  it('resumes history synchronization when a consumed navigation becomes idle elsewhere', async () => {
    const value = fixture();
    const connector = createBridgeRouterConnector({ onError: jest.fn() });
    connector.attach(value.adapter);
    await tick();
    const back = { url: '/inventory/previous', key: 'previous' };
    value.setHistory(back);
    value.setSnapshot({ ...value.snapshot(), pendingLocation: back });
    await tick();
    expect(value.adapter.syncFromHistory).not.toHaveBeenCalled();

    value.setSnapshot({ ...value.snapshot(), pendingLocation: undefined });
    await tick();
    expect(value.adapter.syncFromHistory).toHaveBeenCalledTimes(1);
    expect(value.snapshot().pendingLocation).toEqual(back);
    connector.dispose();
  });

  it('does not carry a consumed history entry into a replacement Router adapter', async () => {
    const previous = fixture();
    const connector = createBridgeRouterConnector({ onError: jest.fn() });
    connector.attach(previous.adapter);
    await tick();

    const next = fixture({
      location: { url: '/inventory/old', key: 'old' },
      pendingLocation: { url: '/inventory/slow', key: 'slow' },
    });
    next.setHistory(previous.history());
    connector.attach(next.adapter);
    await tick();
    expect(previous.routerListeners.size).toBe(0);
    expect(next.adapter.syncFromHistory).toHaveBeenCalledTimes(1);
    expect(next.snapshot().pendingLocation).toEqual(previous.history());
    connector.dispose();
  });

  it('distinguishes a pending same-URL navigation from a new history entry', async () => {
    const value = fixture();
    const connector = createBridgeRouterConnector({
      navigation: value.navigation,
      onError: jest.fn(),
    });
    connector.attach(value.adapter);
    await tick();
    value.setSnapshot({
      ...value.snapshot(),
      pendingLocation: { url: '/inventory/1', key: 'remote-new' },
    });
    value.setHistory({ url: '/inventory/1', key: 'host-new' });
    value.hostMove('/inventory/1');
    await tick();
    expect(value.adapter.syncFromHistory).toHaveBeenCalledTimes(1);
    connector.dispose();
  });

  it('does not interpret a stale Host snapshot as a browser write', async () => {
    const value = fixture();
    const connector = createBridgeRouterConnector({
      navigation: value.navigation,
      onError: jest.fn(),
    });
    connector.attach(value.adapter);
    await tick();
    value.setSnapshot({
      ...value.snapshot(),
      pendingLocation: { url: '/inventory/slow', key: 'slow' },
    });
    value.hostMove('/not-in-browser-yet');
    await tick();
    expect(value.adapter.syncFromHistory).not.toHaveBeenCalled();
    connector.dispose();
  });

  it('keeps the current subscription and does no work for the same navigation reference', async () => {
    const value = fixture();
    const connector = createBridgeRouterConnector({
      navigation: value.navigation,
      onError: jest.fn(),
    });
    connector.attach(value.adapter);
    await tick();
    const reads = jest.mocked(value.adapter.getSnapshot).mock.calls.length;
    connector.setNavigation(value.navigation);
    await tick();
    expect(value.adapter.getSnapshot).toHaveBeenCalledTimes(reads);
    expect(value.navigation.subscribe).toHaveBeenCalledTimes(1);
    expect(value.adapter.subscribe).toHaveBeenCalledTimes(1);
    connector.dispose();
  });

  it('replaces a mount with a new connection and drops the old queued work', async () => {
    const previous = fixture({
      location: { url: '/stores/100/inventory', key: 'old-mount' },
      action: 'PUSH',
    });
    const next = fixture({
      location: { url: '/stores/200/inventory', key: 'new-mount' },
    });
    const oldConnection = createBridgeRouterConnector({
      navigation: previous.navigation,
      onError: jest.fn(),
    });
    oldConnection.attach(previous.adapter);
    oldConnection.dispose();
    const connection = createBridgeRouterConnector({
      navigation: next.navigation,
      onError: jest.fn(),
    });
    connection.attach(next.adapter);
    await tick();
    expect(previous.routerListeners.size).toBe(0);
    expect(previous.hostListeners.size).toBe(0);
    expect(previous.adapter.getSnapshot).not.toHaveBeenCalled();
    expect(previous.adapter.notifyPeers).not.toHaveBeenCalled();
    expect(next.routerListeners.size).toBe(1);
    expect(next.hostListeners.size).toBe(1);
    expect(next.adapter.syncFromHistory).not.toHaveBeenCalled();
    connection.dispose();
  });

  it('drops a queued Remote notification when the Host has already changed history', async () => {
    const value = fixture();
    const connector = createBridgeRouterConnector({
      navigation: value.navigation,
      onError: jest.fn(),
    });
    connector.attach(value.adapter);
    await tick();
    const location = { url: '/inventory/2', key: 'two' };
    value.setHistory(location);
    value.setSnapshot({ location, action: 'PUSH', initialized: true });
    value.setHistory({ url: '/outside', key: 'outside' });
    value.hostMove('/outside');
    await tick();
    expect(value.adapter.notifyPeers).not.toHaveBeenCalled();
    expect(value.adapter.syncFromHistory).toHaveBeenCalledTimes(1);
    connector.dispose();
  });

  it('rebinds navigation without carrying an old Host notification into the new connection', async () => {
    const value = fixture();
    const next = fixture();
    const connector = createBridgeRouterConnector({
      navigation: value.navigation,
      onError: jest.fn(),
    });
    connector.attach(value.adapter);
    await tick();
    value.setSnapshot({
      ...value.snapshot(),
      pendingLocation: { url: '/inventory/slow', key: 'slow' },
    });
    value.hostMove('/outside');
    connector.setNavigation(next.navigation);
    expect(value.hostListeners.size).toBe(0);
    expect(next.hostListeners.size).toBe(1);
    value.hostMove('/outside');
    await tick();
    expect(value.adapter.syncFromHistory).not.toHaveBeenCalled();
    connector.dispose();
    expect(next.hostListeners.size).toBe(0);
  });

  it('isolates mounts and drops queued work after disposal', async () => {
    const first = fixture({ action: 'PUSH' });
    const second = fixture({ action: 'PUSH' });
    const a = createBridgeRouterConnector({
      navigation: first.navigation,
      onError: jest.fn(),
    });
    const b = createBridgeRouterConnector({
      navigation: second.navigation,
      onError: jest.fn(),
    });
    a.attach(first.adapter);
    b.attach(second.adapter);
    a.dispose();
    a.dispose();
    await tick();
    expect(first.adapter.getSnapshot).not.toHaveBeenCalled();
    expect(first.routerListeners.size).toBe(0);
    expect(first.hostListeners.size).toBe(0);
    expect(second.adapter.notifyPeers).toHaveBeenCalledTimes(1);
    b.dispose();
  });

  it('replaces the Router subscription and uses only the latest snapshot', async () => {
    const first = fixture({ action: 'PUSH' });
    const second = fixture({ action: 'REPLACE' });
    const connector = createBridgeRouterConnector({ onError: jest.fn() });
    connector.attach(first.adapter);
    connector.attach(second.adapter);
    await tick();
    expect(first.routerListeners.size).toBe(0);
    expect(first.adapter.notifyPeers).not.toHaveBeenCalled();
    expect(second.adapter.notifyPeers).toHaveBeenCalledTimes(1);
    connector.dispose();
  });

  it('reports adapter failures from the queued lifecycle instead of render', async () => {
    const value = fixture();
    const error = new Error('Router mode mismatch');
    value.navigation.getLocation.mockImplementation(() => {
      throw error;
    });
    const onError = jest.fn();
    const connector = createBridgeRouterConnector({
      navigation: value.navigation,
      onError,
    });
    connector.attach(value.adapter);
    expect(onError).not.toHaveBeenCalled();
    await tick();
    expect(onError).toHaveBeenCalledWith(error);
    expect(value.adapter.syncFromHistory).not.toHaveBeenCalled();
    expect(value.adapter.notifyPeers).not.toHaveBeenCalled();
    connector.dispose();
  });
});

const redirectVariants = [
  { name: 'React Router 6 Browser', create: createBrowserRouter6, hash: false },
  { name: 'React Router 6 Hash', create: createHashRouter6, hash: true },
  { name: 'React Router 7 Browser', create: createBrowserRouter, hash: false },
  { name: 'React Router 7 Hash', create: createHashRouter, hash: true },
];

function redirectFixture(variant: (typeof redirectVariants)[number]) {
  const href = (url: string) => (variant.hash ? `/#${url}` : url);
  const location = () =>
    variant.hash
      ? window.location.hash.slice(1)
      : `${window.location.pathname}${window.location.search}${window.location.hash}`;
  window.history.replaceState({ idx: 0 }, '', href('/start'));
  const pending: { signal: AbortSignal; resolve: () => void }[] = [];
  const start = jest.fn(() => redirect('/detail?from=redirect#summary'));
  const detail = jest.fn(({ request }: { request: Request }) => {
    if (!new URL(request.url).searchParams.has('from')) return null;
    return new Promise<null>((resolve) => {
      pending.push({ signal: request.signal, resolve: () => resolve(null) });
    });
  });
  const router = variant.create(
    [
      { id: 'start', path: '/start', loader: start },
      { id: 'detail', path: '/detail', loader: detail },
      { id: 'outside', path: '/outside', loader: () => null },
    ],
    { window, hydrationData: { loaderData: { start: null } } },
  );
  const hostListeners = new Set<() => void>();
  const onError = jest.fn();
  const notifyPeers = jest.fn();
  let connector!: BridgeRouterConnector;
  const syncFromHistory = jest.fn(() => {
    if (syncFromHistory.mock.calls.length === 5) {
      connector.dispose();
      return;
    }
    window.dispatchEvent(
      new PopStateEvent('popstate', { state: window.history.state }),
    );
  });
  connector = createBridgeRouterConnector({
    navigation: {
      getLocation: location,
      subscribe(listener) {
        hostListeners.add(listener);
        window.addEventListener('popstate', listener);
        return () => {
          hostListeners.delete(listener);
          window.removeEventListener('popstate', listener);
        };
      },
    },
    onError,
  });
  const routerLocation = (value: typeof router.state.location) => ({
    url: `${value.pathname}${value.search}${value.hash}`,
    key: value.key,
  });
  connector.attach({
    getSnapshot: () => ({
      location: routerLocation(router.state.location),
      pendingLocation: router.state.navigation.location
        ? routerLocation(router.state.navigation.location)
        : undefined,
      action: router.state.historyAction,
      initialized: router.state.initialized,
    }),
    getHistoryLocation: () => ({
      url: location(),
      key: window.history.state?.key ?? 'default',
    }),
    subscribe: (listener) => router.subscribe(listener),
    syncFromHistory,
    notifyPeers,
  });
  return {
    router,
    start,
    detail,
    pending,
    onError,
    notifyPeers,
    syncFromHistory,
    location,
    async backToRedirect() {
      await router.navigate('/detail');
      await waitFor(() => expect(notifyPeers).toHaveBeenCalledTimes(1));
      notifyPeers.mockClear();
      window.history.back();
      await waitFor(() => expect(pending.length).toBeGreaterThan(0));
    },
    hostMove(url: string) {
      window.history.replaceState(
        { ...window.history.state, key: 'host-new' },
        '',
        href(url),
      );
      for (const listener of hostListeners) listener();
    },
    dispose() {
      connector.dispose();
      router.dispose();
      pending.forEach(({ resolve }) => resolve());
    },
  };
}

describe.each(redirectVariants)(
  '$name loader redirects after a native POP',
  (variant) => {
    it('loads the redirected destination once and lets it commit', async () => {
      const live = redirectFixture(variant);
      try {
        await live.backToRedirect();
        expect(live.start).toHaveBeenCalledTimes(1);
        expect(live.pending).toHaveLength(1);
        expect(live.syncFromHistory).not.toHaveBeenCalled();
        expect(live.pending[0].signal.aborted).toBe(false);
        expect(live.location()).toBe('/start');
        expect(live.router.state.navigation.location?.pathname).toBe('/detail');
        live.pending[0].resolve();
        await waitFor(() =>
          expect(live.router.state.navigation.state).toBe('idle'),
        );
        expect(live.location()).toBe('/detail?from=redirect#summary');
        expect(live.notifyPeers).toHaveBeenCalledTimes(1);
        expect(live.onError).not.toHaveBeenCalled();
      } finally {
        live.dispose();
      }
    });

    it.each(['/start', '/outside'])(
      'cancels the redirect when the Host writes a new entry at %s',
      async (target) => {
        const live = redirectFixture(variant);
        try {
          await live.backToRedirect();
          expect(live.start).toHaveBeenCalledTimes(1);
          const previous = live.pending[0];
          live.hostMove(target);
          await waitFor(() => expect(previous.signal.aborted).toBe(true));
          expect(live.syncFromHistory).toHaveBeenCalledTimes(1);
          if (target === '/start') {
            await waitFor(() => expect(live.pending).toHaveLength(2));
            expect(live.start).toHaveBeenCalledTimes(2);
            expect(live.pending[1].signal.aborted).toBe(false);
            live.pending[1].resolve();
          }
          await waitFor(() =>
            expect(live.router.state.navigation.state).toBe('idle'),
          );
          expect(live.location()).toBe(
            target === '/start' ? '/detail?from=redirect#summary' : '/outside',
          );
          expect(live.onError).not.toHaveBeenCalled();
        } finally {
          live.dispose();
        }
      },
    );
  },
);
