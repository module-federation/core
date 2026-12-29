// Test file for router
import { act, fireEvent, render, waitFor } from '@testing-library/react';
import React from 'react';
import {
  BrowserRouter as RawV6BrowserRouter,
  Link,
  Routes,
  Route,
  Outlet,
  createBrowserRouter,
  createMemoryRouter as createV6MemoryRouter,
  redirect as v6Redirect,
  useLocation,
  useNavigate,
  useParams,
} from 'react-router-dom';
import {
  createBrowserRouter as createV7BrowserRouter,
  createMemoryRouter as createV7MemoryRouter,
  Outlet as V7Outlet,
  redirect as v7Redirect,
  RouterProvider as RawV7RouterProvider,
  useLocation as useV7Location,
  useNavigate as useV7Navigate,
} from 'react-router';
import {
  BridgeRouterProvider,
  useHostBridgeRouter,
} from '../../../react/src/routing/host-context';
import {
  createBrowserNavigation,
  createHostRouterInstanceAdapter,
} from '../../../react/src/routing/navigation';
import { BrowserRouter, RouterProvider } from '../src/router/default';
import { RouterProvider as V7RouterProvider } from '../src/router/v7';
import {
  BridgeBrowserRouterV5Sync,
  readHostHistoryState,
} from '../src/router/navigation-sync';
import { RouterContext } from '../src/provider/context';
import { createBridgeComponent } from '../src/provider/versions/v18';
import type { BridgeNavigation } from '../src/types';
import { getHtml, getWindowImpl } from './util';

// React Router v7 Data Router constructs Fetch Request/Response objects during
// navigation and loader redirects; Jest's jsdom sandbox hides Node's globals.
if (typeof globalThis.Request === 'undefined') {
  class MinimalRequest {
    url: string;
    method: string;
    signal?: AbortSignal;
    constructor(
      input: string | URL,
      init?: { method?: string; signal?: AbortSignal },
    ) {
      this.url = String(input);
      this.method = init?.method ?? 'GET';
      this.signal = init?.signal;
    }
  }
  (globalThis as any).Request = MinimalRequest;
}
if (typeof globalThis.Headers === 'undefined') {
  class MinimalHeaders {
    private map = new Map<string, string>();
    constructor(init?: Record<string, string> | Iterable<[string, string]>) {
      if (init) {
        const entries =
          Symbol.iterator in Object(init)
            ? (init as Iterable<[string, string]>)
            : Object.entries(init as Record<string, string>);
        for (const [k, v] of entries) {
          this.map.set(k.toLowerCase(), String(v));
        }
      }
    }
    get(name: string) {
      return this.map.get(name.toLowerCase()) ?? null;
    }
    set(name: string, value: string) {
      this.map.set(name.toLowerCase(), String(value));
    }
    has(name: string) {
      return this.map.has(name.toLowerCase());
    }
  }
  (globalThis as any).Headers = MinimalHeaders;
}
if (typeof globalThis.Response === 'undefined') {
  class MinimalResponse {
    status: number;
    statusText: string;
    headers: Headers;
    body: unknown;
    constructor(
      body?: unknown,
      init?: {
        status?: number;
        statusText?: string;
        headers?: Record<string, string> | Iterable<[string, string]>;
      },
    ) {
      this.body = body ?? null;
      this.status = init?.status ?? 200;
      this.statusText = init?.statusText ?? '';
      this.headers = new Headers(init?.headers);
    }
  }
  (globalThis as any).Response = MinimalResponse;
}

function createMockHostNavigation(initialLocation: string) {
  let current = initialLocation;
  const listeners = new Set<() => void>();
  const subscribe = jest.fn((listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  });
  const navigation: BridgeNavigation = {
    getLocation: () => current,
    subscribe,
    navigate: jest.fn(),
  };
  const pushFromHost = (nextLocation: string) => {
    current = nextLocation;
    for (const listener of listeners) {
      listener();
    }
  };
  return { navigation, subscribe, listeners, pushFromHost };
}

describe('react router proxy', () => {
  it('BrowserRouter not wraper context', async () => {
    let { container } = render(
      <RouterContext.Provider value={{ basename: '/test' } as any}>
        <BrowserRouter basename="/" window={getWindowImpl('/test', false)}>
          <ul>
            <li>
              <Link to="/">Home</Link>
            </li>
            <li>
              <Link to="/detail">Detail</Link>
            </li>
          </ul>
          <Routes>
            <Route path="/" Component={() => <div>home page</div>} />
            <Route path="/detail" Component={() => <div>detail page</div>} />
          </Routes>
        </BrowserRouter>
      </RouterContext.Provider>,
    );
    expect(getHtml(container)).toMatch('home page');
  });

  it('RouterProvider', async () => {
    function Layout() {
      return (
        <>
          <ul>
            <li>
              <Link to="/">Home</Link>
            </li>
            <li>
              <Link to="/detail">Detail</Link>
            </li>
          </ul>
          <Outlet />
        </>
      );
    }
    const router = createBrowserRouter(
      [
        {
          path: '/',
          element: <Layout />,
          children: [
            {
              index: true,
              element: <div>home page</div>,
            },
            {
              path: '/detail',
              element: <div>detail page</div>,
            },
          ],
        },
      ],
      {
        window: getWindowImpl('/test', false),
      },
    );
    let { container } = render(
      <RouterContext.Provider value={{ basename: '/test' } as any}>
        <RouterProvider router={router} />
      </RouterContext.Provider>,
    );
    expect(getHtml(container)).toMatch('home page');
  });

  it('syncs v7 RouterProvider on host PUSH navigation via BridgeNavigation and unsubscribes on unmount', async () => {
    const basename = '/router-parity/loader-explicit';
    const win = getWindowImpl(`${basename}/about?from=direct#initial`, false);
    const hostNav = createMockHostNavigation(
      `${basename}/about?from=direct#initial`,
    );

    function V7Layout() {
      const location = useV7Location();
      return (
        <div>
          <output data-testid="remote6-location">
            {location.pathname + location.search + location.hash}
          </output>
          <V7Outlet />
        </div>
      );
    }

    const v7Router = createV7BrowserRouter(
      [
        {
          path: '/',
          element: <V7Layout />,
          children: [
            { path: 'about', element: <div>Remote6 about page</div> },
            { path: 'detail', element: <div>Remote6 detail page</div> },
          ],
        },
      ],
      { window: win },
    );

    const providerFactory = createBridgeComponent({
      rootComponent: () => <V7RouterProvider router={v7Router} />,
    });
    const provider = providerFactory();
    const mountEl = document.createElement('div');
    document.body.appendChild(mountEl);

    const BRIDGE_ROUTING = Symbol.for('mf_bridge_routing');
    await act(async () => {
      await provider.render({
        dom: mountEl,
        moduleName: 'remote6/export-app',
        basename,
        [BRIDGE_ROUTING]: {
          basename,
          navigation: hostNav.navigation,
        },
      } as any);
    });

    await waitFor(() => {
      expect(mountEl.textContent).toContain('Remote6 about page');
      expect(
        mountEl.querySelector('[data-testid="remote6-location"]')?.textContent,
      ).toBe('/about?from=direct#initial');
    });
    expect(hostNav.subscribe).toHaveBeenCalledTimes(1);
    expect(hostNav.listeners.size).toBe(1);

    // Host performs PUSH navigation (no popstate event) to detail
    await act(async () => {
      win.history.pushState(null, '', `${basename}/detail?from=host#first`);
      hostNav.pushFromHost(`${basename}/detail?from=host#first`);
    });

    await waitFor(() => {
      expect(mountEl.textContent).toContain('Remote6 detail page');
      expect(
        mountEl.querySelector('[data-testid="remote6-location"]')?.textContent,
      ).toBe('/detail?from=host#first');
    });

    // Host performs query/hash-only PUSH update
    await act(async () => {
      win.history.pushState(
        null,
        '',
        `${basename}/detail?from=host-query#second`,
      );
      hostNav.pushFromHost(`${basename}/detail?from=host-query#second`);
    });

    await waitFor(() => {
      expect(
        mountEl.querySelector('[data-testid="remote6-location"]')?.textContent,
      ).toBe('/detail?from=host-query#second');
    });

    // Duplicate notification and outside-basename navigation are no-ops
    await act(async () => {
      hostNav.pushFromHost(`${basename}/detail?from=host-query#second`);
      hostNav.pushFromHost('/outside-host-route');
    });
    expect(
      mountEl.querySelector('[data-testid="remote6-location"]')?.textContent,
    ).toBe('/detail?from=host-query#second');

    // Unmount cleans up navigation subscription
    await act(async () => {
      provider.destroy({ moduleName: 'remote6/export-app', dom: mountEl });
    });
    expect(hostNav.listeners.size).toBe(0);
    mountEl.remove();
  });

  it('syncs default BrowserRouter on host PUSH navigation via BridgeNavigation and unsubscribes on unmount', async () => {
    const basename = '/router-parity/browser';
    const win = getWindowImpl(`${basename}/about`, false);
    const hostNav = createMockHostNavigation(`${basename}/about`);

    function LocationOutput() {
      const loc = useLocation();
      return (
        <output data-testid="browser-loc">
          {loc.pathname + loc.search + loc.hash}
        </output>
      );
    }

    const view = render(
      <RouterContext.Provider
        value={{ basename, navigation: hostNav.navigation }}
      >
        <BrowserRouter basename="/" window={win}>
          <LocationOutput />
          <Routes>
            <Route path="/about" element={<div>browser about</div>} />
            <Route path="/detail" element={<div>browser detail</div>} />
          </Routes>
        </BrowserRouter>
      </RouterContext.Provider>,
    );

    expect(view.getByText('browser about')).toBeTruthy();
    expect(hostNav.listeners.size).toBe(1);

    await act(async () => {
      win.history.pushState(null, '', `${basename}/detail?x=1#top`);
      hostNav.pushFromHost(`${basename}/detail?x=1#top`);
    });

    await waitFor(() => {
      expect(view.getByText('browser detail')).toBeTruthy();
      expect(view.getByTestId('browser-loc').textContent).toBe(
        '/detail?x=1#top',
      );
    });

    view.unmount();
    expect(hostNav.listeners.size).toBe(0);
  });

  it('supports bidirectional sync, preserves window.history.state.usr, and converges slow loaders across two real v7 Data Routers on the same jsdom window', async () => {
    const basename = '/shop';
    window.history.replaceState(null, '', `${basename}/a`);

    let resolveSlowLoader!: (value: string) => void;
    let slowLoaderCalls = 0;

    let childRenderCount = 0;
    let hostNavigateCalls = 0;

    function ChildV7Layout() {
      childRenderCount += 1;
      const location = useV7Location();
      const navigate = useV7Navigate();
      return (
        <div>
          <output data-testid="child-v7-loc">
            {location.pathname + location.search + location.hash}
          </output>
          <output data-testid="child-v7-state">
            {JSON.stringify(location.state ?? null)}
          </output>
          <button
            data-testid="child-v7-push-c"
            onClick={() => navigate('/c', { state: { from: 'child-push' } })}
          >
            Push C
          </button>
          <button
            data-testid="child-v7-replace-d"
            onClick={() =>
              navigate('/d?tab=1', {
                replace: true,
                state: { from: 'child-replace' },
              })
            }
          >
            Replace D
          </button>
          <V7Outlet />
        </div>
      );
    }

    const childV7Router = createV7BrowserRouter([
      {
        path: '/',
        element: <ChildV7Layout />,
        children: [
          { path: 'a', element: <div>child-a</div> },
          { path: 'b', element: <div>child-b</div> },
          { path: 'c', element: <div>child-c</div> },
          { path: 'd', element: <div>child-d</div> },
          {
            path: 'slow',
            loader: () => {
              slowLoaderCalls += 1;
              return new Promise<string>((resolve) => {
                resolveSlowLoader = resolve;
              });
            },
            element: <div>child-slow</div>,
          },
          { path: 'fast', element: <div>child-fast</div> },
        ],
      },
    ]);

    const hostV7Router = createV7BrowserRouter([
      {
        path: '/shop/*',
        element: <div data-testid="host-v7-shell">host-shop</div>,
      },
    ]);

    const hostNavigation: BridgeNavigation = {
      getLocation: () => {
        const loc = hostV7Router.state.location;
        return `${loc.pathname}${loc.search}${loc.hash}`;
      },
      subscribe: (listener) => hostV7Router.subscribe(() => listener()),
      navigate: (to, options) => {
        hostNavigateCalls += 1;
        if (typeof to === 'number') {
          return hostV7Router.navigate(to);
        }
        return hostV7Router.navigate(to, options);
      },
    };

    const hostView = render(<RawV7RouterProvider router={hostV7Router} />);

    const providerFactory = createBridgeComponent({
      rootComponent: () => <V7RouterProvider router={childV7Router} />,
    });
    const provider = providerFactory();
    const mountEl = document.createElement('div');
    document.body.appendChild(mountEl);

    const BRIDGE_ROUTING = Symbol.for('mf_bridge_routing');
    await act(async () => {
      await provider.render({
        dom: mountEl,
        moduleName: 'shop/v7-app',
        basename,
        [BRIDGE_ROUTING]: {
          basename,
          navigation: hostNavigation,
        },
      } as any);
    });

    await waitFor(() => {
      expect(
        mountEl.querySelector('[data-testid="child-v7-loc"]')?.textContent,
      ).toBe('/a');
    });

    // 1. Host PUSH /shop/b with state -> child updates & window.history.state.usr preserved
    await act(async () => {
      await hostV7Router.navigate('/shop/b', { state: { marker: 'host' } });
    });
    await waitFor(() => {
      expect(
        mountEl.querySelector('[data-testid="child-v7-loc"]')?.textContent,
      ).toBe('/b');
      expect(mountEl.textContent).toContain('child-b');
    });
    expect(window.location.pathname).toBe('/shop/b');
    expect(window.history.state?.usr).toEqual({ marker: 'host' });
    expect(
      mountEl.querySelector('[data-testid="child-v7-state"]')?.textContent,
    ).toBe(JSON.stringify({ marker: 'host' }));
    expect(hostNavigateCalls).toBe(0);

    // 2a. Child internal PUSH /c -> host router & address bar sync with state, no loop
    const pushBtn = mountEl.querySelector(
      '[data-testid="child-v7-push-c"]',
    ) as HTMLButtonElement;
    await act(async () => {
      fireEvent.click(pushBtn);
    });
    await waitFor(() => {
      expect(hostV7Router.state.location.pathname).toBe('/shop/c');
      expect(window.location.pathname).toBe('/shop/c');
      expect(
        mountEl.querySelector('[data-testid="child-v7-loc"]')?.textContent,
      ).toBe('/c');
    });
    expect(hostV7Router.state.historyAction).toBe('PUSH');
    expect(window.history.state?.usr).toEqual({ from: 'child-push' });
    expect(hostNavigateCalls).toBe(1);

    // 2b. Child internal REPLACE /d?tab=1 -> host router & address bar replace cleanly
    const replaceBtn = mountEl.querySelector(
      '[data-testid="child-v7-replace-d"]',
    ) as HTMLButtonElement;
    await act(async () => {
      fireEvent.click(replaceBtn);
    });
    await waitFor(() => {
      expect(hostV7Router.state.location.pathname).toBe('/shop/d');
      expect(hostV7Router.state.location.search).toBe('?tab=1');
      expect(window.location.pathname).toBe('/shop/d');
      expect(window.location.search).toBe('?tab=1');
      expect(
        mountEl.querySelector('[data-testid="child-v7-loc"]')?.textContent,
      ).toBe('/d?tab=1');
    });
    expect(hostV7Router.state.historyAction).toBe('REPLACE');
    expect(window.history.state?.usr).toEqual({ from: 'child-replace' });
    expect(hostNavigateCalls).toBe(2);

    // 3. Slow child loader on /slow interrupted by Host PUSH /shop/fast
    await act(async () => {
      await hostV7Router.navigate('/shop/slow', { state: { step: 'slow' } });
    });
    expect(slowLoaderCalls).toBe(1);
    expect(hostV7Router.state.location.pathname).toBe('/shop/slow');

    // Before /slow loader resolves, Host pushes /shop/fast
    await act(async () => {
      await hostV7Router.navigate('/shop/fast', { state: { step: 'fast' } });
    });

    // Resolve stale /slow loader afterwards to verify it cannot clobber /fast
    await act(async () => {
      resolveSlowLoader('late-slow-result');
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(
        mountEl.querySelector('[data-testid="child-v7-loc"]')?.textContent,
      ).toBe('/fast');
      expect(mountEl.textContent).toContain('child-fast');
    });
    expect(hostV7Router.state.location.pathname).toBe('/shop/fast');
    expect(window.location.pathname).toBe('/shop/fast');
    expect(window.history.state?.usr).toEqual({ step: 'fast' });
    expect(hostNavigateCalls).toBe(2);
    expect(childRenderCount).toBeLessThan(20);

    await act(async () => {
      provider.destroy({ moduleName: 'shop/v7-app', dom: mountEl });
    });
    hostView.unmount();
    mountEl.remove();
    window.history.replaceState(null, '', '/');
  });

  it('supports bidirectional sync and preserves window.history.state.usr for v6 BrowserRouter and v5 sync adapter', async () => {
    const basename = '/catalog';
    window.history.replaceState(null, '', `${basename}/list`);

    const hostV7Router = createV7BrowserRouter([
      {
        path: '/catalog/*',
        element: <div>host-catalog</div>,
      },
    ]);
    const hostNav: BridgeNavigation = {
      getLocation: () => {
        const loc = hostV7Router.state.location;
        return `${loc.pathname}${loc.search}${loc.hash}`;
      },
      subscribe: (listener) => hostV7Router.subscribe(() => listener()),
      navigate: (to, options) =>
        typeof to === 'number'
          ? hostV7Router.navigate(to)
          : hostV7Router.navigate(to, options),
    };

    function V6Child() {
      const loc = useLocation();
      const nav = useNavigate();
      return (
        <div>
          <output data-testid="v6-loc">
            {loc.pathname + loc.search + loc.hash}
          </output>
          <button
            data-testid="v6-push"
            onClick={() => nav('/item/9', { state: { from: 'v6-child' } })}
          >
            V6 Push
          </button>
          <button
            data-testid="v6-replace"
            onClick={() =>
              nav('/item/10', { replace: true, state: { from: 'v6-replace' } })
            }
          >
            V6 Replace
          </button>
        </div>
      );
    }

    const v6View = render(
      <RouterContext.Provider value={{ basename, navigation: hostNav }}>
        <BrowserRouter basename="/">
          <V6Child />
          <Routes>
            <Route path="/list" element={<div>v6 list</div>} />
            <Route path="/promo" element={<div>v6 promo</div>} />
            <Route path="/item/:id" element={<div>v6 item</div>} />
          </Routes>
        </BrowserRouter>
      </RouterContext.Provider>,
    );

    expect(v6View.getByTestId('v6-loc').textContent).toBe('/list');

    // Host PUSH with state preserves window.history.state.usr
    await act(async () => {
      await hostV7Router.navigate('/catalog/promo', {
        state: { marker: 'host-v6' },
      });
    });
    await waitFor(() => {
      expect(v6View.getByTestId('v6-loc').textContent).toBe('/promo');
    });
    expect(window.history.state?.usr).toEqual({ marker: 'host-v6' });

    // v6 Child PUSH -> Host updates
    await act(async () => {
      fireEvent.click(v6View.getByTestId('v6-push'));
    });
    await waitFor(() => {
      expect(hostV7Router.state.location.pathname).toBe('/catalog/item/9');
      expect(window.location.pathname).toBe('/catalog/item/9');
    });
    expect(window.history.state?.usr).toEqual({ from: 'v6-child' });

    // v6 Child REPLACE -> Host replaces
    await act(async () => {
      fireEvent.click(v6View.getByTestId('v6-replace'));
    });
    await waitFor(() => {
      expect(hostV7Router.state.location.pathname).toBe('/catalog/item/10');
      expect(hostV7Router.state.historyAction).toBe('REPLACE');
    });
    expect(window.history.state?.usr).toEqual({ from: 'v6-replace' });
    v6View.unmount();

    // v5 adapter: verifies host -> child replace with state & child PUSH/REPLACE -> host
    let v5Loc = {
      pathname: '/item/10',
      search: '',
      hash: '',
      state: undefined as unknown,
      key: 'init',
    };
    const v5History = {
      action: 'POP',
      replace: jest.fn((to: string, state?: unknown) => {
        v5History.action = 'REPLACE';
        v5Loc = { pathname: to, search: '', hash: '', state, key: `r-${to}` };
      }),
    };
    const V5Harness = ({ tick: _tick }: { tick: number }) => (
      <BridgeBrowserRouterV5Sync
        navigation={hostNav}
        basename={basename}
        useLocation={() => v5Loc}
        useHistory={() => v5History}
      />
    );
    const v5View = render(<V5Harness tick={0} />);

    // Host PUSH /catalog/v5-target with state -> v5 history.replace receives state & window.history.state.usr intact
    await act(async () => {
      await hostV7Router.navigate('/catalog/v5-target', {
        state: { marker: 'host-v5' },
      });
    });
    expect(v5History.replace).toHaveBeenCalledWith('/v5-target', {
      marker: 'host-v5',
    });
    expect(window.history.state?.usr).toEqual({ marker: 'host-v5' });

    // Re-render to flush committed host sync, then simulate v5 child PUSH -> host
    v5View.rerender(<V5Harness tick={1} />);
    v5History.action = 'PUSH';
    v5Loc = {
      pathname: '/v5-child',
      search: '',
      hash: '',
      state: { from: 'v5-push' },
      key: 'v5-k2',
    };
    await act(async () => {
      v5View.rerender(<V5Harness tick={2} />);
    });
    await waitFor(() => {
      expect(hostV7Router.state.location.pathname).toBe('/catalog/v5-child');
      expect(window.location.pathname).toBe('/catalog/v5-child');
    });
    expect(window.history.state?.usr).toEqual({ from: 'v5-push' });

    v5View.unmount();
    window.history.replaceState(null, '', '/');
  });

  it('syncs same-URL state changes (Host PUSH {n:1} -> Host REPLACE {n:2} -> Child PUSH {n:3}) without swallowing or echoing in Data Router and declarative BrowserRouter', async () => {
    const basename = '/shop';
    window.history.replaceState(null, '', `${basename}/a`);

    let hostNavigateCalls = 0;
    const hostV7Router = createV7BrowserRouter([
      { path: '/shop/*', element: <div>host</div> },
    ]);
    const hostNav: BridgeNavigation = {
      getLocation: () => {
        const loc = hostV7Router.state.location;
        return `${loc.pathname}${loc.search}${loc.hash}`;
      },
      subscribe: (listener) => hostV7Router.subscribe(() => listener()),
      navigate: (to, options) => {
        hostNavigateCalls += 1;
        return typeof to === 'number'
          ? hostV7Router.navigate(to)
          : hostV7Router.navigate(to, options);
      },
      go: (delta) => hostV7Router.navigate(delta),
    };

    // 1. Data Router (v7)
    function ChildV7StateLayout() {
      const location = useV7Location();
      const navigate = useV7Navigate();
      return (
        <div>
          <output data-testid="same-url-dr-loc">{location.pathname}</output>
          <output data-testid="same-url-dr-state">
            {JSON.stringify(location.state ?? null)}
          </output>
          <button
            data-testid="same-url-dr-push-3"
            onClick={() => navigate('/a', { state: { n: 3 } })}
          >
            Push 3
          </button>
          <V7Outlet />
        </div>
      );
    }

    const childV7Router = createV7BrowserRouter([
      {
        path: '/',
        element: <ChildV7StateLayout />,
        children: [{ path: 'a', element: <div>dr-a</div> }],
      },
    ]);

    const drView = render(
      <RouterContext.Provider value={{ basename, navigation: hostNav }}>
        <V7RouterProvider router={childV7Router} />
      </RouterContext.Provider>,
    );

    await waitFor(() => {
      expect(drView.getByTestId('same-url-dr-loc').textContent).toBe('/a');
    });

    await act(async () => {
      await hostV7Router.navigate('/shop/a', { state: { n: 1 } });
    });
    await waitFor(() => {
      expect(drView.getByTestId('same-url-dr-state').textContent).toBe(
        JSON.stringify({ n: 1 }),
      );
    });
    expect(hostNavigateCalls).toBe(0);

    await act(async () => {
      await hostV7Router.navigate('/shop/a', {
        replace: true,
        state: { n: 2 },
      });
    });
    await waitFor(() => {
      expect(drView.getByTestId('same-url-dr-state').textContent).toBe(
        JSON.stringify({ n: 2 }),
      );
    });
    expect(hostNavigateCalls).toBe(0);

    const historyLenBeforeDrPush = window.history.length;
    await act(async () => {
      fireEvent.click(drView.getByTestId('same-url-dr-push-3'));
    });
    await waitFor(() => {
      expect(hostV7Router.state.location.state).toEqual({ n: 3 });
      expect(window.history.state?.usr).toEqual({ n: 3 });
    });
    expect(hostV7Router.state.historyAction).toBe('PUSH');
    expect(window.history.length).toBe(historyLenBeforeDrPush + 1);
    expect(hostNavigateCalls).toBe(1);
    expect(drView.getByTestId('same-url-dr-state').textContent).toBe(
      JSON.stringify({ n: 3 }),
    );
    drView.unmount();

    // 2. Declarative BrowserRouter (v6 MemoryRouter-backed)
    hostNavigateCalls = 0;
    function ChildV6StateView() {
      const location = useLocation();
      const navigate = useNavigate();
      return (
        <div>
          <output data-testid="same-url-v6-loc">{location.pathname}</output>
          <output data-testid="same-url-v6-state">
            {JSON.stringify(location.state ?? null)}
          </output>
          <button
            data-testid="same-url-v6-push-3"
            onClick={() => navigate('/a', { state: { n: 3 } })}
          >
            Push 3
          </button>
        </div>
      );
    }

    const v6View = render(
      <RouterContext.Provider value={{ basename, navigation: hostNav }}>
        <BrowserRouter basename="/">
          <ChildV6StateView />
          <Routes>
            <Route path="/a" element={<div>v6-a</div>} />
          </Routes>
        </BrowserRouter>
      </RouterContext.Provider>,
    );

    await act(async () => {
      await hostV7Router.navigate('/shop/a', { state: { n: 1 } });
    });
    await waitFor(() => {
      expect(v6View.getByTestId('same-url-v6-state').textContent).toBe(
        JSON.stringify({ n: 1 }),
      );
    });
    expect(hostNavigateCalls).toBe(0);

    await act(async () => {
      await hostV7Router.navigate('/shop/a', {
        replace: true,
        state: { n: 2 },
      });
    });
    await waitFor(() => {
      expect(v6View.getByTestId('same-url-v6-state').textContent).toBe(
        JSON.stringify({ n: 2 }),
      );
    });
    expect(hostNavigateCalls).toBe(0);

    const historyLenBeforeV6Push = window.history.length;
    await act(async () => {
      fireEvent.click(v6View.getByTestId('same-url-v6-push-3'));
    });
    await waitFor(() => {
      expect(hostV7Router.state.location.state).toEqual({ n: 3 });
      expect(window.history.state?.usr).toEqual({ n: 3 });
    });
    expect(hostV7Router.state.historyAction).toBe('PUSH');
    expect(window.history.length).toBe(historyLenBeforeV6Push + 1);
    expect(hostNavigateCalls).toBe(1);
    expect(v6View.getByTestId('same-url-v6-state').textContent).toBe(
      JSON.stringify({ n: 3 }),
    );

    v6View.unmount();
    hostV7Router.dispose();
    window.history.replaceState(null, '', '/');
  });

  it('does not drop the final target when Host performs consecutive PUSH /shop/b -> /shop/a within the same React batch', async () => {
    const basename = '/shop';
    window.history.replaceState(null, '', `${basename}/a`);

    const hostNav = createMockHostNavigation(`${basename}/a`);

    function ChildBatchView() {
      const loc = useLocation();
      return <output data-testid="batch-v6-loc">{loc.pathname}</output>;
    }

    const v6View = render(
      <RouterContext.Provider
        value={{ basename, navigation: hostNav.navigation }}
      >
        <BrowserRouter basename="/">
          <ChildBatchView />
          <Routes>
            <Route path="/a" element={<div>batch-a</div>} />
            <Route path="/b" element={<div>batch-b</div>} />
          </Routes>
        </BrowserRouter>
      </RouterContext.Provider>,
    );
    expect(v6View.getByTestId('batch-v6-loc').textContent).toBe('/a');

    // Consecutive synchronous PUSH /shop/b then /shop/a within one React batch
    await act(async () => {
      hostNav.pushFromHost(`${basename}/b`);
      hostNav.pushFromHost(`${basename}/a`);
    });

    await waitFor(() => {
      expect(v6View.getByTestId('batch-v6-loc').textContent).toBe('/a');
      expect(v6View.getByText('batch-a')).toBeTruthy();
    });
    expect(hostNav.navigation.navigate).not.toHaveBeenCalled();

    // Subsequent host PUSH still syncs normally after pending target cleared
    await act(async () => {
      hostNav.pushFromHost(`${basename}/b`);
    });
    await waitFor(() => {
      expect(v6View.getByTestId('batch-v6-loc').textContent).toBe('/b');
    });
    expect(hostNav.navigation.navigate).not.toHaveBeenCalled();

    v6View.unmount();
    window.history.replaceState(null, '', '/');
  });

  it('delegates child navigate(-1) / history.goBack() to Host history across Data Router, declarative BrowserRouter, and v5 adapter', async () => {
    const basename = '/shop';
    window.history.replaceState(null, '', `${basename}/a`);

    const hostV7Router = createV7BrowserRouter([
      { path: '/shop/*', element: <div>host</div> },
    ]);
    const hostNav: BridgeNavigation = {
      getLocation: () => {
        const loc = hostV7Router.state.location;
        return `${loc.pathname}${loc.search}${loc.hash}`;
      },
      subscribe: (listener) => hostV7Router.subscribe(() => listener()),
      navigate: (to, options) =>
        typeof to === 'number'
          ? hostV7Router.navigate(to)
          : hostV7Router.navigate(to, options),
      go: (delta) => hostV7Router.navigate(delta),
    };

    // 1. v7 Data Router: child PUSH /b -> child navigate(-1) -> both return to /shop/a
    function DrBackLayout() {
      const loc = useV7Location();
      const nav = useV7Navigate();
      return (
        <div>
          <output data-testid="dr-back-loc">{loc.pathname}</output>
          <button data-testid="dr-go-b" onClick={() => nav('/b')}>
            Go B
          </button>
          <button data-testid="dr-back" onClick={() => nav(-1)}>
            Back
          </button>
          <V7Outlet />
        </div>
      );
    }
    const childDr = createV7BrowserRouter([
      {
        path: '/',
        element: <DrBackLayout />,
        children: [
          { path: 'a', element: <div>dr-a</div> },
          { path: 'b', element: <div>dr-b</div> },
        ],
      },
    ]);
    const drView = render(
      <RouterContext.Provider value={{ basename, navigation: hostNav }}>
        <V7RouterProvider router={childDr} />
      </RouterContext.Provider>,
    );
    await waitFor(() => {
      expect(drView.getByTestId('dr-back-loc').textContent).toBe('/a');
    });

    await act(async () => {
      fireEvent.click(drView.getByTestId('dr-go-b'));
    });
    await waitFor(() => {
      expect(hostV7Router.state.location.pathname).toBe('/shop/b');
      expect(window.location.pathname).toBe('/shop/b');
      expect(drView.getByTestId('dr-back-loc').textContent).toBe('/b');
    });

    await act(async () => {
      fireEvent.click(drView.getByTestId('dr-back'));
    });
    await waitFor(() => {
      expect(hostV7Router.state.location.pathname).toBe('/shop/a');
      expect(window.location.pathname).toBe('/shop/a');
      expect(drView.getByTestId('dr-back-loc').textContent).toBe('/a');
    });
    drView.unmount();

    // 2. Declarative v6 BrowserRouter: child PUSH /b -> child navigate(-1) -> both return to /shop/a
    function V6BackView() {
      const loc = useLocation();
      const nav = useNavigate();
      return (
        <div>
          <output data-testid="v6-back-loc">{loc.pathname}</output>
          <button data-testid="v6-go-b" onClick={() => nav('/b')}>
            Go B
          </button>
          <button data-testid="v6-back" onClick={() => nav(-1)}>
            Back
          </button>
        </div>
      );
    }
    const v6View = render(
      <RouterContext.Provider value={{ basename, navigation: hostNav }}>
        <BrowserRouter basename="/">
          <V6BackView />
          <Routes>
            <Route path="/a" element={<div>v6-a</div>} />
            <Route path="/b" element={<div>v6-b</div>} />
          </Routes>
        </BrowserRouter>
      </RouterContext.Provider>,
    );
    expect(v6View.getByTestId('v6-back-loc').textContent).toBe('/a');

    await act(async () => {
      fireEvent.click(v6View.getByTestId('v6-go-b'));
    });
    await waitFor(() => {
      expect(hostV7Router.state.location.pathname).toBe('/shop/b');
      expect(window.location.pathname).toBe('/shop/b');
      expect(v6View.getByTestId('v6-back-loc').textContent).toBe('/b');
    });

    await act(async () => {
      fireEvent.click(v6View.getByTestId('v6-back'));
    });
    await waitFor(() => {
      expect(hostV7Router.state.location.pathname).toBe('/shop/a');
      expect(window.location.pathname).toBe('/shop/a');
      expect(v6View.getByTestId('v6-back-loc').textContent).toBe('/a');
    });
    v6View.unmount();

    // 3. v5 adapter: history.goBack() & history.go(-1) delegate to host history
    await act(async () => {
      await hostV7Router.navigate('/shop/b');
    });
    let v5Loc = {
      pathname: '/b',
      search: '',
      hash: '',
      state: undefined as unknown,
      key: 'v5-b',
    };
    const v5History: {
      action: string;
      replace: jest.Mock;
      go: jest.Mock;
      goBack: jest.Mock;
      goForward: jest.Mock;
    } = {
      action: 'POP',
      replace: jest.fn((to: string, state?: unknown) => {
        v5History.action = 'REPLACE';
        v5Loc = { pathname: to, search: '', hash: '', state, key: `r-${to}` };
      }),
      go: jest.fn(),
      goBack: jest.fn(),
      goForward: jest.fn(),
    };
    const v5View = render(
      <BridgeBrowserRouterV5Sync
        navigation={hostNav}
        basename={basename}
        useLocation={() => v5Loc}
        useHistory={() => v5History}
      />,
    );
    await act(async () => {
      v5History.goBack();
    });
    await waitFor(() => {
      expect(hostV7Router.state.location.pathname).toBe('/shop/a');
      expect(window.location.pathname).toBe('/shop/a');
      expect(v5History.replace).toHaveBeenCalledWith('/a');
    });
    v5View.unmount();

    hostV7Router.dispose();
    window.history.replaceState(null, '', '/');
  });

  it('wires real @module-federation/react host routing channels (BridgeRouterProvider hooks & Data Router adapter) end-to-end with bridge-react child state and navigate(-1)', async () => {
    const basename = '/shop';
    window.history.replaceState(null, '', `${basename}/a`);

    // 1. Real @module-federation/react createHostRouterInstanceAdapter + v7 host Data Router -> bridge-react v7 RouterProvider
    const hostV7Router = createV7BrowserRouter([
      { path: '/shop/*', element: <div>host-dr</div> },
    ]);
    const hostAdapter = createHostRouterInstanceAdapter(hostV7Router, {
      basename,
    });

    function E2EChildDr() {
      const loc = useV7Location();
      const nav = useV7Navigate();
      return (
        <div>
          <output data-testid="e2e-dr-loc">{loc.pathname}</output>
          <output data-testid="e2e-dr-state">
            {JSON.stringify(loc.state ?? null)}
          </output>
          <button
            data-testid="e2e-dr-push"
            onClick={() => nav('/b', { state: { source: 'child-dr' } })}
          >
            Push B
          </button>
          <button data-testid="e2e-dr-back" onClick={() => nav(-1)}>
            Back
          </button>
          <V7Outlet />
        </div>
      );
    }
    const childDr = createV7BrowserRouter([
      {
        path: '/',
        element: <E2EChildDr />,
        children: [
          { path: 'a', element: <div>e2e-a</div> },
          { path: 'b', element: <div>e2e-b</div> },
        ],
      },
    ]);
    const drView = render(
      <RouterContext.Provider
        value={{
          basename: hostAdapter.getBasename(),
          navigation: hostAdapter.navigation,
        }}
      >
        <V7RouterProvider router={childDr} />
      </RouterContext.Provider>,
    );

    await waitFor(() => {
      expect(drView.getByTestId('e2e-dr-loc').textContent).toBe('/a');
    });

    await act(async () => {
      fireEvent.click(drView.getByTestId('e2e-dr-push'));
    });
    await waitFor(() => {
      expect(hostV7Router.state.location.pathname).toBe('/shop/b');
      expect(hostV7Router.state.location.state).toEqual({ source: 'child-dr' });
      expect(window.history.state?.usr).toEqual({ source: 'child-dr' });
    });

    await act(async () => {
      fireEvent.click(drView.getByTestId('e2e-dr-back'));
    });
    await waitFor(() => {
      expect(hostV7Router.state.location.pathname).toBe('/shop/a');
      expect(window.location.pathname).toBe('/shop/a');
      expect(drView.getByTestId('e2e-dr-loc').textContent).toBe('/a');
    });
    drView.unmount();
    hostV7Router.dispose();

    // 2. Real @module-federation/react <BridgeRouterProvider> hooks host -> bridge-react declarative <BrowserRouter> (mounted via createBridgeComponent root boundary)
    window.history.replaceState(null, '', `${basename}/a`);
    let latestHostLoc: { pathname: string; state: unknown } = {
      pathname: '',
      state: null,
    };
    let capturedHooksBridge: {
      basename?: string;
      navigation?: BridgeNavigation;
    } | null = null;

    function E2EChildV6() {
      const loc = useLocation();
      const nav = useNavigate();
      return (
        <div>
          <output data-testid="e2e-v6-loc">{loc.pathname}</output>
          <output data-testid="e2e-v6-state">
            {JSON.stringify(loc.state ?? null)}
          </output>
          <button
            data-testid="e2e-v6-push"
            onClick={() => nav('/b', { state: { source: 'child-hooks' } })}
          >
            Push B
          </button>
          <button data-testid="e2e-v6-back" onClick={() => nav(-1)}>
            Back
          </button>
        </div>
      );
    }

    function BridgeHostChannelCapture() {
      capturedHooksBridge = useHostBridgeRouter();
      return null;
    }

    function RealHooksHostRoute() {
      const location = useLocation();
      const navigate = useNavigate();
      const params = useParams();
      latestHostLoc = { pathname: location.pathname, state: location.state };
      return (
        <BridgeRouterProvider
          value={{ location, navigate, splat: params['*'] }}
        >
          <BridgeHostChannelCapture />
        </BridgeRouterProvider>
      );
    }

    const hooksHostView = render(
      <RawV6BrowserRouter>
        <Routes>
          <Route path="/shop/*" element={<RealHooksHostRoute />} />
        </Routes>
      </RawV6BrowserRouter>,
    );
    expect(capturedHooksBridge?.navigation).toBeDefined();

    const childV6Provider = createBridgeComponent({
      rootComponent: () => (
        <BrowserRouter basename="/">
          <E2EChildV6 />
          <Routes>
            <Route path="/a" element={<div>hooks-a</div>} />
            <Route path="/b" element={<div>hooks-b</div>} />
          </Routes>
        </BrowserRouter>
      ),
    })();
    const mountEl = document.createElement('div');
    document.body.appendChild(mountEl);
    const BRIDGE_ROUTING = Symbol.for('mf_bridge_routing');
    await act(async () => {
      await childV6Provider.render({
        dom: mountEl,
        moduleName: 'shop/v6-hooks-app',
        basename: capturedHooksBridge?.basename,
        [BRIDGE_ROUTING]: {
          basename: capturedHooksBridge?.basename,
          navigation: capturedHooksBridge?.navigation,
        },
      } as any);
    });

    await waitFor(() => {
      expect(
        mountEl.querySelector('[data-testid="e2e-v6-loc"]')?.textContent,
      ).toBe('/a');
    });

    await act(async () => {
      fireEvent.click(
        mountEl.querySelector(
          '[data-testid="e2e-v6-push"]',
        ) as HTMLButtonElement,
      );
    });
    await waitFor(() => {
      expect(latestHostLoc.pathname).toBe('/shop/b');
      expect(latestHostLoc.state).toEqual({ source: 'child-hooks' });
      expect(window.location.pathname).toBe('/shop/b');
      expect(window.history.state?.usr).toEqual({ source: 'child-hooks' });
    });

    await act(async () => {
      fireEvent.click(
        mountEl.querySelector(
          '[data-testid="e2e-v6-back"]',
        ) as HTMLButtonElement,
      );
    });
    await waitFor(() => {
      expect(latestHostLoc.pathname).toBe('/shop/a');
      expect(window.location.pathname).toBe('/shop/a');
      expect(
        mountEl.querySelector('[data-testid="e2e-v6-loc"]')?.textContent,
      ).toBe('/a');
    });

    await act(async () => {
      childV6Provider.destroy({
        moduleName: 'shop/v6-hooks-app',
        dom: mountEl,
      });
    });
    mountEl.remove();
    hooksHostView.unmount();
    window.history.replaceState(null, '', '/');
  });

  it('syncs same-URL state changes from a non-window createMemoryRouter host via BridgeNavigation.getSnapshot', async () => {
    const basename = '/shop';
    window.history.replaceState(null, '', '/');

    const hostMemRouter = createV7MemoryRouter(
      [{ path: '/shop/*', element: <div>mem-host</div> }],
      {
        initialEntries: [{ pathname: '/shop/a', state: { n: 1 } }],
      },
    );
    const hostAdapter = createHostRouterInstanceAdapter(hostMemRouter, {
      basename,
    });

    // 1. v7 Data Router child
    function MemChildDr() {
      const loc = useV7Location();
      const nav = useV7Navigate();
      return (
        <div>
          <output data-testid="mem-dr-loc">{loc.pathname}</output>
          <output data-testid="mem-dr-state">
            {JSON.stringify(loc.state ?? null)}
          </output>
          <button
            data-testid="mem-dr-push-3"
            onClick={() => nav('/a', { state: { n: 3 } })}
          >
            Push 3
          </button>
          <V7Outlet />
        </div>
      );
    }
    const childDr = createV7BrowserRouter([
      {
        path: '/',
        element: <MemChildDr />,
        children: [{ path: 'a', element: <div>mem-dr-a</div> }],
      },
    ]);
    const drView = render(
      <RouterContext.Provider
        value={{
          basename: hostAdapter.getBasename(),
          navigation: hostAdapter.navigation,
        }}
      >
        <V7RouterProvider router={childDr} />
      </RouterContext.Provider>,
    );

    await waitFor(() => {
      expect(drView.getByTestId('mem-dr-loc').textContent).toBe('/a');
      expect(drView.getByTestId('mem-dr-state').textContent).toBe(
        JSON.stringify({ n: 1 }),
      );
    });

    await act(async () => {
      await hostMemRouter.navigate('/shop/a', {
        replace: true,
        state: { n: 2 },
      });
    });
    await waitFor(() => {
      expect(drView.getByTestId('mem-dr-state').textContent).toBe(
        JSON.stringify({ n: 2 }),
      );
    });

    await act(async () => {
      fireEvent.click(drView.getByTestId('mem-dr-push-3'));
    });
    await waitFor(() => {
      expect(hostMemRouter.state.location.state).toEqual({ n: 3 });
      expect(drView.getByTestId('mem-dr-state').textContent).toBe(
        JSON.stringify({ n: 3 }),
      );
    });

    await act(async () => {
      await hostMemRouter.navigate('/shop/a', {
        replace: true,
        state: { idx: 17, n: 4 },
      });
    });
    await waitFor(() => {
      expect(drView.getByTestId('mem-dr-state').textContent).toBe(
        JSON.stringify({ idx: 17, n: 4 }),
      );
    });
    drView.unmount();

    // 2. Declarative BrowserRouter child against the same in-memory host
    function MemChildV6() {
      const loc = useLocation();
      return (
        <output data-testid="mem-v6-state">
          {JSON.stringify(loc.state ?? null)}
        </output>
      );
    }
    const v6View = render(
      <RouterContext.Provider
        value={{
          basename: hostAdapter.getBasename(),
          navigation: hostAdapter.navigation,
        }}
      >
        <BrowserRouter basename="/">
          <MemChildV6 />
          <Routes>
            <Route path="/a" element={<div>mem-v6-a</div>} />
          </Routes>
        </BrowserRouter>
      </RouterContext.Provider>,
    );
    expect(v6View.getByTestId('mem-v6-state').textContent).toBe(
      JSON.stringify({ idx: 17, n: 4 }),
    );
    await act(async () => {
      await hostMemRouter.navigate('/shop/a', {
        replace: true,
        state: { n: 5 },
      });
    });
    await waitFor(() => {
      expect(v6View.getByTestId('mem-v6-state').textContent).toBe(
        JSON.stringify({ n: 5 }),
      );
    });

    v6View.unmount();
    hostMemRouter.dispose();
    window.history.replaceState(null, '', '/');
  });

  it('preserves { idx: 17, n: 4 } business state while suppressing isolated initial { idx: 0 } in createBrowserNavigation and fallback reads', async () => {
    const basename = '/shop';
    window.history.replaceState({ idx: 0 }, '', `${basename}/a`);

    // Direct fallback helper checks
    expect(readHostHistoryState(window)).toBeUndefined();
    window.history.replaceState(
      { usr: { from: 'rr' }, key: 'k1', idx: 1 },
      '',
      `${basename}/a`,
    );
    expect(readHostHistoryState(window)).toEqual({ from: 'rr' });
    // RR v7 wrapper with valid masked Path object unwraps usr
    window.history.replaceState(
      {
        usr: { from: 'rr-v7' },
        key: 'k2',
        idx: 2,
        masked: { pathname: '/masked/a', search: '?x=1', hash: '#h' },
      },
      '',
      `${basename}/a`,
    );
    expect(readHostHistoryState(window)).toEqual({ from: 'rr-v7' });
    // Business state colliding with usr/idx/masked is preserved verbatim
    window.history.replaceState(
      { usr: 'alice', idx: 17, masked: true },
      '',
      `${basename}/a`,
    );
    expect(readHostHistoryState(window)).toEqual({
      usr: 'alice',
      idx: 17,
      masked: true,
    });
    window.history.replaceState(
      { usr: 'alice', key: 'k3', idx: 17, masked: true },
      '',
      `${basename}/a`,
    );
    expect(readHostHistoryState(window)).toEqual({
      usr: 'alice',
      key: 'k3',
      idx: 17,
      masked: true,
    });
    window.history.replaceState({ idx: 17, n: 4 }, '', `${basename}/a`);
    expect(readHostHistoryState(window)).toEqual({ idx: 17, n: 4 });

    // End-to-end with createBrowserNavigation() + bridge-react child
    window.history.replaceState({ idx: 0 }, '', `${basename}/a`);
    const browserNav = createBrowserNavigation();

    function BrowserStateChild() {
      const loc = useLocation();
      return (
        <output data-testid="browser-idx-state">
          {JSON.stringify(loc.state ?? null)}
        </output>
      );
    }
    const view = render(
      <RouterContext.Provider value={{ basename, navigation: browserNav }}>
        <BrowserRouter basename="/">
          <BrowserStateChild />
          <Routes>
            <Route path="/a" element={<div>idx-a</div>} />
          </Routes>
        </BrowserRouter>
      </RouterContext.Provider>,
    );
    // Initial isolated { idx: 0 } stub must not leak to child
    expect(view.getByTestId('browser-idx-state').textContent).toBe('null');

    // Same-URL REPLACE with { idx: 17, n: 4 } must be preserved verbatim
    await act(async () => {
      browserNav.navigate(`${basename}/a`, {
        replace: true,
        state: { idx: 17, n: 4 },
      });
    });
    await waitFor(() => {
      expect(window.history.state).toEqual({
        usr: { idx: 17, n: 4 },
        key: expect.any(String),
        idx: 0,
      });
      expect(browserNav.getSnapshot?.()).toEqual({
        url: `${basename}/a`,
        state: { idx: 17, n: 4 },
        key: window.history.state.key,
      });
      expect(view.getByTestId('browser-idx-state').textContent).toBe(
        JSON.stringify({ idx: 17, n: 4 }),
      );
    });

    view.unmount();
    window.history.replaceState(null, '', '/');
  });

  it('delegates first-mount useEffect and useLayoutEffect navigate(-1) / goBack() to Host across v7, v6, declarative BrowserRouter, and v5 adapters', async () => {
    const basename = '/shop';

    // 1. v7 Data Router: child calls navigate(-1) in first-mount useEffect AND useLayoutEffect
    for (const hookMode of ['useEffect', 'useLayoutEffect'] as const) {
      const hostMem = createV7MemoryRouter(
        [{ path: '/shop/*', element: <div>host</div> }],
        {
          initialEntries: ['/shop/a', '/shop/b'],
          initialIndex: 1,
        },
      );
      const hostAdapter = createHostRouterInstanceAdapter(hostMem, {
        basename,
      });

      function FirstMountV7Back() {
        const nav = useV7Navigate();
        const effectHook =
          hookMode === 'useLayoutEffect'
            ? React.useLayoutEffect
            : React.useEffect;
        effectHook(() => {
          nav(-1);
        }, [nav]);
        return <div>v7-b-redirect</div>;
      }
      function V7Layout() {
        const loc = useV7Location();
        return (
          <div>
            <output data-testid={`first-v7-${hookMode}`}>{loc.pathname}</output>
            <V7Outlet />
          </div>
        );
      }
      const childV7 = createV7BrowserRouter([
        {
          path: '/',
          element: <V7Layout />,
          children: [
            { path: 'a', element: <div>v7-a</div> },
            { path: 'b', element: <FirstMountV7Back /> },
          ],
        },
      ]);

      const view = render(
        <RouterContext.Provider
          value={{
            basename: hostAdapter.getBasename(),
            navigation: hostAdapter.navigation,
          }}
        >
          <V7RouterProvider router={childV7} />
        </RouterContext.Provider>,
      );

      await waitFor(() => {
        expect(hostMem.state.location.pathname).toBe('/shop/a');
        expect(view.getByTestId(`first-v7-${hookMode}`).textContent).toBe('/a');
      });
      view.unmount();
      hostMem.dispose();
    }

    // 2. v6/default Data Router: child calls navigate(-1) in first-mount useEffect
    {
      const hostMem = createV7MemoryRouter(
        [{ path: '/shop/*', element: <div>host</div> }],
        {
          initialEntries: ['/shop/a', '/shop/b'],
          initialIndex: 1,
        },
      );
      const hostAdapter = createHostRouterInstanceAdapter(hostMem, {
        basename,
      });

      function FirstMountV6DrBack() {
        const nav = useNavigate();
        React.useEffect(() => {
          nav(-1);
        }, [nav]);
        return <div>v6-dr-b-redirect</div>;
      }
      function V6DrLayout() {
        const loc = useLocation();
        return (
          <div>
            <output data-testid="first-v6-dr">{loc.pathname}</output>
            <Outlet />
          </div>
        );
      }
      const childV6Dr = createBrowserRouter([
        {
          path: '/',
          element: <V6DrLayout />,
          children: [
            { path: 'a', element: <div>v6-dr-a</div> },
            { path: 'b', element: <FirstMountV6DrBack /> },
          ],
        },
      ]);
      const view = render(
        <RouterContext.Provider
          value={{
            basename: hostAdapter.getBasename(),
            navigation: hostAdapter.navigation,
          }}
        >
          <RouterProvider router={childV6Dr} />
        </RouterContext.Provider>,
      );
      await waitFor(() => {
        expect(hostMem.state.location.pathname).toBe('/shop/a');
        expect(view.getByTestId('first-v6-dr').textContent).toBe('/a');
      });
      view.unmount();
      hostMem.dispose();
    }

    // 3. Declarative BrowserRouter: child calls navigate(-1) in first-mount useLayoutEffect and useEffect
    for (const hookMode of ['useEffect', 'useLayoutEffect'] as const) {
      const hostMem = createV7MemoryRouter(
        [{ path: '/shop/*', element: <div>host</div> }],
        {
          initialEntries: ['/shop/a', '/shop/b'],
          initialIndex: 1,
        },
      );
      const hostAdapter = createHostRouterInstanceAdapter(hostMem, {
        basename,
      });

      function DeclBack() {
        const nav = useNavigate();
        const effectHook =
          hookMode === 'useLayoutEffect'
            ? React.useLayoutEffect
            : React.useEffect;
        effectHook(() => {
          nav(-1);
        }, [nav]);
        return <div>decl-b</div>;
      }
      function DeclLoc() {
        const loc = useLocation();
        return (
          <output data-testid={`first-decl-${hookMode}`}>{loc.pathname}</output>
        );
      }
      const view = render(
        <RouterContext.Provider
          value={{
            basename: hostAdapter.getBasename(),
            navigation: hostAdapter.navigation,
          }}
        >
          <BrowserRouter basename="/">
            <DeclLoc />
            <Routes>
              <Route path="/a" element={<div>decl-a</div>} />
              <Route path="/b" element={<DeclBack />} />
            </Routes>
          </BrowserRouter>
        </RouterContext.Provider>,
      );
      await waitFor(() => {
        expect(hostMem.state.location.pathname).toBe('/shop/a');
        expect(view.getByTestId(`first-decl-${hookMode}`).textContent).toBe(
          '/a',
        );
      });
      view.unmount();
      hostMem.dispose();
    }

    // 4. v5 adapter: sibling child calls history.goBack() in first-mount useLayoutEffect before BridgeBrowserRouterV5Sync's useEffect runs
    {
      const hostMem = createV7MemoryRouter(
        [{ path: '/shop/*', element: <div>host</div> }],
        {
          initialEntries: ['/shop/a', '/shop/b'],
          initialIndex: 1,
        },
      );
      const hostAdapter = createHostRouterInstanceAdapter(hostMem, {
        basename,
      });

      let v5Loc = {
        pathname: '/b',
        search: '',
        hash: '',
        state: undefined as unknown,
        key: 'v5-first-b',
      };
      const v5History = {
        action: 'POP',
        replace: jest.fn((to: string, state?: unknown) => {
          v5History.action = 'REPLACE';
          v5Loc = { pathname: to, search: '', hash: '', state, key: `r-${to}` };
        }),
        go: jest.fn(),
        goBack: jest.fn(),
        goForward: jest.fn(),
      };
      function V5FirstMountChild() {
        React.useLayoutEffect(() => {
          v5History.goBack();
        }, []);
        return null;
      }
      const view = render(
        <>
          <BridgeBrowserRouterV5Sync
            navigation={hostAdapter.navigation}
            basename={basename}
            useLocation={() => v5Loc}
            useHistory={() => v5History}
          />
          <V5FirstMountChild />
        </>,
      );
      await waitFor(() => {
        expect(hostMem.state.location.pathname).toBe('/shop/a');
        expect(v5History.replace).toHaveBeenCalledWith('/a', null);
      });
      view.unmount();
      hostMem.dispose();
    }
  });

  it('runs child Data Router redirect loader once and converges both Host and Child on /new while keeping slow-loader interruption intact', async () => {
    const basename = '/shop';

    // 1. Sync & async loader redirect('/new') on real createMemoryRouter host + child
    for (const mode of ['sync', 'async', 'async-host'] as const) {
      let oldLoaderCalls = 0;
      let newLoaderCalls = 0;

      const hostMem = createV7MemoryRouter(
        [{ path: '/shop/*', element: <div>host</div> }],
        { initialEntries: ['/shop/a'] },
      );
      const baseHostAdapter = createHostRouterInstanceAdapter(hostMem, {
        basename,
      });
      const hostNavigation: BridgeNavigation =
        mode === 'async-host'
          ? {
              ...baseHostAdapter.navigation,
              navigate: (to, options) =>
                new Promise<void>((resolve) => {
                  setTimeout(() => {
                    void Promise.resolve(
                      baseHostAdapter.navigation.navigate(to, options),
                    ).then(() => resolve());
                  }, 15);
                }),
            }
          : baseHostAdapter.navigation;

      function RedirectChildLayout() {
        const loc = useV7Location();
        return (
          <div>
            <output data-testid={`redir-loc-${mode}`}>
              {loc.pathname + loc.search + loc.hash}
            </output>
            <V7Outlet />
          </div>
        );
      }

      const childRouteTemplate = createV7MemoryRouter(
        [
          {
            path: '/',
            element: <RedirectChildLayout />,
            children: [
              { path: 'a', element: <div>page-a</div> },
              {
                path: 'old',
                loader: async () => {
                  oldLoaderCalls += 1;
                  if (mode !== 'sync') {
                    await new Promise((r) => setTimeout(r, 10));
                  }
                  return v7Redirect('/new');
                },
                element: <div>page-old</div>,
              },
              {
                path: 'new',
                loader: () => {
                  newLoaderCalls += 1;
                  return { redirected: true };
                },
                element: <div>page-new</div>,
              },
            ],
          },
        ],
        { initialEntries: ['/a'] },
      );

      const view = render(
        <RouterContext.Provider
          value={{
            basename: baseHostAdapter.getBasename(),
            navigation: hostNavigation,
          }}
        >
          <V7RouterProvider router={childRouteTemplate} />
        </RouterContext.Provider>,
      );

      await waitFor(() => {
        expect(view.getByTestId(`redir-loc-${mode}`).textContent).toBe('/a');
      });

      // Host navigates once to /shop/old -> child loader redirects to /new
      await act(async () => {
        await hostMem.navigate('/shop/old');
      });

      await waitFor(() => {
        expect(view.getByTestId(`redir-loc-${mode}`).textContent).toBe('/new');
        expect(hostMem.state.location.pathname).toBe('/shop/new');
      });
      // Give timers/microtasks time to expose any hidden re-entry loop
      await act(async () => {
        await new Promise((r) => setTimeout(r, 40));
      });
      expect(oldLoaderCalls).toBe(1);
      expect(newLoaderCalls).toBe(1);
      expect(hostMem.state.location.pathname).toBe('/shop/new');
      expect(hostMem.state.historyAction).toBe('REPLACE');
      expect(view.getByTestId(`redir-loc-${mode}`).textContent).toBe('/new');

      // A second distinct Host navigation to /shop/old still executes the loader once and redirects cleanly
      await act(async () => {
        await hostMem.navigate('/shop/old');
      });
      await waitFor(() => {
        expect(hostMem.state.location.pathname).toBe('/shop/new');
        expect(oldLoaderCalls).toBe(2);
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 40));
      });
      expect(oldLoaderCalls).toBe(2);
      expect(newLoaderCalls).toBe(2);

      view.unmount();
      childRouteTemplate.dispose();
      hostMem.dispose();
    }

    // 2. Newer Host navigation still interrupts a slow loader (even one that later returns redirect('/new'))
    {
      let slowLoaderCalls = 0;
      let slowSignalAborted = false;
      let resolveSlow!: (value: Response) => void;

      const hostMem = createV7MemoryRouter(
        [{ path: '/shop/*', element: <div>host</div> }],
        { initialEntries: ['/shop/a'] },
      );
      const hostAdapter = createHostRouterInstanceAdapter(hostMem, {
        basename,
      });

      function InterruptChildLayout() {
        const loc = useV7Location();
        return (
          <div>
            <output data-testid="interrupt-loc">{loc.pathname}</output>
            <V7Outlet />
          </div>
        );
      }

      const childRouteTemplate = createV7MemoryRouter(
        [
          {
            path: '/',
            element: <InterruptChildLayout />,
            children: [
              { path: 'a', element: <div>page-a</div> },
              {
                path: 'slow-old',
                loader: ({ request }) => {
                  slowLoaderCalls += 1;
                  request.signal.addEventListener('abort', () => {
                    slowSignalAborted = true;
                  });
                  return new Promise<Response>((resolve) => {
                    resolveSlow = resolve;
                  });
                },
                element: <div>page-slow-old</div>,
              },
              { path: 'new', element: <div>page-new</div> },
              { path: 'fast', element: <div>page-fast</div> },
            ],
          },
        ],
        { initialEntries: ['/a'] },
      );

      const view = render(
        <RouterContext.Provider
          value={{
            basename: hostAdapter.getBasename(),
            navigation: hostAdapter.navigation,
          }}
        >
          <V7RouterProvider router={childRouteTemplate} />
        </RouterContext.Provider>,
      );

      await waitFor(() => {
        expect(view.getByTestId('interrupt-loc').textContent).toBe('/a');
      });

      // Start slow redirect loader via Host navigation to /shop/slow-old
      await act(async () => {
        await hostMem.navigate('/shop/slow-old');
      });
      expect(slowLoaderCalls).toBe(1);
      expect(hostMem.state.location.pathname).toBe('/shop/slow-old');

      // Newer Host navigation to /shop/fast interrupts the slow loader
      await act(async () => {
        await hostMem.navigate('/shop/fast');
      });
      await waitFor(() => {
        expect(view.getByTestId('interrupt-loc').textContent).toBe('/fast');
      });
      expect(slowSignalAborted).toBe(true);

      // Resolving the stale slow loader with redirect('/new') must not clobber /fast
      await act(async () => {
        resolveSlow(v7Redirect('/new'));
        await new Promise((r) => setTimeout(r, 30));
      });
      expect(slowLoaderCalls).toBe(1);
      expect(hostMem.state.location.pathname).toBe('/shop/fast');
      expect(view.getByTestId('interrupt-loc').textContent).toBe('/fast');

      view.unmount();
      childRouteTemplate.dispose();
      hostMem.dispose();
    }
  });

  it('replaces the host entry on chained Data Router loader redirects (/old -> /mid -> /new) so a single back returns to /shop/a without re-running loaders', async () => {
    const basename = '/shop';

    // 1. Sync & async chained redirects (/old -> /mid -> /new?tab=2#end)
    for (const mode of ['sync', 'async'] as const) {
      let oldLoaderCalls = 0;
      let midLoaderCalls = 0;
      let newLoaderCalls = 0;

      const hostMem = createV7MemoryRouter(
        [{ path: '/shop/*', element: <div>host</div> }],
        { initialEntries: ['/shop/a'] },
      );
      const hostAdapter = createHostRouterInstanceAdapter(hostMem, {
        basename,
      });

      function ChainedRedirectLayout() {
        const loc = useV7Location();
        return (
          <div>
            <output data-testid={`chain-loc-${mode}`}>
              {loc.pathname + loc.search + loc.hash}
            </output>
            <V7Outlet />
          </div>
        );
      }

      const childRouteTemplate = createV7MemoryRouter(
        [
          {
            path: '/',
            element: <ChainedRedirectLayout />,
            children: [
              { path: 'a', element: <div>page-a</div> },
              {
                path: 'old',
                loader: async () => {
                  oldLoaderCalls += 1;
                  if (mode === 'async') {
                    await new Promise((r) => setTimeout(r, 10));
                  }
                  return v7Redirect('/mid');
                },
                element: <div>page-old</div>,
              },
              {
                path: 'mid',
                loader: async () => {
                  midLoaderCalls += 1;
                  if (mode === 'async') {
                    await new Promise((r) => setTimeout(r, 10));
                  }
                  return v7Redirect('/new?tab=2#end');
                },
                element: <div>page-mid</div>,
              },
              {
                path: 'new',
                loader: () => {
                  newLoaderCalls += 1;
                  return { ok: true };
                },
                element: <div>page-new</div>,
              },
            ],
          },
        ],
        { initialEntries: ['/a'] },
      );

      const view = render(
        <RouterContext.Provider
          value={{
            basename: hostAdapter.getBasename(),
            navigation: hostAdapter.navigation,
          }}
        >
          <V7RouterProvider router={childRouteTemplate} />
        </RouterContext.Provider>,
      );

      await waitFor(() => {
        expect(view.getByTestId(`chain-loc-${mode}`).textContent).toBe('/a');
      });

      // Single Host PUSH to /shop/old -> child chains /old -> /mid -> /new?tab=2#end
      await act(async () => {
        await hostMem.navigate('/shop/old');
      });

      await waitFor(() => {
        expect(view.getByTestId(`chain-loc-${mode}`).textContent).toBe(
          '/new?tab=2#end',
        );
        expect(
          `${hostMem.state.location.pathname}${hostMem.state.location.search}${hostMem.state.location.hash}`,
        ).toBe('/shop/new?tab=2#end');
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 30));
      });
      expect(oldLoaderCalls).toBe(1);
      expect(midLoaderCalls).toBe(1);
      expect(newLoaderCalls).toBe(1);
      expect(hostMem.state.historyAction).toBe('REPLACE');

      // Single browser back (POP -1) must land directly on /shop/a without re-entering /old or /mid
      await act(async () => {
        await hostMem.navigate(-1);
      });
      await waitFor(() => {
        expect(hostMem.state.location.pathname).toBe('/shop/a');
        expect(view.getByTestId(`chain-loc-${mode}`).textContent).toBe('/a');
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 30));
      });
      expect(hostMem.state.location.pathname).toBe('/shop/a');
      expect(hostMem.state.historyAction).toBe('POP');
      expect(oldLoaderCalls).toBe(1);
      expect(midLoaderCalls).toBe(1);
      expect(newLoaderCalls).toBe(1);

      // Subsequent explicit Host navigation to /shop/old still triggers the chain cleanly
      await act(async () => {
        await hostMem.navigate('/shop/old');
      });
      await waitFor(() => {
        expect(hostMem.state.location.pathname).toBe('/shop/new');
        expect(view.getByTestId(`chain-loc-${mode}`).textContent).toBe(
          '/new?tab=2#end',
        );
      });
      expect(oldLoaderCalls).toBe(2);
      expect(midLoaderCalls).toBe(2);
      expect(newLoaderCalls).toBe(2);
      expect(hostMem.state.historyAction).toBe('REPLACE');

      // Single back returns to /shop/a again without re-running loaders
      await act(async () => {
        await hostMem.navigate(-1);
      });
      await waitFor(() => {
        expect(hostMem.state.location.pathname).toBe('/shop/a');
        expect(view.getByTestId(`chain-loc-${mode}`).textContent).toBe('/a');
      });
      expect(oldLoaderCalls).toBe(2);
      expect(midLoaderCalls).toBe(2);

      view.unmount();
      childRouteTemplate.dispose();
      hostMem.dispose();
    }

    // 2. Chained redirect back to starting point (/old -> /mid -> /a) replaces /shop/old cleanly
    {
      let oldCalls = 0;
      let midCalls = 0;
      const hostMem = createV7MemoryRouter(
        [{ path: '/shop/*', element: <div>host</div> }],
        { initialEntries: ['/shop/a'] },
      );
      const hostAdapter = createHostRouterInstanceAdapter(hostMem, {
        basename,
      });

      function BackToStartLayout() {
        const loc = useV7Location();
        return (
          <div>
            <output data-testid="chain-back-start">{loc.pathname}</output>
            <V7Outlet />
          </div>
        );
      }
      const childRouteTemplate = createV7MemoryRouter(
        [
          {
            path: '/',
            element: <BackToStartLayout />,
            children: [
              { path: 'a', element: <div>page-a</div> },
              {
                path: 'old',
                loader: () => {
                  oldCalls += 1;
                  return v7Redirect('/mid');
                },
                element: <div>page-old</div>,
              },
              {
                path: 'mid',
                loader: () => {
                  midCalls += 1;
                  return v7Redirect('/a');
                },
                element: <div>page-mid</div>,
              },
            ],
          },
        ],
        { initialEntries: ['/a'] },
      );

      const view = render(
        <RouterContext.Provider
          value={{
            basename: hostAdapter.getBasename(),
            navigation: hostAdapter.navigation,
          }}
        >
          <V7RouterProvider router={childRouteTemplate} />
        </RouterContext.Provider>,
      );

      await waitFor(() => {
        expect(view.getByTestId('chain-back-start').textContent).toBe('/a');
      });

      await act(async () => {
        await hostMem.navigate('/shop/old');
      });
      await waitFor(() => {
        expect(hostMem.state.location.pathname).toBe('/shop/a');
        expect(view.getByTestId('chain-back-start').textContent).toBe('/a');
      });
      expect(hostMem.state.historyAction).toBe('REPLACE');
      expect(oldCalls).toBe(1);
      expect(midCalls).toBe(1);

      // Going back from replaced /shop/a must not revisit /shop/old
      await act(async () => {
        await hostMem.navigate(-1);
      });
      await waitFor(() => {
        expect(hostMem.state.location.pathname).toBe('/shop/a');
      });
      expect(oldCalls).toBe(1);
      expect(midCalls).toBe(1);

      view.unmount();
      childRouteTemplate.dispose();
      hostMem.dispose();
    }
  });

  it('does not pull host back from outside basename (/other) when a slow child redirect settles, and resumes bidirectional sync upon re-entering /shop/*', async () => {
    const basename = '/shop';
    let slowCalls = 0;
    let resolveSlowRedirect!: (value: Response) => void;
    let hostNavigateSpyCalls = 0;

    const hostMem = createV7MemoryRouter(
      [
        { path: '/shop/*', element: <div>host-shop</div> },
        { path: '/other', element: <div>host-other</div> },
      ],
      { initialEntries: ['/shop/a'] },
    );
    const hostAdapter = createHostRouterInstanceAdapter(hostMem, {
      basename,
    });
    const trackedNavigation: BridgeNavigation = {
      ...hostAdapter.navigation,
      navigate: (to, options) => {
        hostNavigateSpyCalls += 1;
        return hostAdapter.navigation.navigate(to, options);
      },
    };

    function OutsideGuardLayout() {
      const loc = useV7Location();
      const nav = useV7Navigate();
      return (
        <div>
          <output data-testid="outside-child-loc">{loc.pathname}</output>
          <button data-testid="outside-child-push-c" onClick={() => nav('/c')}>
            Push C
          </button>
          <V7Outlet />
        </div>
      );
    }

    const childRouteTemplate = createV7MemoryRouter(
      [
        {
          path: '/',
          element: <OutsideGuardLayout />,
          children: [
            { path: 'a', element: <div>page-a</div> },
            { path: 'b', element: <div>page-b</div> },
            { path: 'c', element: <div>page-c</div> },
            {
              path: 'old',
              loader: () => {
                slowCalls += 1;
                return new Promise<Response>((resolve) => {
                  resolveSlowRedirect = resolve;
                });
              },
              element: <div>page-old</div>,
            },
            { path: 'new', element: <div>page-new</div> },
          ],
        },
      ],
      { initialEntries: ['/a'] },
    );

    const view = render(
      <RouterContext.Provider
        value={{
          basename: hostAdapter.getBasename(),
          navigation: trackedNavigation,
        }}
      >
        <V7RouterProvider router={childRouteTemplate} />
      </RouterContext.Provider>,
    );

    await waitFor(() => {
      expect(view.getByTestId('outside-child-loc').textContent).toBe('/a');
    });

    // Host navigates to /shop/old, triggering a slow loader that will later redirect to /new
    await act(async () => {
      await hostMem.navigate('/shop/old');
    });
    expect(slowCalls).toBe(1);
    expect(hostMem.state.location.pathname).toBe('/shop/old');

    // Before the slow loader resolves, Host leaves basename to /other while child remains mounted
    await act(async () => {
      await hostMem.navigate('/other');
    });
    expect(hostMem.state.location.pathname).toBe('/other');
    // Child internal router must not have been navigated to /other (no 404 error state)
    expect(view.getByTestId('outside-child-loc').textContent).toBe('/a');

    // Late slow redirect resolves to /new while Host is at /other -> must NOT write back to Host
    await act(async () => {
      resolveSlowRedirect(v7Redirect('/new'));
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(hostMem.state.location.pathname).toBe('/other');
    expect(hostNavigateSpyCalls).toBe(0);

    // Re-entering /shop/b restores full Host -> Child and Child -> Host sync
    await act(async () => {
      await hostMem.navigate('/shop/b');
    });
    await waitFor(() => {
      expect(hostMem.state.location.pathname).toBe('/shop/b');
      expect(view.getByTestId('outside-child-loc').textContent).toBe('/b');
    });

    await act(async () => {
      fireEvent.click(view.getByTestId('outside-child-push-c'));
    });
    await waitFor(() => {
      expect(hostMem.state.location.pathname).toBe('/shop/c');
      expect(view.getByTestId('outside-child-loc').textContent).toBe('/c');
    });
    expect(hostNavigateSpyCalls).toBe(1);

    view.unmount();
    childRouteTemplate.dispose();
    hostMem.dispose();
  });

  it('refreshes pendingHostSync snapshot on in-flight same-URL REPLACE/PUSH (first hop and mid-hop) so chained redirects converge without divergence in RR6 & RR7', async () => {
    const basename = '/shop';

    for (const routerVersion of ['v6', 'v7'] as const) {
      for (const reNavMode of ['replace', 'push'] as const) {
        for (const reNavStage of ['old', 'mid'] as const) {
          // Start at the tip of window.history so length assertions are exact
          window.history.pushState(
            { usr: null, key: 'base-a', idx: 0 },
            '',
            `${basename}/a`,
          );
          const initialHistoryLen = window.history.length;
          const browserNav = createBrowserNavigation({ window });

          let oldCalls = 0;
          let midCalls = 0;
          let resolveOld!: (value: Response) => void;
          let resolveMid!: (value: Response) => void;
          const redirectFn = routerVersion === 'v6' ? v6Redirect : v7Redirect;

          function InFlightLayout() {
            const loc =
              routerVersion === 'v6' ? useLocation() : useV7Location();
            return (
              <div>
                <output
                  data-testid={`inflight-loc-${routerVersion}-${reNavMode}-${reNavStage}`}
                >
                  {loc.pathname + loc.search + loc.hash}
                </output>
                {routerVersion === 'v6' ? <Outlet /> : <V7Outlet />}
              </div>
            );
          }

          const routes = [
            {
              path: '/',
              element: <InFlightLayout />,
              children: [
                { path: 'a', element: <div>page-a</div> },
                {
                  path: 'old',
                  loader: () => {
                    oldCalls += 1;
                    return new Promise<Response>((resolve) => {
                      resolveOld = resolve;
                    });
                  },
                  element: <div>page-old</div>,
                },
                {
                  path: 'mid',
                  loader: () => {
                    midCalls += 1;
                    return new Promise<Response>((resolve) => {
                      resolveMid = resolve;
                    });
                  },
                  element: <div>page-mid</div>,
                },
                { path: 'new', element: <div>page-new</div> },
              ],
            },
          ];

          const childRouter =
            routerVersion === 'v6'
              ? createV6MemoryRouter(routes, { initialEntries: ['/a'] })
              : createV7MemoryRouter(routes, { initialEntries: ['/a'] });

          const view = render(
            <RouterContext.Provider
              value={{ basename, navigation: browserNav }}
            >
              {routerVersion === 'v6' ? (
                <RouterProvider router={childRouter as any} />
              ) : (
                <V7RouterProvider router={childRouter as any} />
              )}
            </RouterContext.Provider>,
          );

          const testId = `inflight-loc-${routerVersion}-${reNavMode}-${reNavStage}`;
          await waitFor(() => {
            expect(view.getByTestId(testId).textContent).toBe('/a');
          });

          // 1. Host PUSH /shop/old -> /old slow loader hangs in-flight
          await act(async () => {
            browserNav.navigate(`${basename}/old`, { state: null });
          });
          expect(oldCalls).toBe(1);
          expect(window.location.pathname).toBe(`${basename}/old`);
          expect(window.history.length).toBe(initialHistoryLen + 1);
          const firstKey = browserNav.getSnapshot?.().key;

          if (reNavStage === 'mid') {
            // Advance to /mid in-flight while Host URL is still /shop/old
            await act(async () => {
              resolveOld(redirectFn('/mid'));
              await Promise.resolve();
            });
            await waitFor(() => {
              expect(midCalls).toBe(1);
            });
          }

          // 2. Host navigates again to the same URL & state (updating history entry key)
          await act(async () => {
            browserNav.navigate(`${basename}/old`, {
              ...(reNavMode === 'replace' ? { replace: true } : {}),
              state: null,
            });
          });
          const secondKey = browserNav.getSnapshot?.().key;
          expect(secondKey).toBeDefined();
          expect(secondKey).not.toBe(firstKey);
          expect(window.history.length).toBe(
            reNavMode === 'replace'
              ? initialHistoryLen + 1
              : initialHistoryLen + 2,
          );

          // 3. Release remaining loader(s) to finish /old -> /mid -> /new
          await act(async () => {
            if (reNavStage === 'old') {
              resolveOld(redirectFn('/mid'));
            }
          });
          await waitFor(() => {
            expect(midCalls).toBe(1);
          });
          await act(async () => {
            resolveMid(redirectFn('/new'));
            await new Promise((r) => setTimeout(r, 20));
          });

          // Both Host and Child must converge to /shop/new and /new with zero divergence
          await waitFor(() => {
            expect(view.getByTestId(testId).textContent).toBe('/new');
            expect(window.location.pathname).toBe(`${basename}/new`);
          });
          expect(oldCalls).toBe(1);
          expect(midCalls).toBe(1);
          expect(window.history.length).toBe(
            reNavMode === 'replace'
              ? initialHistoryLen + 1
              : initialHistoryLen + 2,
          );

          view.unmount();
          childRouter.dispose();
        }
      }
    }

    window.history.replaceState(null, '', '/');
  });

  it('cancels an in-flight slow loader when Host navigates back to the child old committed location (/shop/a) directly or via /other in RR6 & RR7', async () => {
    const basename = '/shop';

    for (const routerVersion of ['v6', 'v7'] as const) {
      for (const scenario of [
        'pop-back',
        'via-other-inflight',
        'via-other-settled',
      ] as const) {
        let oldCalls = 0;
        let oldAborted = false;
        let resolveOld!: (value: Response) => void;
        const redirectFn = routerVersion === 'v6' ? v6Redirect : v7Redirect;

        const hostMem = createV7MemoryRouter(
          [
            { path: '/shop/*', element: <div>host-shop</div> },
            { path: '/other', element: <div>host-other</div> },
          ],
          { initialEntries: ['/shop/a'] },
        );
        const hostAdapter = createHostRouterInstanceAdapter(hostMem, {
          basename,
        });

        function BackCancelLayout() {
          const loc = routerVersion === 'v6' ? useLocation() : useV7Location();
          return (
            <div>
              <output data-testid={`back-cancel-${routerVersion}-${scenario}`}>
                {loc.pathname}
              </output>
              {routerVersion === 'v6' ? <Outlet /> : <V7Outlet />}
            </div>
          );
        }

        const routes = [
          {
            path: '/',
            element: <BackCancelLayout />,
            children: [
              { path: 'a', element: <div>page-a</div> },
              {
                path: 'old',
                loader: ({ request }: { request: Request }) => {
                  oldCalls += 1;
                  request.signal?.addEventListener('abort', () => {
                    oldAborted = true;
                  });
                  return new Promise<Response>((resolve) => {
                    resolveOld = resolve;
                  });
                },
                element: <div>page-old</div>,
              },
              { path: 'new', element: <div>page-new</div> },
            ],
          },
        ];

        const childRouter =
          routerVersion === 'v6'
            ? createV6MemoryRouter(routes, { initialEntries: ['/a'] })
            : createV7MemoryRouter(routes, { initialEntries: ['/a'] });

        const view = render(
          <RouterContext.Provider
            value={{
              basename: hostAdapter.getBasename(),
              navigation: hostAdapter.navigation,
            }}
          >
            {routerVersion === 'v6' ? (
              <RouterProvider router={childRouter as any} />
            ) : (
              <V7RouterProvider router={childRouter as any} />
            )}
          </RouterContext.Provider>,
        );

        const testId = `back-cancel-${routerVersion}-${scenario}`;
        await waitFor(() => {
          expect(view.getByTestId(testId).textContent).toBe('/a');
        });

        // Host navigates to /shop/old -> child committed location is still /a while /old loader is in-flight
        await act(async () => {
          await hostMem.navigate('/shop/old');
        });
        expect(oldCalls).toBe(1);
        expect(hostMem.state.location.pathname).toBe('/shop/old');
        expect(view.getByTestId(testId).textContent).toBe('/a');

        if (scenario === 'pop-back') {
          // Host POP go(-1) back to /shop/a must cancel in-flight /old loader
          await act(async () => {
            await hostMem.navigate(-1);
          });
          expect(hostMem.state.location.pathname).toBe('/shop/a');
          expect(oldAborted).toBe(true);

          // Late resolution of /old -> /new must NOT hijack child or host
          await act(async () => {
            resolveOld(redirectFn('/new'));
            await new Promise((r) => setTimeout(r, 25));
          });
          expect(hostMem.state.location.pathname).toBe('/shop/a');
          expect(view.getByTestId(testId).textContent).toBe('/a');
        } else if (scenario === 'via-other-inflight') {
          // Host leaves basename to /other while /old loader is still pending, then returns to /shop/a before /old finishes
          await act(async () => {
            await hostMem.navigate('/other');
          });
          expect(hostMem.state.location.pathname).toBe('/other');

          await act(async () => {
            await hostMem.navigate('/shop/a');
          });
          expect(hostMem.state.location.pathname).toBe('/shop/a');
          expect(oldAborted).toBe(true);

          await act(async () => {
            resolveOld(redirectFn('/new'));
            await new Promise((r) => setTimeout(r, 25));
          });
          expect(hostMem.state.location.pathname).toBe('/shop/a');
          expect(view.getByTestId(testId).textContent).toBe('/a');
        } else {
          // Host leaves basename to /other, /old -> /new settles internally in child, then Host returns to /shop/a
          await act(async () => {
            await hostMem.navigate('/other');
          });
          expect(hostMem.state.location.pathname).toBe('/other');

          await act(async () => {
            resolveOld(redirectFn('/new'));
            await new Promise((r) => setTimeout(r, 25));
          });
          // Host stayed at /other; child settled internally to /new
          expect(hostMem.state.location.pathname).toBe('/other');
          expect(view.getByTestId(testId).textContent).toBe('/new');

          // Host navigates back to /shop/a -> child must immediately re-sync to /a
          await act(async () => {
            await hostMem.navigate('/shop/a');
          });
          await waitFor(() => {
            expect(hostMem.state.location.pathname).toBe('/shop/a');
            expect(view.getByTestId(testId).textContent).toBe('/a');
          });
        }

        view.unmount();
        childRouter.dispose();
        hostMem.dispose();
      }
    }
  });
});
