import React, { Suspense } from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import {
  createLazyComponent,
  collectSSRAssets,
} from '../src/lazy/createLazyComponent';
import { ERROR_TYPE } from '../src/lazy/constant';
import * as runtime from '@module-federation/enhanced/runtime';
import * as utils from '../src/lazy/utils';

jest.mock('@module-federation/enhanced/runtime', () => ({
  ...jest.requireActual('@module-federation/enhanced/runtime'),
  getInstance: jest.fn(),
}));
jest.mock('../src/lazy/utils');

const mockGetInstance = runtime.getInstance as jest.Mock;
const mockGetLoadedRemoteInfos = utils.getLoadedRemoteInfos as jest.Mock;
const mockGetDataFetchMapKey = utils.getDataFetchMapKey as jest.Mock;
const mockFetchData = utils.fetchData as jest.Mock;
const mockResetDataFetchResult = utils.resetDataFetchResult as jest.Mock;

const MockComponent = () => <div>Mock Component</div>;
const DataMessageComponent = (props: { mfData: { message: string } }) => (
  <div>{props.mfData.message}</div>
);
const LoadingComponent = () => <div>Loading...</div>;
const ErrorComponent = () => <div>Error!</div>;

const createDeferred = <T,>() => {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
};

const renderAssetsToFragment = (assets: React.ReactNode[]) => {
  const template = document.createElement('template');
  template.innerHTML = renderToString(<>{assets}</>);
  return template.content;
};

const getStylesheetHrefs = (root: ParentNode) =>
  Array.from(
    root.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'),
  ).map((link) => link.href);

const getScriptSrcs = (root: ParentNode) =>
  Array.from(root.querySelectorAll<HTMLScriptElement>('script[src]')).map(
    (script) => script.src,
  );

describe('createLazyComponent', () => {
  let mockInstance: any;

  const moduleWith = (Component: React.ComponentType<any> = MockComponent) => ({
    default: Component,
    [Symbol.for('mf_module_id')]: 'remoteApp/Component',
  });

  const renderNoSSRLazy = (
    overrides: Partial<Parameters<typeof createLazyComponent>[0]> = {},
    wrapStrictMode = false,
  ) => {
    const loader =
      overrides.loader ||
      jest.fn().mockResolvedValue(moduleWith(DataMessageComponent));
    const LazyComponent = createLazyComponent({
      loader,
      instance: mockInstance,
      loading: <LoadingComponent />,
      fallback: <ErrorComponent />,
      noSSR: true,
      ...overrides,
    });
    const view = render(
      wrapStrictMode ? (
        <React.StrictMode>
          <LazyComponent />
        </React.StrictMode>
      ) : (
        <LazyComponent />
      ),
    );
    return { ...view, LazyComponent, loader };
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockInstance = {
      name: 'host-app',
      options: { version: '1.0.0' },
      getModuleInfo: jest.fn(),
    };
    mockGetInstance.mockReturnValue(mockInstance);
    mockGetLoadedRemoteInfos.mockReturnValue({
      name: 'remoteApp',
      alias: 'remote',
      expose: './Component',
      version: '1.0.0',
      snapshot: {
        modules: [
          {
            modulePath: './Component',
            assets: {
              css: { sync: [], async: [] },
              js: { sync: [], async: [] },
            },
          },
        ],
        publicPath: 'http://localhost:3001/',
        remoteEntry: 'remoteEntry.js',
      },
      entryGlobalName: 'remoteApp',
    });
    mockGetDataFetchMapKey.mockReturnValue('data-fetch-key');
  });

  it('should render loading component then the actual component', async () => {
    const LazyComponent = createLazyComponent({
      loader: jest.fn().mockResolvedValue(moduleWith()),
      instance: mockInstance,
      loading: <LoadingComponent />,
      fallback: <ErrorComponent />,
    });

    render(
      <Suspense fallback={<LoadingComponent />}>
        <LazyComponent />
      </Suspense>,
    );

    expect(screen.getByText('Loading...')).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByText('Mock Component')).toBeInTheDocument(),
    );
  });

  it('should load a CSR component without a data loader once', async () => {
    mockGetDataFetchMapKey.mockReturnValue(undefined);
    const loader = jest.fn().mockResolvedValue(moduleWith());
    renderNoSSRLazy({ loader });

    await waitFor(() =>
      expect(screen.getByText('Mock Component')).toBeInTheDocument(),
    );
    expect(loader).toHaveBeenCalledTimes(1);
    expect(mockFetchData).not.toHaveBeenCalled();
  });

  it('should keep one delayed loading instance while loading module and data', async () => {
    const moduleDeferred = createDeferred<any>();
    const dataDeferred = createDeferred<{ message: string }>();
    const loadingMounted = jest.fn();
    const Loading = () => {
      React.useEffect(() => {
        loadingMounted();
      }, []);
      return <div>Loading continuously...</div>;
    };
    const loader = jest.fn(() => moduleDeferred.promise);
    mockFetchData.mockReturnValue(dataDeferred.promise);

    renderNoSSRLazy({
      loader,
      loading: <Loading />,
      delayLoading: 10,
      dataFetchParams: {
        query: { source: 'test' },
        isDowngrade: true,
      },
    });

    await waitFor(() =>
      expect(screen.getByText('Loading continuously...')).toBeInTheDocument(),
    );

    await act(async () => {
      moduleDeferred.resolve(moduleWith(DataMessageComponent));
      await moduleDeferred.promise;
    });
    expect(screen.getByText('Loading continuously...')).toBeInTheDocument();

    await act(async () => {
      dataDeferred.resolve({ message: 'Loaded with data' });
      await dataDeferred.promise;
    });

    await waitFor(() =>
      expect(screen.getByText('Loaded with data')).toBeInTheDocument(),
    );
    expect(loader).toHaveBeenCalledTimes(1);
    expect(loadingMounted).toHaveBeenCalledTimes(1);
    expect(mockFetchData).toHaveBeenCalledTimes(1);
    expect(mockFetchData).toHaveBeenCalledWith(
      'data-fetch-key',
      { query: { source: 'test' }, isDowngrade: false },
      expect.any(Object),
    );
  });

  it('should not fetch data again on a CSR component rerender', async () => {
    const dataDeferred = createDeferred<{ message: string }>();
    mockFetchData.mockReturnValue(dataDeferred.promise);
    const { rerender, LazyComponent } = renderNoSSRLazy();
    rerender(<LazyComponent />);

    await waitFor(() => expect(mockFetchData).toHaveBeenCalledTimes(1));

    await act(async () => {
      dataDeferred.resolve({ message: 'Rerendered data' });
      await dataDeferred.promise;
    });

    await waitFor(() =>
      expect(screen.getByText('Rerendered data')).toBeInTheDocument(),
    );
    expect(mockFetchData).toHaveBeenCalledTimes(1);
  });

  it('should reuse the in-flight CSR request when StrictMode replays effects', async () => {
    mockFetchData.mockResolvedValue({ message: 'Strict mode data' });
    const { loader } = renderNoSSRLazy({}, true);

    await waitFor(() =>
      expect(screen.getByText('Strict mode data')).toBeInTheDocument(),
    );
    expect(loader).toHaveBeenCalledTimes(1);
    expect(mockFetchData).toHaveBeenCalledTimes(1);
  });

  it('should fetch data again after the CSR component remounts', async () => {
    mockFetchData
      .mockResolvedValueOnce({ message: 'First mount' })
      .mockResolvedValueOnce({ message: 'Second mount' });
    const firstRender = renderNoSSRLazy();
    await waitFor(() =>
      expect(screen.getByText('First mount')).toBeInTheDocument(),
    );
    firstRender.unmount();

    render(<firstRender.LazyComponent />);
    await waitFor(() =>
      expect(screen.getByText('Second mount')).toBeInTheDocument(),
    );
    expect(mockFetchData).toHaveBeenCalledTimes(2);
    expect(mockResetDataFetchResult).toHaveBeenCalledTimes(2);
    expect(mockResetDataFetchResult).toHaveBeenNthCalledWith(
      1,
      'data-fetch-key',
    );
    expect(mockResetDataFetchResult).toHaveBeenNthCalledWith(
      2,
      'data-fetch-key',
    );
  });

  it('should preserve load error details in a CSR fallback', async () => {
    const fallback = jest.fn(({ error, errorType }) => (
      <div>
        {errorType}: {error.message}
      </div>
    ));
    renderNoSSRLazy({
      loader: jest.fn().mockRejectedValue(new Error('Remote unavailable')),
      fallback,
    });

    await waitFor(() =>
      expect(
        screen.getByText(
          `${ERROR_TYPE.LOAD_REMOTE}: Error: Remote unavailable`,
        ),
      ).toBeInTheDocument(),
    );
    expect(fallback).toHaveBeenCalledWith(
      expect.objectContaining({ errorType: ERROR_TYPE.LOAD_REMOTE }),
    );
  });

  it('should render fallback component on data fetch error', async () => {
    mockFetchData.mockRejectedValue(new Error('Data fetch failed'));
    const LazyComponent = createLazyComponent({
      loader: jest.fn().mockResolvedValue(moduleWith()),
      instance: mockInstance,
      loading: <LoadingComponent />,
      fallback: <ErrorComponent />,
    });

    render(<LazyComponent />);
    await waitFor(() => expect(screen.getByText('Error!')).toBeInTheDocument());
  });

  it('should fetch data and pass it to the component', async () => {
    const mockData = { message: 'Hello' };
    mockFetchData.mockResolvedValue(mockData);
    const LazyComponent = createLazyComponent({
      loader: jest
        .fn()
        .mockResolvedValue(
          moduleWith((props: { mfData: any }) => (
            <div>Data: {JSON.stringify(props.mfData)}</div>
          )),
        ),
      instance: mockInstance,
      loading: <LoadingComponent />,
      fallback: <ErrorComponent />,
    });

    render(<LazyComponent />);
    await waitFor(() =>
      expect(
        screen.getByText(`Data: ${JSON.stringify(mockData)}`),
      ).toBeInTheDocument(),
    );
  });

  it('should suppress automatic SSR stylesheets owned by document head', async () => {
    const previousFederationSSR = globalThis.FEDERATION_SSR;
    let unmount: (() => void) | undefined;
    globalThis.FEDERATION_SSR = true;
    document.head.innerHTML =
      '<link rel="stylesheet" href="http://localhost:3001/main.css">';
    mockFetchData.mockResolvedValue(undefined);
    mockGetLoadedRemoteInfos.mockReturnValue({
      name: 'remoteApp',
      alias: 'remote',
      expose: './Component',
      version: '1.0.0',
      snapshot: {
        modules: [
          {
            modulePath: './Component',
            assets: {
              css: { sync: ['main.css'], async: [] },
              js: { sync: [], async: [] },
            },
          },
        ],
        publicPath: 'http://localhost:3001/',
        remoteEntry: 'remoteEntry.js',
      },
      entryGlobalName: 'remoteApp',
    });

    const LazyComponent = createLazyComponent({
      loader: jest.fn().mockResolvedValue(moduleWith()),
      instance: mockInstance,
      loading: <LoadingComponent />,
      fallback: <ErrorComponent />,
      injectLink: true,
    });

    try {
      const rendered = render(<LazyComponent />);
      unmount = rendered.unmount;

      await waitFor(() => {
        expect(screen.getByText('Mock Component')).toBeInTheDocument();
        expect(getStylesheetHrefs(rendered.container)).toEqual([]);
      });
      expect(getStylesheetHrefs(document.head)).toEqual([
        'http://localhost:3001/main.css',
      ]);
    } finally {
      unmount?.();
      globalThis.FEDERATION_SSR = previousFederationSSR;
      document.head.innerHTML = '';
    }
  });
});

describe('collectSSRAssets', () => {
  let mockInstance: any;

  const mockRemoteAssets = ({
    css,
    js = { sync: [], async: [] },
  }: {
    css: { sync: string[]; async: string[] };
    js?: { sync: string[]; async: string[] };
  }) => {
    mockGetLoadedRemoteInfos.mockReturnValue({
      name: 'remoteApp',
      expose: './Component',
      snapshot: {
        publicPath: 'http://localhost:3001/',
        remoteEntry: 'remoteEntry.js',
        modules: [{ modulePath: './Component', assets: { css, js } }],
      },
    });
  };

  beforeEach(() => {
    jest.clearAllMocks();
    document.head.innerHTML = '';
    document.body.innerHTML = '';
    mockInstance = { name: 'host-app', options: { version: '1.0.0' } };
    mockGetInstance.mockReturnValue(mockInstance);
  });

  it('should return an empty array if instance or module info is not available', () => {
    expect(
      collectSSRAssets({ id: 'test/expose', instance: undefined as any }),
    ).toEqual([]);
    mockGetLoadedRemoteInfos.mockReturnValue(undefined);
    expect(
      collectSSRAssets({ id: 'test/expose', instance: mockInstance }),
    ).toEqual([]);
  });

  it('should collect CSS and JS assets for SSR', () => {
    mockRemoteAssets({
      css: { sync: ['main.css'], async: ['extra.css', 'main.css'] },
      js: { sync: ['main.js'], async: [] },
    });

    const assets = collectSSRAssets({
      id: 'remoteApp/Component',
      instance: mockInstance,
      injectScript: true,
      injectLink: true,
    });

    expect(assets).toHaveLength(4);
    const fragment = renderAssetsToFragment(assets);
    expect(getStylesheetHrefs(fragment)).toEqual([
      'http://localhost:3001/extra.css',
      'http://localhost:3001/main.css',
    ]);
    expect(getScriptSrcs(fragment)).toEqual([
      'http://localhost:3001/remoteEntry.js',
      'http://localhost:3001/main.js',
    ]);
  });

  it('should preserve stylesheet nodes when inserting an earlier asset', () => {
    mockRemoteAssets({ css: { sync: ['main.css'], async: [] } });
    const options = {
      id: 'remoteApp/Component',
      instance: mockInstance,
      injectLink: true,
    };
    const { container, rerender } = render(<>{collectSSRAssets(options)}</>);
    const originalMainLink = container.querySelector(
      'link[href="http://localhost:3001/main.css"]',
    );

    mockRemoteAssets({ css: { sync: ['main.css'], async: ['extra.css'] } });
    rerender(<>{collectSSRAssets(options)}</>);

    expect(getStylesheetHrefs(container)).toEqual([
      'http://localhost:3001/extra.css',
      'http://localhost:3001/main.css',
    ]);
    expect(
      container.querySelector('link[href="http://localhost:3001/main.css"]'),
    ).toBe(originalMainLink);
  });

  it('collects browser SSR assets from slim snapshots without publicPath, avoids double-prefixing absolute remoteEntry, and ignores ssrPublicPath', () => {
    mockGetLoadedRemoteInfos.mockReturnValue({
      name: 'slimRemote',
      alias: 'slimRemote',
      expose: './Component',
      version: '1.0.0',
      snapshot: {
        remoteEntry: 'https://cdn.example.com/slim/remoteEntry.js',
        ssrPublicPath: 'http://internal-node-only.local/ssr/',
        modules: [
          {
            moduleName: 'Component',
            modulePath: './Component',
            assets: {
              css: { sync: ['static/css/app.css'] },
              js: { sync: ['static/js/app.js'] },
            },
          },
        ],
      },
      entryGlobalName: 'slimRemote',
    });

    const assets = collectSSRAssets({
      id: 'slimRemote/Component',
      instance: mockInstance,
      injectLink: true,
      injectScript: true,
    });
    const fragment = renderAssetsToFragment(assets);
    expect(getStylesheetHrefs(fragment)).toEqual([
      'https://cdn.example.com/slim/static/css/app.css',
    ]);
    expect(getScriptSrcs(fragment)).toEqual([
      'https://cdn.example.com/slim/remoteEntry.js',
      'https://cdn.example.com/slim/static/js/app.js',
    ]);
  });
});
