import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react';
import {
  Link,
  Outlet,
  createBrowserRouter,
  useLocation,
  useNavigate,
} from 'react-router';
import {
  Link as Link6,
  Routes as Routes6,
  Route as Route6,
  Outlet as Outlet6,
  createBrowserRouter as createBrowserRouter6,
} from 'react-router-dom';
import {
  bridgeMemoryEntryToPath,
  normalizeBridgeMemoryRoute,
} from '../src/memoryRoute';
import * as v18Entry from '../src/v18';
import * as v19Entry from '../src/v19';
import * as serverEntry from '../src/server';
import * as serverEdgeEntry from '../src/server.edge';
import * as baseEdgeEntry from '../src/base.edge';
import * as indexEdgeEntry from '../src/index.edge';
import { RouterContext } from '../src/provider/context';
import {
  BrowserRouter as DefaultBrowserRouter,
  RouterProvider as DefaultRouterProvider,
} from '../src/router/default';
import { RouterProvider as V7RouterProvider } from '../src/router/v7';
import { validateServiceRequest } from '../src/service/protocol';
import { getHtml, getWindowImpl } from './helpers';

describe('bridge memoryRoute contract & router adapters', () => {
  it('exports memoryRoute helpers consistently across provider and edge entrypoints', () => {
    for (const entry of [
      v18Entry,
      v19Entry,
      serverEntry,
      serverEdgeEntry,
      baseEdgeEntry,
      indexEdgeEntry,
    ]) {
      expect(entry.normalizeBridgeMemoryRoute).toBe(normalizeBridgeMemoryRoute);
      expect(entry.bridgeMemoryEntryToPath).toBe(bridgeMemoryEntryToPath);
    }
  });

  it('normalizes entryPath, initialState, initialEntries, initialIndex, and basename', () => {
    expect(normalizeBridgeMemoryRoute(undefined)).toBeUndefined();

    expect(normalizeBridgeMemoryRoute({ entryPath: '/detail/42' })).toEqual({
      initialEntries: ['/detail/42'],
      initialIndex: 0,
      activePath: '/detail/42',
      basename: '/',
    });

    expect(
      normalizeBridgeMemoryRoute({
        entryPath: '/detail/42?tab=specs#top',
        initialState: { from: 'card' },
        basename: '/shop',
      }),
    ).toEqual({
      initialEntries: [
        {
          pathname: '/shop/detail/42',
          search: '?tab=specs',
          hash: '#top',
          state: { from: 'card' },
        },
      ],
      initialIndex: 0,
      activePath: '/shop/detail/42?tab=specs#top',
      basename: '/shop',
    });

    expect(
      normalizeBridgeMemoryRoute({
        initialEntries: ['/home', '/detail/1', '/detail/2'],
        initialIndex: 1,
        basename: '/shop',
      }),
    ).toEqual({
      initialEntries: ['/shop/home', '/shop/detail/1', '/shop/detail/2'],
      initialIndex: 1,
      activePath: '/shop/detail/1',
      basename: '/shop',
    });
  });

  it('validates extended memoryRoute payloads in Service App requests', () => {
    const base = {
      instanceId: 'inst-1',
      identifierPrefix: 'mf-1-',
      url: 'https://host.example/page',
      props: {},
    };

    for (const memoryRoute of [
      { entryPath: '/detail/42' },
      {
        initialEntries: [
          '/home',
          { pathname: '/detail/42', search: '?tab=1', state: { from: 'svc' } },
        ],
        initialIndex: 1,
        basename: '/shop',
      },
      { entryPath: '/detail/42', initialState: { tab: 'specs' } },
    ]) {
      expect(() =>
        validateServiceRequest({ ...base, memoryRoute }),
      ).not.toThrow();
    }

    for (const memoryRoute of [
      {},
      { initialEntries: [] },
      { initialEntries: ['/home'], initialIndex: 2 },
      { initialEntries: ['relative/path'] },
      { entryPath: '/ok', basename: 'no-leading-slash' },
    ]) {
      expect(() => validateServiceRequest({ ...base, memoryRoute })).toThrow(
        'Invalid Bridge service request parameters.',
      );
    }
  });

  it('memoizes the v7 memory router across parent rerenders and preserves navigation history & state', async () => {
    function Detail() {
      const location = useLocation();
      const navigate = useNavigate();
      return (
        <div>
          <p data-testid="v7-loc">
            {location.pathname}
            {location.search}:{(location.state as any)?.from || 'none'}
          </p>
          <button type="button" onClick={() => navigate(-1)}>
            Back
          </button>
          <Link to="/next">Next</Link>
        </div>
      );
    }

    const sourceRouter = createBrowserRouter([
      {
        path: '/',
        element: <Outlet />,
        children: [
          { index: true, element: <p data-testid="v7-loc">home</p> },
          { path: 'detail', element: <Detail /> },
          { path: 'next', element: <p data-testid="v7-loc">next-page</p> },
        ],
      },
    ]);
    const memoryRoute = {
      initialEntries: [
        '/',
        { pathname: '/detail', search: '?a=1', state: { from: 'bridge' } },
      ] as [
        string,
        { pathname: string; search: string; state: { from: string } },
      ],
      initialIndex: 1,
      basename: '/card',
    };

    const view = render(
      <RouterContext.Provider value={{ memoryRoute }}>
        <V7RouterProvider router={sourceRouter} />
      </RouterContext.Provider>,
    );

    await waitFor(() =>
      expect(view.getByTestId('v7-loc').textContent).toBe('/detail?a=1:bridge'),
    );

    fireEvent.click(view.getByText('Next'));
    await waitFor(() =>
      expect(view.getByTestId('v7-loc').textContent).toBe('next-page'),
    );

    view.rerender(
      <RouterContext.Provider value={{ memoryRoute: { ...memoryRoute } }}>
        <V7RouterProvider router={sourceRouter} />
      </RouterContext.Provider>,
    );
    expect(view.getByTestId('v7-loc').textContent).toBe('next-page');

    view.unmount();
    sourceRouter.dispose();
  });

  it('proxies default BrowserRouter and RouterProvider basename from RouterContext', () => {
    const browserView = render(
      <RouterContext.Provider value={{ basename: '/test' } as any}>
        <DefaultBrowserRouter
          basename="/"
          window={getWindowImpl('/test', false)}
        >
          <Link6 to="/">Home</Link6>
          <Routes6>
            <Route6 path="/" Component={() => <div>home page</div>} />
            <Route6 path="/detail" Component={() => <div>detail page</div>} />
          </Routes6>
        </DefaultBrowserRouter>
      </RouterContext.Provider>,
    );
    expect(getHtml(browserView.container)).toMatch('home page');
    browserView.unmount();

    const router = createBrowserRouter6(
      [
        {
          path: '/',
          element: <Outlet6 />,
          children: [
            { index: true, element: <div>home page</div> },
            { path: '/detail', element: <div>detail page</div> },
          ],
        },
      ],
      { window: getWindowImpl('/test', false) },
    );
    const providerView = render(
      <RouterContext.Provider value={{ basename: '/test' } as any}>
        <DefaultRouterProvider router={router} />
      </RouterContext.Provider>,
    );
    expect(getHtml(providerView.container)).toMatch('home page');
    providerView.unmount();
    router.dispose();
  });
});
