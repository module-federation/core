import React, { useEffect } from 'react';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import '@testing-library/jest-dom';
import {
  createMemoryRouter,
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams,
} from 'react-router-dom';
import type { ModuleFederation } from '@module-federation/enhanced/runtime';
import {
  BridgeRouterProvider,
  BridgeRouterSync,
  connectBridgeRouter,
  createBridgeComponent,
  createBrowserNavigation,
  createHostRouterInstanceAdapter,
  createReactRemote,
  createReactRemoteFactory,
  inferBasenameFromSplat,
  joinBasename,
  normalizeBasename,
  resolveInitialBridgeLocation,
  stripBasename,
  useBridgeNavigationSync,
  useBridgeRouter,
  useHostBridgeRouter,
  type BridgeHostTanStackRouterLike,
  type BridgeNavigation,
} from '../src';
import { sliceRawPathnameBase } from '../src/routing/path';
import { createReactRemoteFactory as createServerReactRemoteFactory } from '../src/index.node';
import { createBridgeComponent as createServerBridgeComponent } from '../src/server';
import { remoteRuntime, streamHost } from './helpers';

function createMockBridgeRemote(
  _id: string,
  providerFactory: ReturnType<typeof createBridgeComponent>,
) {
  return remoteRuntime({ default: providerFactory }, 'bridge');
}

describe('@module-federation/react universal routing primitives', () => {
  it('handles basename normalization, stripping, joining, and raw segment slicing', () => {
    expect(normalizeBasename(undefined)).toBe('/');
    expect(normalizeBasename('/')).toBe('/');
    expect(normalizeBasename('/shop/')).toBe('/shop');
    expect(() => normalizeBasename('shop')).toThrow();
    expect(() => normalizeBasename('/shop?a=1')).toThrow();
    expect(() => normalizeBasename('/shop#hash')).toThrow();

    expect(stripBasename('/shop/items/42?sort=asc#top', '/shop')).toBe(
      '/items/42?sort=asc#top',
    );
    expect(stripBasename('/shop', '/shop')).toBe('/');
    expect(stripBasename('/shop?tab=1', '/shop')).toBe('/?tab=1');
    expect(stripBasename('/shopping/1', '/shop')).toBeUndefined();
    expect(stripBasename('/other', '/shop')).toBeUndefined();

    expect(joinBasename('/items/42', '/shop')).toBe('/shop/items/42');
    expect(joinBasename('/', '/shop')).toBe('/shop');
    expect(joinBasename('/?tab=1', '/shop')).toBe('/shop?tab=1');
    expect(joinBasename('/items', '/')).toBe('/items');

    expect(sliceRawPathnameBase('/shop/a%2Fb/details', '/shop/a/b')).toBe(
      '/shop/a%2Fb',
    );
    expect(sliceRawPathnameBase('/shop/a%2Fb/details', '/shop/a%2Fb')).toBe(
      '/shop/a%2Fb',
    );
    expect(sliceRawPathnameBase('/shop/a%2Fb/details', '/shop/a%252Fb')).toBe(
      '/shop/a%2Fb',
    );
    expect(sliceRawPathnameBase('/shop/%2F/details', '/shop//')).toBe(
      '/shop/%2F',
    );
    expect(sliceRawPathnameBase('/org/my%20team/shop', '/org/my team')).toBe(
      '/org/my%20team',
    );
  });

  it('deterministically infers mount basename from wildcard splat params', () => {
    expect(inferBasenameFromSplat('/shop/products/42', 'products/42')).toBe(
      '/shop',
    );
    expect(inferBasenameFromSplat('/shop/', '')).toBe('/shop');
    expect(inferBasenameFromSplat('/shop', undefined)).toBe('/shop');
    expect(
      inferBasenameFromSplat('/shop/items/a%20b/view', 'items/a b/view'),
    ).toBe('/shop');
    expect(inferBasenameFromSplat('/shop/a%2Fb', 'a/b')).toBe('/shop');
    expect(inferBasenameFromSplat('/shop/a%2Fb/details', 'details')).toBe(
      '/shop/a%2Fb',
    );
    expect(inferBasenameFromSplat('/shop/%2F', '/')).toBe('/shop');
    expect(inferBasenameFromSplat('/shop/%2F/details', '//details')).toBe(
      '/shop',
    );
    expect(inferBasenameFromSplat('/shop/', '/')).toBe('/shop');
    expect(inferBasenameFromSplat('/products/42', 'products/42')).toBe('/');
    expect(inferBasenameFromSplat('/app/shop/cart?tab=1', 'cart')).toBe(
      '/app/shop',
    );
  });

  it('resolves initial location consistently across SSR URL, CSR window, and memoryRoute', () => {
    const ssrLoc = resolveInitialBridgeLocation({
      url: 'https://host.example/shop/items/7?q=hat#details',
      basename: '/shop',
    });
    expect(ssrLoc).toMatchObject({
      pathname: '/shop/items/7',
      search: '?q=hat',
      hash: '#details',
      fullPath: '/shop/items/7?q=hat#details',
      relativePath: '/items/7?q=hat#details',
      basename: '/shop',
      routerBasename: '/shop',
    });

    const memLoc = resolveInitialBridgeLocation({
      url: 'https://host.example/shop/items/7',
      basename: '/shop',
      memoryRoute: { entryPath: '/card/info?x=1' },
    });
    expect(memLoc.basename).toBe('/shop');
    // Prevents double basename stacking when mounted inside /shop with memoryRoute
    expect(memLoc.routerBasename).toBe('/');
    expect(memLoc.relativePath).toBe('/card/info?x=1');
    expect(memLoc.memoryRoute?.initialEntries).toEqual(['/card/info?x=1']);
  });

  it('provides zero-framework createBrowserNavigation with push/replace/dedup', () => {
    window.history.replaceState(null, '', '/start');
    const nav = createBrowserNavigation();
    const events: string[] = [];
    const unsubscribe = nav.subscribe(() => {
      events.push(nav.getLocation());
    });

    expect(nav.getLocation()).toBe('/start');
    nav.navigate('/shop/1');
    expect(window.location.pathname).toBe('/shop/1');
    expect(events).toEqual(['/shop/1']);

    // Duplicate navigation to the same URL is a no-op
    nav.navigate('/shop/1');
    expect(events).toEqual(['/shop/1']);

    nav.navigate('/shop/2?tab=a', { replace: true });
    expect(nav.getLocation()).toBe('/shop/2?tab=a');
    expect(events).toEqual(['/shop/1', '/shop/2?tab=a']);

    expect(() => nav.navigate('//evil.example/x')).toThrow();
    unsubscribe();
  });
});

describe('4 integration modes: plain component, bare React+React Router, TanStack Router, meta-framework factory', () => {
  afterEach(() => {
    window.history.replaceState(null, '', '/');
  });

  it('Mode 1: mounts a router-free plain bridge component with shorthand createReactRemote(loader)', async () => {
    const PlainWidget = ({ title }: { title: string }) => {
      const bridge = useBridgeRouter();
      return (
        <div>
          <span data-testid="plain-title">{title}</span>
          <span data-testid="plain-base">{bridge?.routerBasename}</span>
          <span data-testid="plain-ssr">{String(bridge?.isSSR)}</span>
        </div>
      );
    };
    const provider = createBridgeComponent({ rootComponent: PlainWidget });
    const { instance, remote } = createMockBridgeRemote(
      'plain/Widget',
      provider,
    );

    const RemoteWidget = createReactRemote<{ title: string }>(remote, {
      instance,
    });

    render(<RemoteWidget title="Hello MF React" />);

    await waitFor(() => {
      expect(screen.getByTestId('plain-title')).toHaveTextContent(
        'Hello MF React',
      );
    });
    expect(screen.getByTestId('plain-base')).toHaveTextContent('/');
    expect(screen.getByTestId('plain-ssr')).toHaveTextContent('false');
  });

  it('Mode 2a: bare React minimal mode wires built-in createBrowserNavigation() when basename is provided', async () => {
    window.history.replaceState(null, '', '/sub/initial');
    let capturedNavigation: BridgeNavigation | undefined;
    let capturedBasename: string | undefined;

    const BareApp = () => {
      const bridge = useBridgeRouter();
      capturedNavigation = bridge?.navigation;
      capturedBasename = bridge?.routerBasename;
      return <div data-testid="bare-app">{bridge?.routerBasename}</div>;
    };
    const provider = createBridgeComponent({ rootComponent: BareApp });
    const { instance, remote } = createMockBridgeRemote('bare/App', provider);

    const RemoteApp = createReactRemote(remote, {
      instance,
      basename: '/sub',
    });

    render(<RemoteApp />);
    await waitFor(() => {
      expect(screen.getByTestId('bare-app')).toHaveTextContent('/sub');
    });
    expect(capturedBasename).toBe('/sub');
    expect(capturedNavigation).toBeDefined();
    expect(capturedNavigation?.getLocation()).toBe('/sub/initial');

    act(() => {
      capturedNavigation?.navigate('/sub/next');
    });
    expect(window.location.pathname).toBe('/sub/next');
  });

  it('Mode 2b: bare React + React Router v6 deep bidirectional sync via BridgeRouterProvider + BridgeRouterSync', async () => {
    let remoteRenderCount = 0;

    function RemoteRouterInner() {
      remoteRenderCount += 1;
      const location = useLocation();
      const navigate = useNavigate();
      const { navigateHost } = useBridgeNavigationSync({ location, navigate });
      return (
        <div>
          <BridgeRouterSync location={location} navigate={navigate} />
          <div data-testid="remote-path">
            {`${location.pathname}${location.search}`}
          </div>
          <button
            data-testid="remote-go-detail"
            onClick={() => navigate('/detail/42?tab=specs')}
          >
            Go Detail
          </button>
          <button
            data-testid="remote-jump-host"
            onClick={() => navigateHost('/dashboard')}
          >
            Jump Host
          </button>
        </div>
      );
    }

    function ProducerShopApp() {
      const bridge = useBridgeRouter();
      if (!bridge) return null;
      const initialEntry = bridge.normalizedMemoryRoute
        ? bridge.normalizedMemoryRoute.activePath
        : bridge.initialLocation.relativePath;
      return (
        <div data-testid="producer-basename" data-base={bridge.routerBasename}>
          <MemoryRouter initialEntries={[initialEntry]}>
            <Routes>
              <Route path="*" element={<RemoteRouterInner />} />
            </Routes>
          </MemoryRouter>
        </div>
      );
    }

    const provider = createBridgeComponent({ rootComponent: ProducerShopApp });
    const { instance, remote } = createMockBridgeRemote('shop/App', provider);
    const RemoteShop = createReactRemote({ remote, instance });

    function HostShopMount() {
      const location = useLocation();
      const navigate = useNavigate();
      const params = useParams();
      return (
        <BridgeRouterProvider
          value={{ location, navigate, splat: params['*'] }}
        >
          <div data-testid="host-path">
            {`${location.pathname}${location.search}`}
          </div>
          <button
            data-testid="host-go-settings"
            onClick={() => navigate('/shop/settings?from=host')}
          >
            Host Go Settings
          </button>
          <RemoteShop />
        </BridgeRouterProvider>
      );
    }

    function HostApp() {
      return (
        <MemoryRouter initialEntries={['/shop/catalog']}>
          <Routes>
            <Route path="/shop/*" element={<HostShopMount />} />
            <Route
              path="/dashboard"
              element={<div data-testid="host-dashboard">Host Dashboard</div>}
            />
          </Routes>
        </MemoryRouter>
      );
    }

    render(<HostApp />);

    await waitFor(() => {
      expect(screen.getByTestId('remote-path')).toHaveTextContent('/catalog');
    });
    expect(screen.getByTestId('producer-basename')).toHaveAttribute(
      'data-base',
      '/shop',
    );
    expect(screen.getByTestId('host-path')).toHaveTextContent('/shop/catalog');

    // 1. Remote internal navigation drives Host React Router
    fireEvent.click(screen.getByTestId('remote-go-detail'));
    await waitFor(() => {
      expect(screen.getByTestId('host-path')).toHaveTextContent(
        '/shop/detail/42?tab=specs',
      );
    });
    expect(screen.getByTestId('remote-path')).toHaveTextContent(
      '/detail/42?tab=specs',
    );

    // 2. Host navigation drives Remote React Router
    fireEvent.click(screen.getByTestId('host-go-settings'));
    await waitFor(() => {
      expect(screen.getByTestId('remote-path')).toHaveTextContent(
        '/settings?from=host',
      );
    });
    expect(screen.getByTestId('host-path')).toHaveTextContent(
      '/shop/settings?from=host',
    );

    // Anti-loop sanity check: render count stayed strictly bounded
    expect(remoteRenderCount).toBeLessThan(15);

    // 3. Cross-app jump from Remote navigates Host out of /shop/*
    fireEvent.click(screen.getByTestId('remote-jump-host'));
    await waitFor(() => {
      expect(screen.getByTestId('host-dashboard')).toHaveTextContent(
        'Host Dashboard',
      );
    });
  });

  it('Mode 2c: memoryRoute isolates producer from host navigation and prevents double basename', async () => {
    let observedNavigation: BridgeNavigation | undefined;
    let observedRouterBasename: string | undefined;
    let observedEntries: unknown;

    const MemoryApp = () => {
      const bridge = useBridgeRouter();
      observedNavigation = bridge?.navigation;
      observedRouterBasename = bridge?.routerBasename;
      observedEntries = bridge?.normalizedMemoryRoute?.initialEntries;
      return (
        <div data-testid="memory-active">
          {bridge?.normalizedMemoryRoute?.activePath}
        </div>
      );
    };
    const provider = createBridgeComponent({ rootComponent: MemoryApp });
    const { instance, remote } = createMockBridgeRemote('mem/App', provider);
    const RemoteMem = createReactRemote({
      remote,
      instance,
      basename: '/host-section',
      memoryRoute: { entryPath: '/card/99' },
    });

    const hostNav: BridgeNavigation = {
      getLocation: () => '/host-section/page',
      subscribe: () => () => {},
      navigate: rs.fn(),
    };

    render(
      <BridgeRouterProvider value={hostNav}>
        <RemoteMem />
      </BridgeRouterProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('memory-active')).toHaveTextContent('/card/99');
    });
    expect(observedNavigation).toBeUndefined();
    expect(observedRouterBasename).toBe('/');
    expect(observedEntries).toEqual(['/card/99']);
  });

  it('Mode 3: TanStack Router host adapter & connectBridgeRouter bidirectional sync', async () => {
    function createFakeTanStackRouter(
      initialPath: string,
      basepath = '/',
    ): BridgeHostTanStackRouterLike & {
      triggerNavigate: (to: string) => void;
    } {
      const resolvedListeners = new Set<() => void>();
      const router: BridgeHostTanStackRouterLike & {
        triggerNavigate: (to: string) => void;
      } = {
        basepath,
        buildLocation: () => ({}),
        state: {
          location: {
            pathname: initialPath,
            searchStr: '',
            hash: '',
            href: initialPath,
          },
        },
        subscribe(eventType, listener) {
          if (eventType === 'onResolved') {
            resolvedListeners.add(listener);
            return () => resolvedListeners.delete(listener);
          }
          return () => {};
        },
        navigate({ to }) {
          const nextFull = basepath !== '/' ? joinBasename(to, basepath) : to;
          const parsed = new URL(nextFull, 'http://mf.test');
          router.state.location = {
            pathname: parsed.pathname,
            searchStr: parsed.search,
            hash: parsed.hash,
            href: `${parsed.pathname}${parsed.search}${parsed.hash}`,
          };
          for (const listener of resolvedListeners) listener();
        },
        triggerNavigate(to: string) {
          router.navigate({ to });
        },
      };
      return router;
    }

    const hostTanStack = createFakeTanStackRouter('/app/shop/items/1', '/app');
    const producerTanStack = createFakeTanStackRouter(
      '/app/shop/items/1',
      '/app/shop',
    );

    let connectedBase: string | undefined;
    const TanStackProducerApp = () => {
      const bridge = useBridgeRouter();
      connectedBase = bridge?.routerBasename;
      useEffect(() => {
        if (!bridge?.navigation) return;
        const conn = connectBridgeRouter(producerTanStack, {
          navigation: bridge.navigation,
          basename: bridge.routerBasename,
        });
        return () => conn.dispose();
      }, [bridge?.navigation, bridge?.routerBasename]);
      return <div data-testid="ts-producer">{bridge?.routerBasename}</div>;
    };

    const provider = createBridgeComponent({
      rootComponent: TanStackProducerApp,
    });
    const { instance, remote } = createMockBridgeRemote('ts/App', provider);
    const RemoteTanStack = createReactRemote({ remote, instance });

    render(
      <BridgeRouterProvider value={{ router: hostTanStack, splat: 'items/1' }}>
        <RemoteTanStack />
      </BridgeRouterProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('ts-producer')).toHaveTextContent('/app/shop');
    });
    expect(connectedBase).toBe('/app/shop');

    // Host TanStack Router navigates -> Producer TanStack Router syncs
    act(() => {
      hostTanStack.triggerNavigate('/shop/checkout?step=2');
    });
    expect(producerTanStack.state.location.href).toBe(
      '/app/shop/checkout?step=2',
    );

    // Producer TanStack Router navigates -> Host TanStack Router syncs
    act(() => {
      producerTanStack.triggerNavigate('/receipt/88');
    });
    expect(hostTanStack.state.location.href).toBe('/app/shop/receipt/88');
  });

  it('Mode 4: createReactRemoteFactory supports autoInject, explicit overrides, and browser fallback outside router', async () => {
    window.history.replaceState(null, '', '/fallback/hello');
    const navigateSpy = rs.fn();
    let inRouterContext = true;

    const captured: Array<{
      basename?: string;
      hasNavigation: boolean;
      location?: string;
    }> = [];

    const FactoryProbe = () => {
      const bridge = useBridgeRouter();
      captured.push({
        basename: bridge?.routerBasename,
        hasNavigation: Boolean(bridge?.navigation),
        location: bridge?.navigation?.getLocation(),
      });
      return <div data-testid="factory-base">{bridge?.routerBasename}</div>;
    };

    const provider = createBridgeComponent({ rootComponent: FactoryProbe });
    const { instance, remote } = createMockBridgeRemote(
      'factory/App',
      provider,
    );

    const { createReactRemote: createFrameworkRemote } =
      createReactRemoteFactory({
        getInstance: () => instance,
        useHostRouter: ({ inferBasename, hasMemoryRoute }) => {
          if (!inRouterContext) return null;
          return {
            location: { pathname: '/portal/orders/5', search: '', hash: '' },
            navigate: navigateSpy,
            splat: inferBasename && !hasMemoryRoute ? 'orders/5' : undefined,
          };
        },
      });

    // 1. Inside framework router: autoInject infers basename '/portal' & wires navigation
    const AutoRemote = createFrameworkRemote({ remote });
    const { unmount } = render(<AutoRemote />);
    await waitFor(() => {
      expect(screen.getByTestId('factory-base')).toHaveTextContent('/portal');
    });
    expect(captured.at(-1)).toMatchObject({
      basename: '/portal',
      hasNavigation: true,
      location: '/portal/orders/5',
    });
    unmount();

    // 2. Outside framework router (useHostRouter returns null): falls back to createBrowserNavigation()
    inRouterContext = false;
    const FallbackRemote = createFrameworkRemote({
      remote,
      basename: '/fallback',
    });
    const renderedFallback = render(<FallbackRemote />);
    await waitFor(() => {
      expect(screen.getByTestId('factory-base')).toHaveTextContent('/fallback');
    });
    expect(captured.at(-1)).toMatchObject({
      basename: '/fallback',
      hasNavigation: true,
      location: '/fallback/hello',
    });
    renderedFallback.unmount();

    // 3. autoInject: false delegates cleanly to native createReactRemote
    inRouterContext = true;
    const NativeRemote = createFrameworkRemote({
      remote,
      instance,
      autoInject: false,
    });
    const renderedNative = render(<NativeRemote />);
    await waitFor(() => {
      expect(screen.getByTestId('factory-base')).toHaveTextContent('/');
    });
    expect(captured.at(-1)?.hasNavigation).toBe(false);
    renderedNative.unmount();
  });

  it('populates isSSR and initialLocation during server-side renderStream', async () => {
    let observedSSR: boolean | undefined;
    let observedRelative: string | undefined;
    const ServerProbe = () => {
      const bridge = useBridgeRouter();
      observedSSR = bridge?.isSSR;
      observedRelative = bridge?.initialLocation.relativePath;
      return React.createElement(
        'div',
        null,
        bridge?.initialLocation.relativePath,
      );
    };

    const serverProvider = createServerBridgeComponent({
      rootComponent: ServerProbe,
      async renderStream(app) {
        const { renderToStaticMarkup } = await import('react-dom/server');
        const html = renderToStaticMarkup(app);
        return {
          stream: new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode(html));
              controller.close();
            },
          }),
          snapshot: Promise.resolve({}),
          abort() {},
        };
      },
    });

    const controller = new AbortController();
    const res = await serverProvider().renderStream!({
      instanceId: 'ssr-1',
      identifierPrefix: 'mf_',
      url: 'https://host.test/shop/items/9?view=full',
      basename: '/shop',
      props: {},
      signal: controller.signal,
    });
    expect(res.protocol).toBe('module-federation/bridge-ssr/producer/v1');
    expect(observedSSR).toBe(true);
    expect(observedRelative).toBe('/items/9?view=full');
  });

  it('keeps plain remote React components at zero router subscriptions and preserves state across basename/route changes', async () => {
    const subscribeSpy = rs.fn(() => () => {});
    const useHostRouterSpy = rs.fn();
    let mountCount = 0;

    function StatefulPlainCard({ label }: { label: string }) {
      const [clicks, setClicks] = React.useState(0);
      useEffect(() => {
        mountCount += 1;
      }, []);
      return (
        <button
          data-testid="plain-counter"
          onClick={() => setClicks((c) => c + 1)}
        >
          {label}:{clicks}
        </button>
      );
    }

    const plainRt = remoteRuntime({ default: StatefulPlainCard });
    const routerWithSubscribe = {
      location: { pathname: '/shop/a', search: '', hash: '' },
      navigate: rs.fn(),
      subscribe: subscribeSpy,
    };

    // 1. Direct createReactRemote with explicit router.subscribe
    const DirectPlain = createReactRemote<{ label: string }>(
      () => plainRt.remote(),
      {
        instance: plainRt.instance,
        router: routerWithSubscribe,
      },
    );
    const directView = render(<DirectPlain label="direct" />);
    const directBtn = await directView.findByTestId('plain-counter');
    fireEvent.click(directBtn);
    expect(directBtn).toHaveTextContent('direct:1');
    expect(subscribeSpy).not.toHaveBeenCalled();
    expect(mountCount).toBe(1);
    directView.unmount();

    // 2. Factory createReactRemote with useHostRouter + changing basename
    mountCount = 0;
    let currentBase = '/shop/100';
    const { createReactRemote: createFactoryRemote } = createReactRemoteFactory(
      {
        getInstance: () => plainRt.instance,
        useHostRouter: () => {
          useHostRouterSpy();
          return {
            basename: currentBase,
            router: routerWithSubscribe,
          };
        },
      },
    );
    const FactoryPlain = createFactoryRemote<{ label: string }>(() =>
      plainRt.remote(),
    );
    const factoryView = render(<FactoryPlain label="v1" />);
    const factoryBtn = await factoryView.findByTestId('plain-counter');
    fireEvent.click(factoryBtn);
    expect(factoryBtn).toHaveTextContent('v1:1');

    currentBase = '/shop/200';
    factoryView.rerender(<FactoryPlain label="v2" />);
    expect(factoryView.getByTestId('plain-counter')).toHaveTextContent('v2:1');
    expect(mountCount).toBe(1);
    expect(subscribeSpy).not.toHaveBeenCalled();
    expect(useHostRouterSpy).not.toHaveBeenCalled();
    factoryView.unmount();
  });

  it('forwards navigation state and supports go(delta) across real hooks, Data Router, and object-style host adapters', async () => {
    // 1. Real React Router declarative hooks host (<MemoryRouter> + useLocation/useNavigate)
    let hooksNav: BridgeNavigation | undefined;
    let latestHostState: unknown;
    let latestHostPath = '';
    const HooksRemoteProbe = () => {
      const bridge = useBridgeRouter();
      hooksNav = bridge?.navigation;
      return (
        <span data-testid="hooks-state-probe">{bridge?.routerBasename}</span>
      );
    };
    const hooksRt = createMockBridgeRemote(
      'hooks/StateApp',
      createBridgeComponent({ rootComponent: HooksRemoteProbe }),
    );
    const HooksRemote = createReactRemote(() => hooksRt.remote(), {
      instance: hooksRt.instance,
    });
    function DeclarativeHostRoute() {
      const location = useLocation();
      const navigate = useNavigate();
      const params = useParams();
      latestHostPath = location.pathname;
      latestHostState = location.state;
      return (
        <BridgeRouterProvider
          value={{ location, navigate, splat: params['*'] }}
        >
          <HooksRemote />
        </BridgeRouterProvider>
      );
    }

    const hooksView = render(
      <MemoryRouter initialEntries={['/shop/start']}>
        <Routes>
          <Route path="/shop/*" element={<DeclarativeHostRoute />} />
        </Routes>
      </MemoryRouter>,
    );
    await hooksView.findByTestId('hooks-state-probe');
    expect(hooksNav).toBeDefined();
    expect(typeof hooksNav?.go).toBe('function');

    const listener = rs.fn();
    const unsub = hooksNav!.subscribe(listener);

    await act(async () => {
      await hooksNav!.navigate('/shop/detail', { state: { n: 1 } });
    });
    await waitFor(() => {
      expect(latestHostPath).toBe('/shop/detail');
      expect(latestHostState).toEqual({ n: 1 });
    });

    const callsBeforeReplace = listener.mock.calls.length;
    await act(async () => {
      await hooksNav!.navigate('/shop/detail', {
        replace: true,
        state: { n: 2 },
      });
    });
    await waitFor(() => {
      expect(latestHostPath).toBe('/shop/detail');
      expect(latestHostState).toEqual({ n: 2 });
    });
    expect(listener.mock.calls.length).toBeGreaterThan(callsBeforeReplace);

    await act(async () => {
      await hooksNav!.go!(-1);
    });
    await waitFor(() => {
      expect(latestHostPath).toBe('/shop/start');
    });
    unsub();
    hooksView.unmount();

    // 2. Real React Router Data Router host (createMemoryRouter)
    let drNav: BridgeNavigation | undefined;
    const DrRemoteProbe = () => {
      const bridge = useBridgeRouter();
      drNav = bridge?.navigation;
      return <span data-testid="dr-state-probe">{bridge?.routerBasename}</span>;
    };
    const drRt = createMockBridgeRemote(
      'dr/StateApp',
      createBridgeComponent({ rootComponent: DrRemoteProbe }),
    );
    const DrRemote = createReactRemote(() => drRt.remote(), {
      instance: drRt.instance,
    });
    const hostDataRouter = createMemoryRouter(
      [{ path: '/shop/*', element: <div>host</div> }],
      { initialEntries: ['/shop/start'] },
    );
    const drView = render(
      <BridgeRouterProvider
        value={{ router: hostDataRouter, basename: '/shop' }}
      >
        <DrRemote />
      </BridgeRouterProvider>,
    );
    await drView.findByTestId('dr-state-probe');
    expect(drNav).toBeDefined();
    expect(typeof drNav?.go).toBe('function');

    await act(async () => {
      await drNav!.navigate('/shop/next', { state: { from: 'dr-push' } });
    });
    expect(hostDataRouter.state.location.pathname).toBe('/shop/next');
    expect(hostDataRouter.state.location.state).toEqual({ from: 'dr-push' });

    await act(async () => {
      await drNav!.navigate('/shop/next', {
        replace: true,
        state: { from: 'dr-replace' },
      });
    });
    expect(hostDataRouter.state.location.pathname).toBe('/shop/next');
    expect(hostDataRouter.state.location.state).toEqual({
      from: 'dr-replace',
    });

    await act(async () => {
      await drNav!.go!(-1);
    });
    expect(hostDataRouter.state.location.pathname).toBe('/shop/start');
    drView.unmount();
    hostDataRouter.dispose();

    // 3. Object-style hooks host (e.g. TanStack-style) preserves state & falls back to window.history.go
    const objectNavigate = rs.fn();
    const explicitGo = rs.fn();
    const historyGoSpy = rs
      .spyOn(window.history, 'go')
      .mockImplementation(() => {});
    let objNav: BridgeNavigation | undefined;
    let explicitGoNav: BridgeNavigation | undefined;
    const ObjProbe = () => {
      objNav = useBridgeRouter()?.navigation;
      return <span data-testid="obj-state-probe">ok</span>;
    };
    const ExplicitGoProbe = () => {
      explicitGoNav = useBridgeRouter()?.navigation;
      return <span data-testid="explicit-go-probe">ok</span>;
    };
    const objRt = createMockBridgeRemote(
      'obj/StateApp',
      createBridgeComponent({ rootComponent: ObjProbe }),
    );
    const explicitGoRt = createMockBridgeRemote(
      'obj/ExplicitGoApp',
      createBridgeComponent({ rootComponent: ExplicitGoProbe }),
    );
    const ObjRemote = createReactRemote(() => objRt.remote(), {
      instance: objRt.instance,
    });
    const ExplicitGoRemote = createReactRemote(() => explicitGoRt.remote(), {
      instance: explicitGoRt.instance,
    });

    const objView = render(
      <>
        <BridgeRouterProvider
          value={{
            location: { pathname: '/shop/a' },
            navigate: objectNavigate,
            navigateStyle: 'object',
            basename: '/shop',
          }}
        >
          <ObjRemote />
        </BridgeRouterProvider>
        <BridgeRouterProvider
          value={{
            location: { pathname: '/shop/a' },
            navigate: objectNavigate,
            go: explicitGo,
            navigateStyle: 'object',
            basename: '/shop',
          }}
        >
          <ExplicitGoRemote />
        </BridgeRouterProvider>
      </>,
    );
    await objView.findByTestId('obj-state-probe');
    await objView.findByTestId('explicit-go-probe');

    objNav!.navigate('/shop/b', { replace: true, state: { tag: 'obj' } });
    expect(objectNavigate).toHaveBeenCalledWith({
      to: '/shop/b',
      replace: true,
      state: { tag: 'obj' },
    });
    objNav!.go!(-1);
    expect(historyGoSpy).toHaveBeenCalledWith(-1);

    explicitGoNav!.go!(-2);
    expect(explicitGo).toHaveBeenCalledWith(-2);

    historyGoSpy.mockRestore();
    objView.unmount();
  });

  it('supports getInstance: () => null + useHostRouter providing instance in CSR & SSR while keeping plain components unsubscribed and unremounted', async () => {
    const subscribeSpy = rs.fn(() => () => {});
    const routerWithSubscribe = {
      location: { pathname: '/shop/a', search: '', hash: '' },
      navigate: rs.fn(),
      subscribe: subscribeSpy,
    };

    // 1. CSR plain component: loads via useHostRouter().instance, 0 router.subscribe, 0 remount on basename change
    let mountCount = 0;
    function StatefulPlainCard({ label }: { label: string }) {
      const [clicks, setClicks] = React.useState(0);
      useEffect(() => {
        mountCount += 1;
      }, []);
      return (
        <button
          data-testid="router-inst-plain"
          onClick={() => setClicks((c) => c + 1)}
        >
          {label}:{clicks}
        </button>
      );
    }

    const plainRt = remoteRuntime({ default: StatefulPlainCard });
    let currentBase = '/shop/100';
    const csrPlainFactory = createReactRemoteFactory({
      getInstance: () => null,
      useHostRouter: () => ({
        instance: plainRt.instance,
        basename: currentBase,
        router: routerWithSubscribe,
      }),
    });
    const FactoryPlain = csrPlainFactory.createReactRemote<{ label: string }>(
      () => plainRt.remote(),
    );
    const plainView = render(<FactoryPlain label="v1" />);
    const plainBtn = await plainView.findByTestId('router-inst-plain');
    fireEvent.click(plainBtn);
    expect(plainBtn).toHaveTextContent('v1:1');

    currentBase = '/shop/200';
    plainView.rerender(<FactoryPlain label="v2" />);
    expect(plainView.getByTestId('router-inst-plain')).toHaveTextContent(
      'v2:1',
    );
    expect(mountCount).toBe(1);
    expect(subscribeSpy).not.toHaveBeenCalled();
    plainView.unmount();

    // 2. CSR Bridge component: loads via useHostRouter().instance and receives basename
    const BridgeApp = () => {
      const bridge = useBridgeRouter();
      return (
        <div data-testid="router-inst-bridge">{bridge?.routerBasename}</div>
      );
    };
    const bridgeProvider = createBridgeComponent({ rootComponent: BridgeApp });
    const bridgeRt = createMockBridgeRemote('shop/App', bridgeProvider);
    const csrBridgeFactory = createReactRemoteFactory({
      getInstance: () => null,
      useHostRouter: () => ({
        instance: bridgeRt.instance,
        basename: '/shop/bridge',
        router: routerWithSubscribe,
      }),
    });
    const FactoryBridge = csrBridgeFactory.createReactRemote(() =>
      bridgeRt.remote(),
    );
    const bridgeView = render(<FactoryBridge />);
    expect(
      await bridgeView.findByTestId('router-inst-bridge'),
    ).toHaveTextContent('/shop/bridge');
    bridgeView.unmount();

    // 3. SSR plain component: loads via useHostRouter().instance without throwing, 0 router.subscribe
    subscribeSpy.mockClear();
    const ssrPlainRt = remoteRuntime({
      default: ({ label }: { label: string }) => (
        <span data-testid="ssr-plain">{label}</span>
      ),
    });
    const ssrPlainFactory = createServerReactRemoteFactory({
      getInstance: () => null,
      useHostRouter: () => ({
        instance: ssrPlainRt.instance,
        basename: '/shop',
        router: routerWithSubscribe,
      }),
    });
    const SsrPlain = ssrPlainFactory.createReactRemote<{ label: string }>(() =>
      ssrPlainRt.remote(),
    );
    const plainSsrHtml = await streamHost(<SsrPlain label="ssr-ok" />).result;
    expect(plainSsrHtml).toContain('ssr-ok');
    expect(subscribeSpy).not.toHaveBeenCalled();

    // 4. SSR Bridge component: loads via useHostRouter().instance and streams remote HTML with basename
    const encoder = new TextEncoder();
    let capturedBasename: string | undefined;
    const ssrBridgeProvider = createServerBridgeComponent({
      rootComponent: () => null,
      async renderStream(_app, info) {
        capturedBasename = info.basename;
        return {
          stream: new ReadableStream({
            start(controller) {
              controller.enqueue(encoder.encode('<p>ssr-bridge-body</p>'));
              controller.close();
            },
          }),
          snapshot: Promise.resolve({}),
          abort() {},
        };
      },
    });
    const ssrBridgeRt = remoteRuntime({ default: ssrBridgeProvider }, 'bridge');
    const ssrBridgeFactory = createServerReactRemoteFactory({
      getInstance: () => null,
      useHostRouter: () => ({
        instance: ssrBridgeRt.instance,
        basename: '/inventory',
        router: routerWithSubscribe,
      }),
    });
    const SsrBridge = ssrBridgeFactory.createReactRemote(() =>
      ssrBridgeRt.remote(),
    );
    const bridgeSsrHtml = await streamHost(<SsrBridge />).result;
    expect(bridgeSsrHtml).toContain('ssr-bridge-body');
    expect(capturedBasename).toBe('/inventory');
  });

  it('preserves instance when useHostRouter returns { instance, router: dataRouter, basename } in CSR & SSR', async () => {
    const createMockDataRouter = (initialPath: string) => {
      const listeners = new Set<() => void>();
      const subscribe = rs.fn((listener: () => void) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      });
      const dataRouter = {
        state: {
          location: {
            pathname: initialPath,
            search: '',
            hash: '',
          },
        },
        subscribe,
        navigate: rs.fn((to: string | number) => {
          if (typeof to === 'string') {
            const parsed = new URL(to, 'http://mf.test');
            dataRouter.state.location = {
              pathname: parsed.pathname,
              search: parsed.search,
              hash: parsed.hash,
            };
            for (const listener of listeners) listener();
          }
        }),
      };
      return { dataRouter, subscribe };
    };

    // 1. CSR plain component with real Data Router + scoped instance (no subscribe, no remount)
    let mountCount = 0;
    function StatefulPlainCard({ label }: { label: string }) {
      const [clicks, setClicks] = React.useState(0);
      useEffect(() => {
        mountCount += 1;
      }, []);
      return (
        <button
          data-testid="data-router-plain"
          onClick={() => setClicks((c) => c + 1)}
        >
          {label}:{clicks}
        </button>
      );
    }

    const plainRt = remoteRuntime({ default: StatefulPlainCard });
    const plainRouter = createMockDataRouter('/shop/a');
    let currentBase = '/shop/100';
    const csrPlainFactory = createReactRemoteFactory({
      getInstance: () => null,
      useHostRouter: () => ({
        instance: plainRt.instance,
        router: plainRouter.dataRouter,
        basename: currentBase,
      }),
    });
    const FactoryPlain = csrPlainFactory.createReactRemote<{ label: string }>(
      () => plainRt.remote(),
    );
    const plainView = render(<FactoryPlain label="v1" />);
    const plainBtn = await plainView.findByTestId('data-router-plain');
    fireEvent.click(plainBtn);
    expect(plainBtn).toHaveTextContent('v1:1');

    currentBase = '/shop/200';
    plainView.rerender(<FactoryPlain label="v2" />);
    expect(plainView.getByTestId('data-router-plain')).toHaveTextContent(
      'v2:1',
    );
    expect(mountCount).toBe(1);
    expect(plainRouter.subscribe).not.toHaveBeenCalled();
    plainView.unmount();

    // 2. CSR Bridge component with real Data Router + scoped instance
    let observedLocation: string | undefined;
    const BridgeApp = () => {
      const bridge = useBridgeRouter();
      observedLocation = bridge?.navigation?.getLocation();
      return (
        <div data-testid="data-router-bridge">{bridge?.routerBasename}</div>
      );
    };
    const bridgeProvider = createBridgeComponent({ rootComponent: BridgeApp });
    const bridgeRt = createMockBridgeRemote('shop/App', bridgeProvider);
    const bridgeRouter = createMockDataRouter('/shop/bridge/items');
    const csrBridgeFactory = createReactRemoteFactory({
      getInstance: () => null,
      useHostRouter: () => ({
        instance: bridgeRt.instance,
        router: bridgeRouter.dataRouter,
        basename: '/shop/bridge',
      }),
    });
    const FactoryBridge = csrBridgeFactory.createReactRemote(() =>
      bridgeRt.remote(),
    );
    const bridgeView = render(<FactoryBridge />);
    expect(
      await bridgeView.findByTestId('data-router-bridge'),
    ).toHaveTextContent('/shop/bridge');
    expect(observedLocation).toBe('/shop/bridge/items');
    bridgeView.unmount();

    // 3. SSR plain component with real Data Router + scoped instance (no subscribe)
    const ssrPlainRouter = createMockDataRouter('/shop/ssr');
    const ssrPlainRt = remoteRuntime({
      default: ({ label }: { label: string }) => (
        <span data-testid="ssr-data-router-plain">{label}</span>
      ),
    });
    const ssrPlainFactory = createServerReactRemoteFactory({
      getInstance: () => null,
      useHostRouter: () => ({
        instance: ssrPlainRt.instance,
        router: ssrPlainRouter.dataRouter,
        basename: '/shop',
      }),
    });
    const SsrPlain = ssrPlainFactory.createReactRemote<{ label: string }>(() =>
      ssrPlainRt.remote(),
    );
    const plainSsrHtml = await streamHost(<SsrPlain label="ssr-dr-ok" />)
      .result;
    expect(plainSsrHtml).toContain('ssr-dr-ok');
    expect(ssrPlainRouter.subscribe).not.toHaveBeenCalled();

    // 4. SSR Bridge component with real Data Router + scoped instance
    const ssrBridgeRouter = createMockDataRouter('/inventory/items');
    const encoder = new TextEncoder();
    let capturedBasename: string | undefined;
    const ssrBridgeProvider = createServerBridgeComponent({
      rootComponent: () => null,
      async renderStream(_app, info) {
        capturedBasename = info.basename;
        return {
          stream: new ReadableStream({
            start(controller) {
              controller.enqueue(encoder.encode('<p>ssr-dr-bridge-body</p>'));
              controller.close();
            },
          }),
          snapshot: Promise.resolve({}),
          abort() {},
        };
      },
    });
    const ssrBridgeRt = remoteRuntime({ default: ssrBridgeProvider }, 'bridge');
    const ssrBridgeFactory = createServerReactRemoteFactory({
      getInstance: () => null,
      useHostRouter: () => ({
        instance: ssrBridgeRt.instance,
        router: ssrBridgeRouter.dataRouter,
        basename: '/inventory',
      }),
    });
    const SsrBridge = ssrBridgeFactory.createReactRemote(() =>
      ssrBridgeRt.remote(),
    );
    const bridgeSsrHtml = await streamHost(<SsrBridge />).result;
    expect(bridgeSsrHtml).toContain('ssr-dr-bridge-body');
    expect(capturedBasename).toBe('/inventory');
  });

  it('preserves instance and host state when useHostRouter returns direct hooks object or Object.assign(dataRouter, { instance }) in CSR & SSR', async () => {
    const createMockDataRouter = (initialPath: string, basename?: string) => {
      const listeners = new Set<() => void>();
      const subscribe = rs.fn((listener: () => void) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      });
      const dataRouter = {
        ...(basename !== undefined ? { basename } : {}),
        state: {
          location: {
            pathname: initialPath,
            search: '',
            hash: '',
          },
        },
        subscribe,
        navigate: rs.fn((to: string | number) => {
          if (typeof to === 'string') {
            const parsed = new URL(to, 'http://mf.test');
            dataRouter.state.location = {
              pathname: parsed.pathname,
              search: parsed.search,
              hash: parsed.hash,
            };
            for (const listener of listeners) listener();
          }
        }),
      };
      return { dataRouter, subscribe };
    };

    // --- Direct flat hooks object: { location, navigate, instance, basename } ---
    // 1a. CSR plain component (no subscribe, no remount on basename change)
    let hooksPlainMounts = 0;
    function HooksPlainCard({ label }: { label: string }) {
      const [clicks, setClicks] = React.useState(0);
      useEffect(() => {
        hooksPlainMounts += 1;
      }, []);
      return (
        <button
          data-testid="direct-hooks-plain"
          onClick={() => setClicks((c) => c + 1)}
        >
          {label}:{clicks}
        </button>
      );
    }

    const hooksPlainRt = remoteRuntime({ default: HooksPlainCard });
    const hooksPlainSubscribe = rs.fn(() => () => {});
    let hooksBase = '/shop/a';
    const csrHooksPlainFactory = createReactRemoteFactory({
      getInstance: () => null,
      useHostRouter: () => ({
        location: { pathname: `${hooksBase}/item`, search: '', hash: '' },
        navigate: rs.fn(),
        subscribe: hooksPlainSubscribe,
        instance: hooksPlainRt.instance,
        basename: hooksBase,
      }),
    });
    const HooksPlain = csrHooksPlainFactory.createReactRemote<{
      label: string;
    }>(() => hooksPlainRt.remote());
    const hooksPlainView = render(<HooksPlain label="h1" />);
    const hooksPlainBtn =
      await hooksPlainView.findByTestId('direct-hooks-plain');
    fireEvent.click(hooksPlainBtn);
    expect(hooksPlainBtn).toHaveTextContent('h1:1');
    hooksBase = '/shop/b';
    hooksPlainView.rerender(<HooksPlain label="h2" />);
    expect(hooksPlainView.getByTestId('direct-hooks-plain')).toHaveTextContent(
      'h2:1',
    );
    expect(hooksPlainMounts).toBe(1);
    expect(hooksPlainSubscribe).not.toHaveBeenCalled();
    hooksPlainView.unmount();

    // 1b. CSR Bridge component
    let hooksBridgeLoc: string | undefined;
    const HooksBridgeApp = () => {
      const bridge = useBridgeRouter();
      hooksBridgeLoc = bridge?.navigation?.getLocation();
      return (
        <div data-testid="direct-hooks-bridge">{bridge?.routerBasename}</div>
      );
    };
    const hooksBridgeRt = createMockBridgeRemote(
      'hooks/App',
      createBridgeComponent({ rootComponent: HooksBridgeApp }),
    );
    const csrHooksBridgeFactory = createReactRemoteFactory({
      getInstance: () => null,
      useHostRouter: () => ({
        location: { pathname: '/direct-hooks/orders', search: '', hash: '' },
        navigate: rs.fn(),
        instance: hooksBridgeRt.instance,
        basename: '/direct-hooks',
      }),
    });
    const HooksBridge = csrHooksBridgeFactory.createReactRemote(() =>
      hooksBridgeRt.remote(),
    );
    const hooksBridgeView = render(<HooksBridge />);
    expect(
      await hooksBridgeView.findByTestId('direct-hooks-bridge'),
    ).toHaveTextContent('/direct-hooks');
    expect(hooksBridgeLoc).toBe('/direct-hooks/orders');
    hooksBridgeView.unmount();

    // 1c. SSR plain component
    const ssrHooksPlainSubscribe = rs.fn(() => () => {});
    const ssrHooksPlainRt = remoteRuntime({
      default: ({ label }: { label: string }) => <span>{label}</span>,
    });
    const ssrHooksPlainFactory = createServerReactRemoteFactory({
      getInstance: () => null,
      useHostRouter: () => ({
        location: { pathname: '/hooks-ssr/page', search: '', hash: '' },
        navigate: rs.fn(),
        subscribe: ssrHooksPlainSubscribe,
        instance: ssrHooksPlainRt.instance,
        basename: '/hooks-ssr',
      }),
    });
    const SsrHooksPlain = ssrHooksPlainFactory.createReactRemote<{
      label: string;
    }>(() => ssrHooksPlainRt.remote());
    const ssrHooksPlainHtml = await streamHost(
      <SsrHooksPlain label="ssr-direct-hooks-plain" />,
    ).result;
    expect(ssrHooksPlainHtml).toContain('ssr-direct-hooks-plain');
    expect(ssrHooksPlainSubscribe).not.toHaveBeenCalled();

    // 1d. SSR Bridge component
    const encoder = new TextEncoder();
    let hooksCapturedBasename: string | undefined;
    const ssrHooksBridgeRt = remoteRuntime(
      {
        default: createServerBridgeComponent({
          rootComponent: () => null,
          async renderStream(_app, info) {
            hooksCapturedBasename = info.basename;
            return {
              stream: new ReadableStream({
                start(controller) {
                  controller.enqueue(
                    encoder.encode('<p>ssr-direct-hooks-bridge</p>'),
                  );
                  controller.close();
                },
              }),
              snapshot: Promise.resolve({}),
              abort() {},
            };
          },
        }),
      },
      'bridge',
    );
    const ssrHooksBridgeFactory = createServerReactRemoteFactory({
      getInstance: () => null,
      useHostRouter: () => ({
        location: { pathname: '/hooks-ssr-bridge/view', search: '', hash: '' },
        navigate: rs.fn(),
        instance: ssrHooksBridgeRt.instance,
        basename: '/hooks-ssr-bridge',
      }),
    });
    const SsrHooksBridge = ssrHooksBridgeFactory.createReactRemote(() =>
      ssrHooksBridgeRt.remote(),
    );
    const ssrHooksBridgeHtml = await streamHost(<SsrHooksBridge />).result;
    expect(ssrHooksBridgeHtml).toContain('ssr-direct-hooks-bridge');
    expect(hooksCapturedBasename).toBe('/hooks-ssr-bridge');

    // --- Direct Data Router: Object.assign(dataRouter, { instance }) ---
    // 2a. CSR plain component (no subscribe, no remount)
    let drPlainMounts = 0;
    function DirectDrPlainCard({ label }: { label: string }) {
      const [clicks, setClicks] = React.useState(0);
      useEffect(() => {
        drPlainMounts += 1;
      }, []);
      return (
        <button
          data-testid="direct-dr-plain"
          onClick={() => setClicks((c) => c + 1)}
        >
          {label}:{clicks}
        </button>
      );
    }

    const drPlainRt = remoteRuntime({ default: DirectDrPlainCard });
    const drPlainRouter = createMockDataRouter('/dr/a', '/dr');
    const csrDrPlainFactory = createReactRemoteFactory({
      getInstance: () => null,
      useHostRouter: () =>
        Object.assign(drPlainRouter.dataRouter, {
          instance: drPlainRt.instance,
        }),
    });
    const DirectDrPlain = csrDrPlainFactory.createReactRemote<{
      label: string;
    }>(() => drPlainRt.remote());
    const drPlainView = render(<DirectDrPlain label="d1" />);
    const drPlainBtn = await drPlainView.findByTestId('direct-dr-plain');
    fireEvent.click(drPlainBtn);
    expect(drPlainBtn).toHaveTextContent('d1:1');
    drPlainRouter.dataRouter.basename = '/dr-next';
    drPlainView.rerender(<DirectDrPlain label="d2" />);
    expect(drPlainView.getByTestId('direct-dr-plain')).toHaveTextContent(
      'd2:1',
    );
    expect(drPlainMounts).toBe(1);
    expect(drPlainRouter.subscribe).not.toHaveBeenCalled();
    drPlainView.unmount();

    // 2b. CSR Bridge component
    let drBridgeLoc: string | undefined;
    const DirectDrBridgeApp = () => {
      const bridge = useBridgeRouter();
      drBridgeLoc = bridge?.navigation?.getLocation();
      return <div data-testid="direct-dr-bridge">{bridge?.routerBasename}</div>;
    };
    const drBridgeRt = createMockBridgeRemote(
      'dr/App',
      createBridgeComponent({ rootComponent: DirectDrBridgeApp }),
    );
    const drBridgeRouter = createMockDataRouter(
      '/direct-dr/items',
      '/direct-dr',
    );
    const csrDrBridgeFactory = createReactRemoteFactory({
      getInstance: () => null,
      useHostRouter: () =>
        Object.assign(drBridgeRouter.dataRouter, {
          instance: drBridgeRt.instance,
        }),
    });
    const DirectDrBridge = csrDrBridgeFactory.createReactRemote(() =>
      drBridgeRt.remote(),
    );
    const drBridgeView = render(<DirectDrBridge />);
    expect(
      await drBridgeView.findByTestId('direct-dr-bridge'),
    ).toHaveTextContent('/direct-dr');
    expect(drBridgeLoc).toBe('/direct-dr/items');
    drBridgeView.unmount();

    // 2c. SSR plain component (no subscribe)
    const ssrDrPlainRouter = createMockDataRouter('/dr-ssr/page');
    const ssrDrPlainRt = remoteRuntime({
      default: ({ label }: { label: string }) => <span>{label}</span>,
    });
    const ssrDrPlainFactory = createServerReactRemoteFactory({
      getInstance: () => null,
      useHostRouter: () =>
        Object.assign(ssrDrPlainRouter.dataRouter, {
          instance: ssrDrPlainRt.instance,
        }),
    });
    const SsrDrPlain = ssrDrPlainFactory.createReactRemote<{ label: string }>(
      () => ssrDrPlainRt.remote(),
    );
    const ssrDrPlainHtml = await streamHost(
      <SsrDrPlain label="ssr-direct-dr-plain" />,
    ).result;
    expect(ssrDrPlainHtml).toContain('ssr-direct-dr-plain');
    expect(ssrDrPlainRouter.subscribe).not.toHaveBeenCalled();

    // 2d. SSR Bridge component
    const ssrDrBridgeRouter = createMockDataRouter(
      '/dr-ssr-bridge/view',
      '/dr-ssr-bridge',
    );
    let drCapturedBasename: string | undefined;
    const ssrDrBridgeRt = remoteRuntime(
      {
        default: createServerBridgeComponent({
          rootComponent: () => null,
          async renderStream(_app, info) {
            drCapturedBasename = info.basename;
            return {
              stream: new ReadableStream({
                start(controller) {
                  controller.enqueue(
                    encoder.encode('<p>ssr-direct-dr-bridge</p>'),
                  );
                  controller.close();
                },
              }),
              snapshot: Promise.resolve({}),
              abort() {},
            };
          },
        }),
      },
      'bridge',
    );
    const ssrDrBridgeFactory = createServerReactRemoteFactory({
      getInstance: () => null,
      useHostRouter: () =>
        Object.assign(ssrDrBridgeRouter.dataRouter, {
          instance: ssrDrBridgeRt.instance,
        }),
    });
    const SsrDrBridge = ssrDrBridgeFactory.createReactRemote(() =>
      ssrDrBridgeRt.remote(),
    );
    const ssrDrBridgeHtml = await streamHost(<SsrDrBridge />).result;
    expect(ssrDrBridgeHtml).toContain('ssr-direct-dr-bridge');
    expect(drCapturedBasename).toBe('/dr-ssr-bridge');
  });

  it('implements BridgeNavigation.getSnapshot across hooks, Data Router, TanStack Router, and createBrowserNavigation while preserving { idx } business state', () => {
    // 1. Hooks host adapter (<BridgeRouterProvider>): returns { url, state, key } and notifies on same-URL state/key changes
    let capturedHooksNav: BridgeNavigation | undefined;
    function CaptureHooksNav() {
      capturedHooksNav = useHostBridgeRouter()?.navigation;
      return null;
    }
    const hooksNavigate = rs.fn();
    const hooksView = render(
      <BridgeRouterProvider
        value={{
          location: {
            pathname: '/shop/a',
            search: '?tab=1',
            hash: '#top',
            state: { idx: 17, n: 4 },
            key: 'k1',
          },
          navigate: hooksNavigate,
          basename: '/shop',
        }}
      >
        <CaptureHooksNav />
      </BridgeRouterProvider>,
    );
    expect(capturedHooksNav?.getSnapshot?.()).toEqual({
      url: '/shop/a?tab=1#top',
      state: { idx: 17, n: 4 },
      key: 'k1',
    });

    const hooksListener = rs.fn();
    const unsubHooks = capturedHooksNav!.subscribe(hooksListener);
    hooksView.rerender(
      <BridgeRouterProvider
        value={{
          location: {
            pathname: '/shop/a',
            search: '?tab=1',
            hash: '#top',
            state: { n: 2 },
            key: 'k2',
          },
          navigate: hooksNavigate,
          basename: '/shop',
        }}
      >
        <CaptureHooksNav />
      </BridgeRouterProvider>,
    );
    expect(hooksListener).toHaveBeenCalledTimes(1);
    expect(capturedHooksNav?.getSnapshot?.()).toEqual({
      url: '/shop/a?tab=1#top',
      state: { n: 2 },
      key: 'k2',
    });

    // Custom getSnapshot override on hooks input
    let customSnap = {
      url: '/shop/custom',
      state: { from: 'sync' } as unknown,
      key: 'ck1',
    };
    hooksView.rerender(
      <BridgeRouterProvider
        value={{
          location: { pathname: '/shop/a', search: '', hash: '' },
          navigate: hooksNavigate,
          getSnapshot: () => customSnap,
        }}
      >
        <CaptureHooksNav />
      </BridgeRouterProvider>,
    );
    expect(capturedHooksNav?.getLocation()).toBe('/shop/custom');
    expect(capturedHooksNav?.getSnapshot?.()).toEqual(customSnap);
    unsubHooks();
    hooksView.unmount();

    // 2. Data Router adapter (in-memory, decoupled from window.history): reads router.state.location.state directly
    window.history.replaceState(null, '', '/');
    const drRouter = {
      basename: '/admin',
      state: {
        location: {
          pathname: '/admin/shop/item',
          search: '',
          hash: '',
          state: { idx: 17, n: 4 } as unknown,
          key: 'dr-1',
        },
      },
      subscribe: () => () => {},
      navigate: rs.fn(),
    };
    const drAdapter = createHostRouterInstanceAdapter(drRouter, {
      basename: '/admin/shop',
    });
    expect(drAdapter.navigation.getSnapshot?.()).toEqual({
      url: '/admin/shop/item',
      state: { idx: 17, n: 4 },
      key: 'dr-1',
    });

    // 3. TanStack Router adapter: reads location.state and key
    const tsRouter = {
      basepath: '/app',
      state: {
        location: {
          pathname: '/shop/cart',
          searchStr: '',
          hash: '',
          state: { key: 'ts-1', __TSR_key: 'ts-k1' },
        },
      },
      navigate: rs.fn(),
      buildLocation: () => ({}),
    };
    const tsAdapter = createHostRouterInstanceAdapter(tsRouter);
    expect(tsAdapter.navigation.getSnapshot?.()).toEqual({
      url: '/app/shop/cart',
      state: { key: 'ts-1', __TSR_key: 'ts-k1' },
      key: 'ts-k1',
    });

    // 4. createBrowserNavigation(): unwraps React Router wrappers & suppresses isolated { idx: 0 }, preserves { idx: 17, n: 4 } and own writes verbatim
    const browserNav = createBrowserNavigation();

    window.history.replaceState({ idx: 0 }, '', '/shop/a');
    expect(browserNav.getSnapshot?.()).toEqual({
      url: '/shop/a',
      state: undefined,
    });

    window.history.replaceState(
      { usr: { from: 'rr' }, key: 'rr-k1', idx: 1, masked: undefined },
      '',
      '/shop/a',
    );
    expect(browserNav.getSnapshot?.()).toEqual({
      url: '/shop/a',
      state: { from: 'rr' },
      key: 'rr-k1',
    });

    // Unmanaged pre-existing business state with idx is preserved verbatim
    window.history.replaceState({ idx: 17, n: 4 }, '', '/shop/a');
    expect(browserNav.getSnapshot?.()).toEqual({
      url: '/shop/a',
      state: { idx: 17, n: 4 },
    });

    // Explicit replace via createBrowserNavigation stores per-entry { usr, key, idx } wrapper and returns state verbatim
    browserNav.navigate('/shop/a', {
      replace: true,
      state: { idx: 17, n: 4 },
    });
    expect(window.history.state).toEqual({
      usr: { idx: 17, n: 4 },
      key: expect.any(String),
      idx: 0,
    });
    expect(browserNav.getSnapshot?.()).toEqual({
      url: '/shop/a',
      state: { idx: 17, n: 4 },
      key: window.history.state.key,
    });

    // Even explicit own write of { idx: 0 } is returned verbatim
    browserNav.navigate('/shop/a', { replace: true, state: { idx: 0 } });
    expect(window.history.state).toEqual({
      usr: { idx: 0 },
      key: expect.any(String),
      idx: 0,
    });
    expect(browserNav.getSnapshot?.()).toEqual({
      url: '/shop/a',
      state: { idx: 0 },
      key: window.history.state.key,
    });

    window.history.replaceState(null, '', '/');
  });

  it('preserves repeated leading basename segments (/admin/admin/item) without prefix guessing across hooks and Data Router', async () => {
    // 1. Declarative React Router hooks (<MemoryRouter basename="/admin">)
    let hooksResolved: {
      basename?: string;
      navigation?: BridgeNavigation;
    } | null = null;
    let latestLocalPath = '';
    function CaptureHooks() {
      hooksResolved = useHostBridgeRouter();
      return null;
    }
    function HooksAdminRoute() {
      const location = useLocation();
      const navigate = useNavigate();
      const params = useParams();
      latestLocalPath = location.pathname;
      return (
        <BridgeRouterProvider
          value={{
            location,
            navigate,
            routerBasename: '/admin',
            splat: params['*'],
          }}
        >
          <CaptureHooks />
        </BridgeRouterProvider>
      );
    }

    const hooksView = render(
      <MemoryRouter
        basename="/admin"
        initialEntries={[
          { pathname: '/admin/admin/item', state: { tag: 'hooks-init' } },
        ]}
      >
        <Routes>
          <Route path="/admin/*" element={<HooksAdminRoute />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(latestLocalPath).toBe('/admin/item');
    expect(hooksResolved?.basename).toBe('/admin/admin');
    expect(hooksResolved?.navigation?.getLocation()).toBe('/admin/admin/item');
    expect(hooksResolved?.navigation?.getSnapshot?.()).toMatchObject({
      url: '/admin/admin/item',
      state: { tag: 'hooks-init' },
    });

    await act(async () => {
      await hooksResolved?.navigation?.navigate('/admin/admin/next', {
        state: { tag: 'hooks-next' },
      });
    });
    await waitFor(() => {
      expect(latestLocalPath).toBe('/admin/next');
      expect(hooksResolved?.basename).toBe('/admin/admin');
      expect(hooksResolved?.navigation?.getSnapshot?.()).toMatchObject({
        url: '/admin/admin/next',
        state: { tag: 'hooks-next' },
      });
    });
    hooksView.unmount();

    // 2. React Router Data Router (createMemoryRouter with basename="/admin")
    const hostDataRouter = createMemoryRouter(
      [{ path: '/admin/*', element: <div>dr-admin</div> }],
      {
        basename: '/admin',
        initialEntries: [
          { pathname: '/admin/admin/item', state: { tag: 'dr-init' } },
        ],
      },
    );
    const drAdapter = createHostRouterInstanceAdapter(hostDataRouter, {
      splat: 'item',
    });
    expect(drAdapter.getBasename()).toBe('/admin/admin');
    expect(drAdapter.navigation.getLocation()).toBe('/admin/admin/item');
    expect(drAdapter.navigation.getSnapshot?.()).toEqual({
      url: '/admin/admin/item',
      state: { tag: 'dr-init' },
      key: hostDataRouter.state.location.key,
    });

    await act(async () => {
      await drAdapter.navigation.navigate('/admin/admin/next', {
        state: { tag: 'dr-next' },
      });
    });
    expect(hostDataRouter.state.location.pathname).toBe('/admin/admin/next');
    expect(drAdapter.navigation.getSnapshot?.()).toEqual({
      url: '/admin/admin/next',
      state: { tag: 'dr-next' },
      key: hostDataRouter.state.location.key,
    });
    hostDataRouter.dispose();
  });

  it('strictly validates React Router history wrapper shapes and preserves explicit { idx: 0 } across PUSH -> PUSH -> POP', async () => {
    window.history.replaceState({ idx: 0 }, '', '/shop/init');
    const browserNav = createBrowserNavigation();

    // Unoverwritten initial { idx: 0 } stub is suppressed on first read
    expect(browserNav.getSnapshot?.()).toEqual({
      url: '/shop/init',
      state: undefined,
    });

    // Business state colliding with usr/idx/masked is preserved verbatim (NOT unwrapped)
    const collidingBusinessState = { usr: 'alice', idx: 17, masked: true };
    window.history.replaceState(collidingBusinessState, '', '/shop/init');
    expect(browserNav.getSnapshot?.()).toEqual({
      url: '/shop/init',
      state: collidingBusinessState,
    });

    // Business state with valid key/idx but invalid masked boolean is preserved verbatim
    const badMaskedState = {
      usr: 'alice',
      key: 'k1',
      idx: 17,
      masked: true,
    };
    window.history.replaceState(badMaskedState, '', '/shop/init');
    expect(browserNav.getSnapshot?.()).toEqual({
      url: '/shop/init',
      state: badMaskedState,
    });

    // Legitimate RR v7 wrapper with masked Path object unwraps usr + key cleanly
    window.history.replaceState(
      {
        usr: { from: 'rr-v7' },
        key: 'rr-v7-k1',
        idx: 2,
        masked: { pathname: '/masked/path', search: '?a=1', hash: '#top' },
      },
      '',
      '/shop/init',
    );
    expect(browserNav.getSnapshot?.()).toEqual({
      url: '/shop/init',
      state: { from: 'rr-v7' },
      key: 'rr-v7-k1',
    });

    // Reset to an unoverwritten initial { idx: 0 } stub on /shop/start, then
    // PUSH /shop/a with explicit { idx: 0 } -> PUSH /shop/b -> POP back to /shop/a -> POP back to /shop/start
    window.history.replaceState({ idx: 0 }, '', '/shop/start');
    const roundtripNav = createBrowserNavigation();
    expect(roundtripNav.getSnapshot?.()).toEqual({
      url: '/shop/start',
      state: undefined,
    });

    roundtripNav.navigate('/shop/a', { state: { idx: 0 } });
    const aEntryKey = window.history.state.key;
    expect(window.history.state).toEqual({
      usr: { idx: 0 },
      key: expect.any(String),
      idx: 1,
    });
    expect(roundtripNav.getSnapshot?.()).toEqual({
      url: '/shop/a',
      state: { idx: 0 },
      key: aEntryKey,
    });

    roundtripNav.navigate('/shop/b', { state: { step: 2 } });
    expect(roundtripNav.getSnapshot?.()).toEqual({
      url: '/shop/b',
      state: { step: 2 },
      key: window.history.state.key,
    });

    const waitForPopstate = () =>
      new Promise<void>((resolve) => {
        window.addEventListener('popstate', () => resolve(), { once: true });
      });

    const popToA = waitForPopstate();
    roundtripNav.go!(-1);
    await popToA;
    expect(window.location.pathname).toBe('/shop/a');
    expect(window.history.state).toEqual({
      usr: { idx: 0 },
      key: aEntryKey,
      idx: 1,
    });
    expect(roundtripNav.getSnapshot?.()).toEqual({
      url: '/shop/a',
      state: { idx: 0 },
      key: aEntryKey,
    });

    const popToStart = waitForPopstate();
    roundtripNav.go!(-1);
    await popToStart;
    expect(window.location.pathname).toBe('/shop/start');
    expect(window.history.state).toEqual({ idx: 0 });
    expect(roundtripNav.getSnapshot?.()).toEqual({
      url: '/shop/start',
      state: undefined,
    });

    // Also verify replaceState explicit { idx: 0 } at /shop/a -> PUSH /shop/b -> POP back to /shop/a
    window.history.replaceState({ idx: 0 }, '', '/shop/a');
    const replaceNav = createBrowserNavigation();
    expect(replaceNav.getSnapshot?.()).toEqual({
      url: '/shop/a',
      state: undefined,
    });
    replaceNav.navigate('/shop/a', { replace: true, state: { idx: 0 } });
    const replacedAKey = window.history.state.key;
    expect(replaceNav.getSnapshot?.()).toEqual({
      url: '/shop/a',
      state: { idx: 0 },
      key: replacedAKey,
    });
    replaceNav.navigate('/shop/b');
    const popBackA = waitForPopstate();
    replaceNav.go!(-1);
    await popBackA;
    expect(window.location.pathname).toBe('/shop/a');
    expect(replaceNav.getSnapshot?.()).toEqual({
      url: '/shop/a',
      state: { idx: 0 },
      key: replacedAKey,
    });

    window.history.replaceState(null, '', '/');
  });

  it('preserves explicit state: null across PUSH, REPLACE, and PUSH -> POP while coexisting with initial entries and explicit { idx: 0 }', async () => {
    const waitForPopstate = () =>
      new Promise<void>((resolve) => {
        window.addEventListener('popstate', () => resolve(), { once: true });
      });

    // Initial untouched { idx: 0 } stub stays undefined
    window.history.replaceState({ idx: 0 }, '', '/shop/init-stub');
    const nav = createBrowserNavigation();
    expect(nav.getSnapshot?.()).toEqual({
      url: '/shop/init-stub',
      state: undefined,
    });

    // PUSH explicit { idx: 0 }
    nav.navigate('/shop/explicit-idx', { state: { idx: 0 } });
    const explicitIdxKey = window.history.state.key;
    expect(window.history.state).toEqual({
      usr: { idx: 0 },
      key: explicitIdxKey,
      idx: 1,
    });
    expect(nav.getSnapshot?.()).toEqual({
      url: '/shop/explicit-idx',
      state: { idx: 0 },
      key: explicitIdxKey,
    });

    // PUSH explicit state: null
    nav.navigate('/shop/clear', { state: null });
    const clearKey = window.history.state.key;
    expect(window.history.state).toEqual({
      usr: null,
      key: clearKey,
      idx: 2,
    });
    expect(nav.getSnapshot?.()).toEqual({
      url: '/shop/clear',
      state: null,
      key: clearKey,
    });

    // PUSH another entry with business state, then POP back across explicit null -> explicit { idx: 0 } -> initial stub
    nav.navigate('/shop/other', { state: { step: 2 } });
    expect(nav.getSnapshot?.()).toEqual({
      url: '/shop/other',
      state: { step: 2 },
      key: window.history.state.key,
    });

    const popToClear = waitForPopstate();
    nav.go!(-1);
    await popToClear;
    expect(window.location.pathname).toBe('/shop/clear');
    expect(window.history.state).toEqual({
      usr: null,
      key: clearKey,
      idx: 2,
    });
    expect(nav.getSnapshot?.()).toEqual({
      url: '/shop/clear',
      state: null,
      key: clearKey,
    });

    const popToIdx = waitForPopstate();
    nav.go!(-1);
    await popToIdx;
    expect(window.location.pathname).toBe('/shop/explicit-idx');
    expect(window.history.state).toEqual({
      usr: { idx: 0 },
      key: explicitIdxKey,
      idx: 1,
    });
    expect(nav.getSnapshot?.()).toEqual({
      url: '/shop/explicit-idx',
      state: { idx: 0 },
      key: explicitIdxKey,
    });

    const popToStub = waitForPopstate();
    nav.go!(-1);
    await popToStub;
    expect(window.location.pathname).toBe('/shop/init-stub');
    expect(window.history.state).toEqual({ idx: 0 });
    expect(nav.getSnapshot?.()).toEqual({
      url: '/shop/init-stub',
      state: undefined,
    });

    // Initial untouched null entry stays undefined until explicitly replaced with state: null
    window.history.replaceState(null, '', '/shop/start-null');
    const replaceNav = createBrowserNavigation();
    expect(replaceNav.getSnapshot?.()).toEqual({
      url: '/shop/start-null',
      state: undefined,
    });

    replaceNav.navigate('/shop/replaced-null', { replace: true, state: null });
    expect(window.history.state).toEqual({
      usr: null,
      key: expect.any(String),
      idx: 0,
    });
    expect(replaceNav.getSnapshot?.()).toEqual({
      url: '/shop/replaced-null',
      state: null,
      key: window.history.state.key,
    });

    // REPLACE without state carries forward explicit null state
    replaceNav.navigate('/shop/replaced-null-carried', { replace: true });
    const carriedNullKey = window.history.state.key;
    expect(window.history.state).toEqual({
      usr: null,
      key: carriedNullKey,
      idx: 0,
    });
    expect(replaceNav.getSnapshot?.()).toEqual({
      url: '/shop/replaced-null-carried',
      state: null,
      key: carriedNullKey,
    });

    // PUSH plain entry without state -> undefined, then POP back -> explicit null preserved
    replaceNav.navigate('/shop/no-state');
    expect(window.history.state).toEqual({
      usr: undefined,
      key: expect.any(String),
      idx: 1,
    });
    expect(replaceNav.getSnapshot?.()).toEqual({
      url: '/shop/no-state',
      state: undefined,
      key: window.history.state.key,
    });

    const popToReplacedNull = waitForPopstate();
    replaceNav.go!(-1);
    await popToReplacedNull;
    expect(window.location.pathname).toBe('/shop/replaced-null-carried');
    expect(window.history.state).toEqual({
      usr: null,
      key: carriedNullKey,
      idx: 0,
    });
    expect(replaceNav.getSnapshot?.()).toEqual({
      url: '/shop/replaced-null-carried',
      state: null,
      key: carriedNullKey,
    });

    // Explicit replace with state: undefined clears explicit null back to undefined
    replaceNav.navigate('/shop/replaced-null-carried', {
      replace: true,
      state: undefined,
    });
    expect(replaceNav.getSnapshot?.()).toEqual({
      url: '/shop/replaced-null-carried',
      state: undefined,
      key: window.history.state.key,
    });

    window.history.replaceState(null, '', '/');
  });

  it('isolates per-entry state across multiple history entries sharing the same URL on window.history.go(-2)', async () => {
    const waitForPopstate = () =>
      new Promise<void>((resolve) => {
        window.addEventListener('popstate', () => resolve(), { once: true });
      });

    // 1. PUSH /a (state: null) -> PUSH /b -> PUSH /a (omitted state) -> go(-2) => null
    window.history.replaceState(null, '', '/same-url-start-1');
    const nav1 = createBrowserNavigation();
    nav1.navigate('/a', { state: null });
    const firstNullKey = window.history.state.key;
    expect(nav1.getSnapshot?.()).toEqual({
      url: '/a',
      state: null,
      key: firstNullKey,
    });
    nav1.navigate('/b');
    nav1.navigate('/a');
    expect(nav1.getSnapshot?.()).toEqual({
      url: '/a',
      state: undefined,
      key: window.history.state.key,
    });
    const pop1 = waitForPopstate();
    window.history.go(-2);
    await pop1;
    expect(window.location.pathname).toBe('/a');
    expect(nav1.getSnapshot?.()).toEqual({
      url: '/a',
      state: null,
      key: firstNullKey,
    });

    // 2. Initial /a (untouched null) -> PUSH /b -> PUSH /a (state: null) -> go(-2) => undefined
    window.history.replaceState(null, '', '/a');
    const nav2 = createBrowserNavigation();
    expect(nav2.getSnapshot?.()).toEqual({
      url: '/a',
      state: undefined,
    });
    nav2.navigate('/b');
    nav2.navigate('/a', { state: null });
    expect(nav2.getSnapshot?.()).toEqual({
      url: '/a',
      state: null,
      key: window.history.state.key,
    });
    const pop2 = waitForPopstate();
    window.history.go(-2);
    await pop2;
    expect(window.location.pathname).toBe('/a');
    expect(window.history.state).toBeNull();
    expect(nav2.getSnapshot?.()).toEqual({
      url: '/a',
      state: undefined,
    });

    // 2b. Initial /a (untouched { idx: 0 } stub) -> PUSH /b -> PUSH /a (state: { idx: 0 }) -> go(-2) => undefined
    window.history.replaceState({ idx: 0 }, '', '/a');
    const nav2b = createBrowserNavigation();
    expect(nav2b.getSnapshot?.()).toEqual({
      url: '/a',
      state: undefined,
    });
    nav2b.navigate('/b');
    nav2b.navigate('/a', { state: { idx: 0 } });
    expect(nav2b.getSnapshot?.()).toEqual({
      url: '/a',
      state: { idx: 0 },
      key: window.history.state.key,
    });
    const pop2b = waitForPopstate();
    window.history.go(-2);
    await pop2b;
    expect(window.location.pathname).toBe('/a');
    expect(window.history.state).toEqual({ idx: 0 });
    expect(nav2b.getSnapshot?.()).toEqual({
      url: '/a',
      state: undefined,
    });

    // 3. PUSH /a (state: null) -> PUSH /b -> PUSH /a (state: null) -> REPLACE current /a ({ step: 2 }) -> go(-2) => null
    window.history.replaceState(null, '', '/same-url-start-3');
    const nav3 = createBrowserNavigation();
    nav3.navigate('/a', { state: null });
    const firstNullKey3 = window.history.state.key;
    nav3.navigate('/b');
    nav3.navigate('/a', { state: null });
    nav3.navigate('/a', { replace: true, state: { step: 2 } });
    expect(nav3.getSnapshot?.()).toEqual({
      url: '/a',
      state: { step: 2 },
      key: window.history.state.key,
    });
    const pop3 = waitForPopstate();
    window.history.go(-2);
    await pop3;
    expect(window.location.pathname).toBe('/a');
    expect(nav3.getSnapshot?.()).toEqual({
      url: '/a',
      state: null,
      key: firstNullKey3,
    });

    window.history.replaceState(null, '', '/');
  });
});
