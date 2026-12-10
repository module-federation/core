import React, { Suspense } from 'react';
import { PassThrough, Readable } from 'node:stream';
import { act, fireEvent } from '@testing-library/react';
import { createRoot, hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { createBridgeComponent } from '../src/v18';
import { createBridgeComponent as createServerBridgeComponent } from '../src/server';
import { federationRuntime } from '../src/provider/plugin';
import type {
  BridgeSSRMessageResult,
  BridgeSSRRequest,
  BridgeSSRResult,
  RenderParams,
} from '../src/types';

const { renderToPipeableStream } = jest.requireActual<
  typeof import('react-dom/server')
>('react-dom/server.node');

const request = (props: Record<string, unknown> = {}): BridgeSSRRequest => ({
  moduleName: 'inventory/App',
  instanceId: 'inventory-1',
  identifierPrefix: 'inventory-1-',
  basename: '/inventory',
  url: 'http://localhost/inventory?delay=2000',
  props,
  signal: new AbortController().signal,
});

afterEach(() => {
  federationRuntime.instance = null;
  document.body.innerHTML = '';
});

it('hydrates exactly the streamed producer tree and keeps its root through updates and destruction', async () => {
  const observedProps: Record<string, unknown>[] = [];
  const App = (props: { label: string; injected?: string }) => {
    observedProps.push(props);
    const [count, setCount] = React.useState(0);
    return (
      <button id={React.useId()} onClick={() => setCount(count + 1)}>
        {props.label}
        {props.injected}: {count}
      </button>
    );
  };
  const extraProps = { injected: ' from plugin' };
  federationRuntime.instance = {
    bridgeHook: {
      lifecycle: { beforeBridgeRender: { emit: () => ({ extraProps }) } },
    },
  } as any;
  const roots = new Map<HTMLElement, Root>();
  const render = jest.fn(
    async (
      app: React.ReactElement,
      container?: HTMLElement | string,
      _info?: RenderParams,
    ) => {
      const dom = container as HTMLElement;
      let root = roots.get(dom);
      if (!root) {
        root = createRoot(dom);
        roots.set(dom, root);
      }
      root.render(app);
      return root;
    },
  );
  const hydrate = jest.fn(async (app, dom, info) => {
    const root = hydrateRoot(dom, app, info.rootOptions);
    roots.set(dom, root);
    return root;
  });
  let html = '';
  const renderStream = jest.fn(async (app, info): Promise<BridgeSSRResult> => {
    html = renderToString(app, { identifierPrefix: info.identifierPrefix });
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
  });
  const provider = createBridgeComponent({
    rootComponent: App,
    render,
    hydrate,
  })();
  const req: BridgeSSRRequest = {
    instanceId: 'inventory-1',
    identifierPrefix: 'inventory-1-',
    url: 'http://localhost/inventory',
    basename: '/inventory',
    props: { label: 'Stock', url: '/business-url' },
    signal: new AbortController().signal,
  };
  const serverProvider = createServerBridgeComponent({
    rootComponent: App,
    renderStream,
  })();
  const result = await serverProvider.renderStream!(req);
  if (!('messages' in result)) throw Error('Expected normalized Node messages');
  const reader = result.messages.getReader();
  while (!(await reader.read()).done) {}
  reader.releaseLock();
  const dom = document.createElement('div');
  dom.innerHTML = html;
  document.body.appendChild(dom);
  const serverButton = dom.firstChild;
  const recover = jest.fn();
  const hydrationInfo = {
    dom,
    basename: '/inventory',
    label: 'Stock',
    snapshot: { router: true },
    updates: {},
    url: '/business-url',
    rootOptions: {
      identifierPrefix: req.identifierPrefix,
      onRecoverableError: recover,
    },
  };
  await act(async () => provider.hydrate!(hydrationInfo as any));
  expect(dom.firstChild).toBe(serverButton);
  expect(provider.renderStream).toBeUndefined();
  expect(hydrate.mock.calls[0][2]).toEqual({
    ...hydrationInfo,
    rootComponent: App,
  });
  expect(
    observedProps.every(
      (props) =>
        !('snapshot' in props) &&
        !('updates' in props) &&
        !('rootOptions' in props),
    ),
  ).toBe(true);
  expect(observedProps.every((props) => props.url === '/business-url')).toBe(
    true,
  );
  fireEvent.click(dom.querySelector('button')!);
  expect(dom.textContent).toBe('Stock from plugin: 1');
  const updateInfo = { dom, basename: '/inventory', label: 'Available' };
  await act(async () => provider.render(updateInfo));
  expect(render.mock.calls[0][2]).toEqual({
    ...updateInfo,
    rootComponent: App,
  });
  expect(dom.firstChild).toBe(serverButton);
  expect(dom.textContent).toBe('Available from plugin: 1');
  expect(recover).not.toHaveBeenCalled();
  await act(async () => provider.destroy({ dom, moduleName: 'inventory/App' }));
  expect(dom.innerHTML).toBe('');
});

it('continues calling the custom renderer on every render and forwards its context', async () => {
  const root = { render: jest.fn(), unmount: jest.fn() };
  const render = jest.fn(() => root);
  const provider = createBridgeComponent({
    rootComponent: () => <div />,
    render,
  })();
  const dom = document.createElement('div');
  const first = { dom, value: 1 };
  const second = { dom, value: 2 };
  await provider.render(first);
  await provider.render(second);
  expect(render.mock.calls).toHaveLength(2);
  expect(render).toHaveBeenNthCalledWith(1, expect.anything(), dom, {
    ...first,
    rootComponent: expect.any(Function),
  });
  expect(render).toHaveBeenNthCalledWith(2, expect.anything(), dom, {
    ...second,
    rootComponent: expect.any(Function),
  });
  expect(root.render).not.toHaveBeenCalled();
  provider.destroy({ dom, moduleName: 'inventory/App' });
  expect(root.unmount).toHaveBeenCalledTimes(1);
});

describe('server provider stream normalization', () => {
  it('never evaluates react-dom/client when loading the server entry', () => {
    jest.isolateModules(() => {
      jest.doMock('react-dom/client', () => {
        throw new Error('The Node provider imported react-dom/client');
      });
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const serverEntry = require('../src/server');
      expect(typeof serverEntry.createBridgeComponent).toBe('function');
    });
  });

  it('renders the supplied root as a real stream without a DOM and retains the framework protocol', async () => {
    let release!: () => void;
    let ready = false;
    const pending = new Promise<void>((resolve) => {
      release = () => {
        ready = true;
        resolve();
      };
    });
    const Detail = () => {
      if (!ready) throw pending;
      return <button>late inventory</button>;
    };
    const RootComp = ({
      title,
      injected,
    }: {
      title: string;
      injected?: string;
    }) => (
      <main>
        <h1 id={React.useId()}>{title + injected}</h1>
        <Suspense fallback={<p>loading inventory</p>}>
          <Detail />
        </Suspense>
      </main>
    );
    const before = jest.fn(() => ({
      extraProps: { injected: ' from plugin' },
    }));
    const after = jest.fn();
    federationRuntime.instance = {
      bridgeHook: {
        lifecycle: {
          beforeBridgeRender: { emit: before },
          afterBridgeRender: { emit: after },
        },
      },
    } as any;

    const snapshot = pending.then(() => ({ loaderData: 'complete' }));
    const renderStream = jest.fn(
      async (app, info): Promise<BridgeSSRResult> => {
        const output = new PassThrough();
        const react = renderToPipeableStream(app, {
          identifierPrefix: info.identifierPrefix,
          onShellReady() {
            react.pipe(output);
          },
        });
        return {
          stream: Readable.toWeb(output) as ReadableStream<Uint8Array>,
          snapshot,
          abort: react.abort,
          stylesheets: ['/inventory.css'],
        };
      },
    );
    const provider = createServerBridgeComponent({
      rootComponent: RootComp,
      renderStream,
    })();
    const info = request({ title: 'Stock' });
    const result = (await provider.renderStream!(
      info,
    )) as BridgeSSRMessageResult;
    expect(result.protocol).toBe('module-federation/bridge-ssr/producer/v1');
    expect(renderStream.mock.calls[0][1]).toEqual({
      ...info,
      rootComponent: RootComp,
    });
    expect(before).toHaveBeenCalledWith(
      info,
      expect.objectContaining({ side: 'producer' }),
    );
    expect(after.mock.calls[0][1].context).toBe(before.mock.calls[0][1]);

    const reader = result.messages.getReader();
    const first = (await reader.read()).value!;
    expect(first.type).toBe('html');
    const shell = first.type === 'html' ? first.html : '';
    expect(shell).toContain('Stock from plugin');
    expect(shell).toContain('inventory-1-');
    expect(shell).toContain('loading inventory');
    expect(shell).not.toContain('late inventory');
    expect(ready).toBe(false);

    release();
    let rest = '';
    let restored: unknown;
    for (
      let frame = await reader.read();
      !frame.done;
      frame = await reader.read()
    ) {
      if (frame.value.type === 'html') rest += frame.value.html;
      if (frame.value.type === 'data') restored = frame.value.snapshot;
    }
    expect(rest).toContain('late inventory');
    expect(restored).toEqual({ loaderData: 'complete' });
  });

  it('does not advertise stream support for an existing CSR provider', () => {
    const provider = createServerBridgeComponent({
      rootComponent: () => <div />,
    })();
    expect('renderStream' in provider).toBe(false);
  });

  it('does not start rendering an already cancelled request', async () => {
    const renderStream = jest.fn();
    const provider = createServerBridgeComponent({
      rootComponent: () => <div />,
      renderStream,
    })();
    const controller = new AbortController();
    const reason = new Error('host disconnected');
    controller.abort(reason);
    await expect(
      provider.renderStream!({ ...request(), signal: controller.signal }),
    ).rejects.toBe(reason);
    expect(renderStream).not.toHaveBeenCalled();
  });

  it('propagates a renderer failure without a completion event', async () => {
    const after = jest.fn();
    federationRuntime.instance = {
      bridgeHook: { lifecycle: { afterBridgeRender: { emit: after } } },
    } as any;
    const error = new Error('loader failed');
    const provider = createServerBridgeComponent({
      rootComponent: () => <div />,
      renderStream: async () => {
        throw error;
      },
    })();
    await expect(provider.renderStream!(request())).rejects.toBe(error);
    expect(after).not.toHaveBeenCalled();
  });
});
