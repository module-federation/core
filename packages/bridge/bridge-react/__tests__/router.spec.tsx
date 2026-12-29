// Test file for router
import { act, fireEvent, render, waitFor } from '@testing-library/react';
import React from 'react';
import {
  Link,
  Routes,
  Route,
  Outlet,
  createBrowserRouter,
  useLocation,
  useNavigate,
} from 'react-router-dom';
import {
  createBrowserRouter as createV7BrowserRouter,
  Outlet as V7Outlet,
  RouterProvider as RawV7RouterProvider,
  useLocation as useV7Location,
  useNavigate as useV7Navigate,
} from 'react-router';
import { BrowserRouter, RouterProvider } from '../src/router/default';
import { RouterProvider as V7RouterProvider } from '../src/router/v7';
import { BridgeBrowserRouterV5Sync } from '../src/router/navigation-sync';
import { RouterContext } from '../src/provider/context';
import { createBridgeComponent } from '../src/provider/versions/v18';
import type { BridgeNavigation } from '../src/types';
import { getHtml, getWindowImpl } from './util';

// React Router v7 Data Router constructs a Fetch Request during navigation;
// Jest's jsdom sandbox hides Node's global Request constructor.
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
});
