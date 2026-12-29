// Test file for router
import { act, render, waitFor } from '@testing-library/react';
import React from 'react';
import {
  Link,
  Routes,
  Route,
  Outlet,
  createBrowserRouter,
  useLocation,
} from 'react-router-dom';
import {
  createBrowserRouter as createV7BrowserRouter,
  Outlet as V7Outlet,
  useLocation as useV7Location,
} from 'react-router';
import { BrowserRouter, RouterProvider } from '../src/router/default';
import { RouterProvider as V7RouterProvider } from '../src/router/v7';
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
});
