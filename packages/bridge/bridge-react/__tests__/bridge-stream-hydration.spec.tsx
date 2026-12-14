import React, { Suspense } from 'react';
import { PassThrough, Readable } from 'node:stream';
import { act, fireEvent, render as rtlRender } from '@testing-library/react';
import { hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { RemoteAppWrapper } from '../src/remote/RemoteAppWrapper';
import { createBridgeComponent } from '../src/v18';
import { createBridgeComponent as createServerBridgeComponent } from '../src/server';
import { RemoteAppWrapper as ServerRemoteAppWrapper } from '../src/remote/RemoteAppWrapper.server';
import { normalizeBridgeSSR } from '../src/ssr-stream/producer.server';
import { bridgeStreamBootstrap } from '../src/ssr-stream/bootstrap';
import type { BridgeStreamBrowserRuntime } from '../src/ssr-stream/protocol';
import type { BridgeProviderInstance, BridgeSSRRequest } from '../src/types';
import { tick } from './helpers';

const { renderToPipeableStream } = jest.requireActual<
  typeof import('react-dom/server')
>('react-dom/server.node');

const roots: Root[] = [];
afterEach(async () => {
  await act(async () => {
    roots.splice(0).forEach((root) => root.unmount());
    await tick();
  });
  window.dispatchEvent(new Event('pagehide'));
  delete window.__MF_BRIDGE_SSR__;
  document.body.innerHTML = '';
});

class Boundary extends React.Component<
  React.PropsWithChildren,
  { error: Error | null }
> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    return this.state.error ? (
      <p role="alert">{this.state.error.message}</p>
    ) : (
      this.props.children
    );
  }
}

async function setup(
  id = 'remote-a',
  hydrationFailure?: Error,
  observeUpdates: boolean | 'cancel-on-abort' = false,
) {
  const Counter = ({ title }: { title: string }) => {
    const [count, setCount] = React.useState(0);
    return (
      <button onClick={() => setCount(count + 1)}>
        {title}: {count}
      </button>
    );
  };
  let html = '';
  const makeProvider = createBridgeComponent({ rootComponent: Counter });
  const makeServerProvider = createServerBridgeComponent({
    rootComponent: Counter,
    renderStream: async (element) => {
      html = renderToString(element);
      return {
        stream: new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(html));
            controller.close();
          },
        }),
        snapshot: Promise.resolve({ loaderData: { value: 'restored' } }),
        abort() {},
      };
    },
  });
  const server = makeServerProvider();
  const rendered = await server.renderStream!({
    instanceId: id,
    identifierPrefix: `${id}-`,
    url: 'https://host.example/inventory',
    basename: '/inventory',
    props: { title: 'initial' },
    signal: new AbortController().signal,
  } as BridgeSSRRequest);
  if ('messages' in rendered) {
    const reader = rendered.messages.getReader();
    while (!(await reader.read()).done) {}
    reader.releaseLock();
  }
  const hydrate = jest.fn();
  const render = jest.fn();
  const destroy = jest.fn();
  const updateErrors = jest.fn();
  const factory = jest.fn((): BridgeProviderInstance => {
    const provider = makeProvider();
    return {
      ...provider,
      async hydrate(info) {
        hydrate(info);
        if (hydrationFailure) throw hydrationFailure;
        if (observeUpdates && info.updates) {
          const reader = info.updates.getReader();
          if (observeUpdates === 'cancel-on-abort') {
            info.signal?.addEventListener(
              'abort',
              () => {
                void reader.cancel(info.signal?.reason).catch(() => {});
              },
              { once: true },
            );
          }
          void reader
            .read()
            .catch((error) => {
              updateErrors(error);
              info.rootOptions?.onRecoverableError?.(error, undefined);
            })
            .finally(() => reader.releaseLock());
        }
        await provider.hydrate!(info);
      },
      async render(info) {
        render(info);
        await provider.render(info);
      },
      destroy(info) {
        destroy(info);
        provider.destroy(info);
      },
    };
  });
  const view = (title: string, serverProvider?: BridgeProviderInstance) => {
    const Wrapper = serverProvider ? ServerRemoteAppWrapper : RemoteAppWrapper;
    return (
      <Boundary>
        <Wrapper
          moduleName="shop/App"
          ssrInstanceId={id}
          ssrProvider={serverProvider}
          providerInfo={factory}
          routing={{ basename: '/inventory' }}
          remoteProps={{ title }}
          loading={<p>loading</p>}
        />
      </Boundary>
    );
  };
  const host = document.createElement('div');
  document.body.appendChild(host);
  host.innerHTML = renderToString(view('initial', server));
  bridgeStreamBootstrap({ timeoutMs: 1000 });
  const runtime = window.__MF_BRIDGE_SSR__ as BridgeStreamBrowserRuntime;
  const sendHTML = () => {
    runtime.accept(id, {
      type: 'meta',
      identifierPrefix: `${id}-`,
      hydration: 'progressive',
    });
    runtime.accept(id, { type: 'html', html });
    runtime.accept(id, {
      type: 'ready',
      snapshot: { loaderData: { value: 'restored' } },
    });
  };
  const mount = async () => {
    let root!: Root;
    await act(async () => {
      root = hydrateRoot(host, view('initial'));
      roots.push(root);
      await tick();
    });
    return root;
  };
  return {
    id,
    host,
    runtime,
    factory,
    hydrate,
    render,
    destroy,
    updateErrors,
    view,
    sendHTML,
    mount,
  };
}

it('reuses streamed DOM, one provider and the hydrated root across interaction and props updates', async () => {
  const live = await setup();
  live.sendHTML();
  const button = live.host.querySelector('button')!;
  const root = await live.mount();
  expect(live.host.querySelector('button')).toBe(button);
  expect(live.factory).toHaveBeenCalledTimes(1);
  expect(live.hydrate).toHaveBeenCalledTimes(1);
  expect(live.hydrate.mock.calls[0][0].snapshot).toEqual({
    loaderData: { value: 'restored' },
  });
  expect(live.render).not.toHaveBeenCalled();
  fireEvent.click(button);
  expect(button.textContent).toBe('initial: 1');
  await act(async () => {
    root.render(live.view('updated'));
    await tick();
  });
  expect(live.host.querySelector('button')).toBe(button);
  expect(button.textContent).toBe('updated: 1');
  expect(live.factory).toHaveBeenCalledTimes(1);
  expect(live.hydrate).toHaveBeenCalledTimes(1);
  live.runtime.accept(live.id, { type: 'done' });
  await act(async () => {
    root.unmount();
    roots.splice(roots.indexOf(root), 1);
    await tick();
  });
  expect(live.destroy).toHaveBeenCalledTimes(1);
  expect(live.host.querySelector('button')).toBeNull();
});

it('waits for late metadata after Host hydration instead of starting a CSR root', async () => {
  const live = await setup();
  await live.mount();
  expect(live.factory).toHaveBeenCalledTimes(1);
  expect(live.hydrate).not.toHaveBeenCalled();
  expect(live.render).not.toHaveBeenCalled();
  expect(live.host.textContent).toBe('loading');
  let button!: HTMLButtonElement;
  await act(async () => {
    live.sendHTML();
    button = live.host.querySelector('button')!;
    await tick();
  });
  expect(live.host.querySelector('button')).toBe(button);
  expect(live.hydrate).toHaveBeenCalledTimes(1);
  fireEvent.click(button);
  expect(button.textContent).toBe('initial: 1');
  live.runtime.accept(live.id, { type: 'done' });
});

it('does not hydrate or insert late output after unmounting a pending session', async () => {
  const live = await setup();
  const root = await live.mount();
  await act(async () => {
    root.unmount();
    roots.splice(roots.indexOf(root), 1);
    await tick();
  });
  live.sendHTML();
  live.runtime.accept(live.id, { type: 'done' });
  await tick();
  expect(live.hydrate).not.toHaveBeenCalled();
  expect(live.render).not.toHaveBeenCalled();
  expect(live.destroy).toHaveBeenCalledTimes(1);
  expect(live.host.innerHTML).toBe('');
});

it('falls back in-place to CSR when the claimed provider rejects hydration, and escalates to document recovery when CSR fallback is disabled or also fails', async () => {
  const failure = new Error('Cannot restore the remote loader snapshot');
  const live = await setup('failed-remote', failure);
  const fallback = jest
    .spyOn(live.runtime, 'fallback')
    .mockImplementation(() => {});
  const consoleWarn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  const onSSRFallback = jest.fn();
  try {
    live.sendHTML();
    await act(async () => {
      const root = hydrateRoot(
        live.host,
        <Boundary>
          <RemoteAppWrapper
            moduleName="shop/App"
            ssrInstanceId={live.id}
            providerInfo={live.factory}
            onSSRFallback={onSSRFallback}
            routing={{ basename: '/inventory' }}
            remoteProps={{ title: 'initial' }}
            loading={<p>loading</p>}
          />
        </Boundary>,
      );
      roots.push(root);
      await tick();
      await tick();
    });
    expect(fallback).not.toHaveBeenCalled();
    expect(live.host.querySelector('[role="alert"]')).toBeNull();
    expect(live.hydrate).toHaveBeenCalledTimes(1);
    expect(live.destroy).toHaveBeenCalledTimes(1);
    expect(live.render).toHaveBeenCalledTimes(1);
    expect(onSSRFallback).toHaveBeenCalledWith({
      moduleName: 'shop/App',
      error: failure,
      mode: 'bridge',
    });
    expect(
      live.host
        .querySelector(`#${live.id}`)
        ?.hasAttribute('data-mf-bridge-ssr'),
    ).toBe(false);
    const button = live.host.querySelector('button')!;
    expect(button.textContent).toBe('initial: 0');
    fireEvent.click(button);
    expect(button.textContent).toBe('initial: 1');
    expect(consoleWarn.mock.calls.flat().join(' ')).toContain(
      "Bridge 'shop/App' SSR failed; falling back to CSR.",
    );
  } finally {
    consoleWarn.mockRestore();
    fallback.mockRestore();
  }
});

it('requests document recovery when ssrFallback="error" and the claimed provider rejects hydration', async () => {
  const failure = new Error('Cannot restore the remote loader snapshot');
  const live = await setup('failed-remote-error-mode', failure);
  const fallback = jest
    .spyOn(live.runtime, 'fallback')
    .mockImplementation(() => {});
  const consoleError = jest
    .spyOn(console, 'error')
    .mockImplementation(() => {});
  try {
    live.host
      .querySelector(`#${live.id}`)!
      .removeAttribute('data-mf-bridge-csr-fallback');
    live.sendHTML();
    await act(async () => {
      const root = hydrateRoot(
        live.host,
        <Boundary>
          <RemoteAppWrapper
            moduleName="shop/App"
            ssrInstanceId={live.id}
            providerInfo={live.factory}
            ssrFallback="error"
            routing={{ basename: '/inventory' }}
            remoteProps={{ title: 'initial' }}
            loading={<p>loading</p>}
          />
        </Boundary>,
      );
      roots.push(root);
      await tick();
    });
    expect(fallback).toHaveBeenCalledTimes(1);
    expect(fallback).toHaveBeenCalledWith(failure);
    expect(live.host.querySelector('[role="alert"]')?.textContent).toBe(
      failure.message,
    );
    expect(live.hydrate).toHaveBeenCalledTimes(1);
    expect(live.render).not.toHaveBeenCalled();
    expect(live.destroy).toHaveBeenCalledTimes(1);
    expect(consoleError.mock.calls.flat().join(' ')).toContain(failure.message);
  } finally {
    consoleError.mockRestore();
    fallback.mockRestore();
  }
});

it('escalates to document recovery once when CSR fallback itself fails on a non-fallback Bridge SSR mount', async () => {
  const failure = new Error('Hydration crashed');
  const csrFailure = new Error('CSR render also failed');
  const live = await setup('failed-both-ssr-csr', failure);
  const fallback = jest
    .spyOn(live.runtime, 'fallback')
    .mockImplementation(() => {});
  const consoleWarn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  const consoleError = jest
    .spyOn(console, 'error')
    .mockImplementation(() => {});
  const loadProvider = jest
    .fn()
    .mockResolvedValueOnce(live.factory)
    .mockRejectedValueOnce(csrFailure);
  try {
    live.sendHTML();
    await act(async () => {
      const root = hydrateRoot(
        live.host,
        <Boundary>
          <RemoteAppWrapper
            moduleName="shop/App"
            ssrInstanceId={live.id}
            loadProvider={loadProvider}
            routing={{ basename: '/inventory' }}
            remoteProps={{ title: 'initial' }}
            loading={<p>loading</p>}
          />
        </Boundary>,
      );
      roots.push(root);
      await tick();
      await tick();
    });
    expect(loadProvider).toHaveBeenCalledTimes(2);
    expect(fallback).toHaveBeenCalledTimes(1);
    expect(fallback).toHaveBeenCalledWith(csrFailure);
    expect(live.host.querySelector('[role="alert"]')?.textContent).toBe(
      csrFailure.message,
    );
  } finally {
    consoleError.mockRestore();
    consoleWarn.mockRestore();
    fallback.mockRestore();
  }
});

it('does not recover the document when releasing a mounted session rejects a pending hydration update', async () => {
  const live = await setup('unmounted-stream', undefined, true);
  const fallback = jest
    .spyOn(live.runtime, 'fallback')
    .mockImplementation(() => {});
  try {
    live.sendHTML();
    const root = await live.mount();
    expect(live.hydrate).toHaveBeenCalledTimes(1);
    expect(live.updateErrors).not.toHaveBeenCalled();
    await act(async () => {
      root.unmount();
      roots.splice(roots.indexOf(root), 1);
      await tick();
    });
    expect(live.updateErrors).toHaveBeenCalledTimes(1);
    expect(live.updateErrors).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Bridge instance unmounted' }),
    );
    expect(live.destroy).toHaveBeenCalledTimes(1);
    expect(fallback).not.toHaveBeenCalled();
    expect(live.host.innerHTML).toBe('');
  } finally {
    fallback.mockRestore();
  }
});

it('releases transport ownership before producer abort listeners cancel pending data readers', async () => {
  const previousURL = window.location.href;
  window.history.replaceState(null, '', '/?csr=1');
  try {
    const live = await setup('abort-reader', undefined, 'cancel-on-abort');
    live.sendHTML();
    const root = await live.mount();
    const done = live.runtime.get(live.id)!.done;
    expect(live.hydrate).toHaveBeenCalledTimes(1);
    expect(document.querySelector('#mf-bridge-fatal-error')).toBeNull();
    await act(async () => {
      root.unmount();
      roots.splice(roots.indexOf(root), 1);
      await tick();
    });
    expect(document.querySelector('#mf-bridge-fatal-error')).toBeNull();
    await expect(done).rejects.toThrow('Bridge instance unmounted');
    expect(live.destroy).toHaveBeenCalledTimes(1);
    expect(live.host.innerHTML).toBe('');
  } finally {
    window.history.replaceState(null, '', previousURL);
  }
});

it.each(['before-ready', 'after-ready'] as const)(
  'recovers a Bridge SSR stream error (%s) in-place via CSR without calling runtime.fallback (with and without hasFallback)',
  async (phase) => {
    const live = await setup(`csr-recover-${phase}`);
    const fallbackSpy = jest
      .spyOn(live.runtime, 'fallback')
      .mockImplementation(() => {});
    const consoleWarn = jest
      .spyOn(console, 'warn')
      .mockImplementation(() => {});
    const consoleError = jest
      .spyOn(console, 'error')
      .mockImplementation(() => {});
    const onSSRFallback = jest.fn();
    try {
      if (phase === 'before-ready') {
        live.runtime.accept(live.id, {
          type: 'error',
          message: 'Sidebar unavailable',
          status: 500,
        });
      } else {
        live.sendHTML();
      }
      await act(async () => {
        const root = hydrateRoot(
          live.host,
          <Boundary>
            <RemoteAppWrapper
              moduleName="shop/App"
              ssrInstanceId={live.id}
              providerInfo={live.factory}
              onSSRFallback={onSSRFallback}
              routing={{ basename: '/inventory' }}
              remoteProps={{ title: 'initial' }}
              loading={<p>loading</p>}
            />
          </Boundary>,
        );
        roots.push(root);
        await tick();
        await tick();
      });
      if (phase === 'after-ready') {
        expect(live.hydrate).toHaveBeenCalledTimes(1);
        expect(live.render).not.toHaveBeenCalled();
        await act(async () => {
          live.runtime.accept(live.id, {
            type: 'error',
            message: 'Sidebar stream failed after ready',
            status: 500,
          });
          await tick();
          await tick();
        });
        expect(live.destroy).toHaveBeenCalledTimes(1);
      }
      expect(fallbackSpy).not.toHaveBeenCalled();
      expect(live.host.querySelector('[role="alert"]')).toBeNull();
      expect(live.render).toHaveBeenCalledTimes(1);
      expect(onSSRFallback).toHaveBeenCalledTimes(1);
      expect(onSSRFallback.mock.calls[0][0]).toMatchObject({
        moduleName: 'shop/App',
        mode: 'bridge',
      });
      expect(
        live.host
          .querySelector(`#${live.id}`)
          ?.hasAttribute('data-mf-bridge-ssr'),
      ).toBe(false);
      const button = live.host.querySelector('button')!;
      expect(button.textContent).toBe('initial: 0');
      fireEvent.click(button);
      expect(button.textContent).toBe('initial: 1');
      // Must not trigger React double-createRoot warning when recovering after hydration.
      expect(consoleError).not.toHaveBeenCalled();
    } finally {
      consoleError.mockRestore();
      consoleWarn.mockRestore();
      fallbackSpy.mockRestore();
    }
  },
);

it.each(['before-ready', 'after-ready'] as const)(
  'isolates a fallback-owned RemoteAppWrapper SSR failure (%s) locally without calling runtime.fallback when ssrFallback="error"',
  async (phase) => {
    const live = await setup(`local-${phase}`);
    const fallbackSpy = jest
      .spyOn(live.runtime, 'fallback')
      .mockImplementation(() => {});
    const consoleError = jest
      .spyOn(console, 'error')
      .mockImplementation(() => {});
    try {
      const viewWithFallback = () => (
        <Boundary>
          <RemoteAppWrapper
            moduleName="shop/App"
            ssrInstanceId={live.id}
            providerInfo={live.factory}
            hasFallback
            ssrFallback="error"
            routing={{ basename: '/inventory' }}
            remoteProps={{ title: 'initial' }}
            loading={<p>loading</p>}
          />
        </Boundary>
      );
      const container = live.host.querySelector(`#${live.id}`)!;
      container.setAttribute('data-mf-bridge-fallback', '');
      container.removeAttribute('data-mf-bridge-csr-fallback');
      if (phase === 'before-ready') {
        live.runtime.accept(live.id, {
          type: 'error',
          message: 'Sidebar unavailable',
          status: 500,
        });
      } else {
        live.sendHTML();
      }
      await act(async () => {
        const root = hydrateRoot(live.host, viewWithFallback());
        roots.push(root);
        await tick();
      });
      if (phase === 'after-ready') {
        await act(async () => {
          live.runtime.accept(live.id, {
            type: 'error',
            message: 'Sidebar stream failed after ready',
            status: 500,
          });
          await tick();
        });
      }
      expect(fallbackSpy).not.toHaveBeenCalled();
      expect(live.render).not.toHaveBeenCalled();
      expect(live.host.querySelector('[role="alert"]')?.textContent).toContain(
        phase === 'before-ready'
          ? 'Sidebar unavailable'
          : 'Sidebar stream failed after ready',
      );
    } finally {
      consoleError.mockRestore();
      fallbackSpy.mockRestore();
    }
  },
);

it('does not fall back to CSR for HTTP 409 conflict frames in Bridge SSR', async () => {
  const live = await setup('bridge-conflict-409');
  const fallbackSpy = jest
    .spyOn(live.runtime, 'fallback')
    .mockImplementation(() => {});
  const consoleError = jest
    .spyOn(console, 'error')
    .mockImplementation(() => {});
  const onSSRFallback = jest.fn();
  try {
    live.runtime.accept(live.id, {
      type: 'error',
      message: 'Version conflict',
      status: 409,
    });
    await act(async () => {
      const root = hydrateRoot(
        live.host,
        <Boundary>
          <RemoteAppWrapper
            moduleName="shop/App"
            ssrInstanceId={live.id}
            providerInfo={live.factory}
            hasFallback
            onSSRFallback={onSSRFallback}
            routing={{ basename: '/inventory' }}
            remoteProps={{ title: 'initial' }}
            loading={<p>loading</p>}
          />
        </Boundary>,
      );
      roots.push(root);
      await tick();
      await tick();
    });
    expect(onSSRFallback).not.toHaveBeenCalled();
    expect(fallbackSpy).not.toHaveBeenCalled();
    expect(live.render).not.toHaveBeenCalled();
    expect(live.host.querySelector('[role="alert"]')?.textContent).toContain(
      'Version conflict',
    );
  } finally {
    consoleError.mockRestore();
    fallbackSpy.mockRestore();
  }
});

it('does not instantiate or destroy an orphan SSR provider when session.done rejects while async loadProvider is pending', async () => {
  const live = await setup('bridge-async-load-race');
  const fallbackSpy = jest
    .spyOn(live.runtime, 'fallback')
    .mockImplementation(() => {});
  const consoleWarn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  let resolveInitialLoad!: (factory: () => BridgeProviderInstance) => void;
  let loadCalls = 0;
  const loadProvider = jest.fn(() => {
    loadCalls++;
    if (loadCalls === 1) {
      return new Promise<() => BridgeProviderInstance>((resolve) => {
        resolveInitialLoad = resolve;
      });
    }
    return Promise.resolve(live.factory);
  });
  try {
    await act(async () => {
      const root = hydrateRoot(
        live.host,
        <Boundary>
          <RemoteAppWrapper
            moduleName="shop/App"
            ssrInstanceId={live.id}
            loadProvider={loadProvider}
            routing={{ basename: '/inventory' }}
            remoteProps={{ title: 'initial' }}
            loading={<p>loading</p>}
          />
        </Boundary>,
      );
      roots.push(root);
      await tick();
    });
    expect(loadProvider).toHaveBeenCalledTimes(1);
    expect(live.factory).not.toHaveBeenCalled();

    // Server error frame arrives while initial async loadProvider() is still pending.
    await act(async () => {
      live.runtime.accept(live.id, {
        type: 'error',
        message: 'Stream failed during loadProvider',
        status: 500,
      });
      await tick();
    });

    // Resolve the now-abandoned initial loadProvider(): it must exit without
    // instantiating or destroying an unused SSR provider, then CSR fallback runs once.
    await act(async () => {
      resolveInitialLoad(live.factory);
      await tick();
      await tick();
    });

    expect(fallbackSpy).not.toHaveBeenCalled();
    expect(live.hydrate).not.toHaveBeenCalled();
    expect(live.destroy).not.toHaveBeenCalled();
    expect(live.factory).toHaveBeenCalledTimes(1);
    expect(live.render).toHaveBeenCalledTimes(1);
    expect(live.host.querySelector('button')?.textContent).toBe('initial: 0');
  } finally {
    resolveInitialLoad?.(live.factory);
    consoleWarn.mockRestore();
    fallbackSpy.mockRestore();
  }
});

it('skips redundant provider.render() after SSR hydration when Host re-renders with shallowly equal remoteProps and routing', async () => {
  const hydrateSpy = jest.fn(async () => {});
  const renderSpy = jest.fn(async () => {});
  const destroySpy = jest.fn(async () => {});
  const providerFactory = () => ({
    hydrate: hydrateSpy,
    render: renderSpy,
    destroy: destroySpy,
  });

  const instanceId = 'mf-bridge-shallow-test';
  const hostRoot = document.createElement('div');
  document.body.appendChild(hostRoot);

  bridgeStreamBootstrap({ timeoutMs: 5000 });
  const runtime = window.__MF_BRIDGE_SSR__ as BridgeStreamBrowserRuntime;
  runtime.accept(instanceId, {
    type: 'meta',
    mode: 'rsc',
    identifierPrefix: 'mf-shallow-',
    hydration: 'progressive',
  });
  runtime.accept(instanceId, {
    type: 'html',
    html: '<div>ssr</div>',
  });
  runtime.accept(instanceId, {
    type: 'ready',
    snapshot: { shellMarker: 'm1' },
  });
  runtime.accept(instanceId, { type: 'done' });

  const { rerender, unmount } = rtlRender(
    <RemoteAppWrapper
      moduleName="catalog/List"
      providerInfo={providerFactory}
      ssrInstanceId={instanceId}
      remoteProps={{ category: 'all', delayMs: 0, showSeams: true }}
      routing={{
        basename: undefined,
        memoryRoute: undefined,
        navigation: undefined,
      }}
    />,
    { container: hostRoot },
  );

  await act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });
  expect(hydrateSpy).toHaveBeenCalledTimes(1);
  expect(renderSpy).toHaveBeenCalledTimes(0);

  rerender(
    <RemoteAppWrapper
      moduleName="catalog/List"
      providerInfo={providerFactory}
      ssrInstanceId={instanceId}
      remoteProps={{ category: 'all', delayMs: 0, showSeams: true }}
      routing={{
        basename: undefined,
        memoryRoute: undefined,
        navigation: undefined,
      }}
    />,
  );

  await act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });
  expect(renderSpy).toHaveBeenCalledTimes(0);

  rerender(
    <RemoteAppWrapper
      moduleName="catalog/List"
      providerInfo={providerFactory}
      ssrInstanceId={instanceId}
      remoteProps={{ category: 'sports', delayMs: 0, showSeams: true }}
      routing={{
        basename: undefined,
        memoryRoute: undefined,
        navigation: undefined,
      }}
    />,
  );

  await act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });
  expect(renderSpy).toHaveBeenCalledTimes(1);
  unmount();
});

it('preserves application scripts through progressive hydration and executes them once alongside React completion scripts', async () => {
  const globals = window as typeof window & {
    initialScriptRuns?: number;
    lateScriptRuns?: number;
  };
  const container = document.createElement('div');
  container.id = 'script-app';
  document.body.appendChild(container);
  bridgeStreamBootstrap({ timeoutMs: 1000 });
  const runtime = window.__MF_BRIDGE_SSR__ as BridgeStreamBrowserRuntime;
  runtime.accept('script-app', {
    type: 'meta',
    identifierPrefix: 'script-',
    hydration: 'progressive',
  });

  let release!: () => void;
  let resolved = false;
  const pending = new Promise<void>((resolve) => {
    release = () => {
      resolved = true;
      resolve();
    };
  });
  function Detail() {
    const [count, setCount] = React.useState(0);
    if (!resolved) throw pending;
    return (
      <>
        <script
          id="late-script"
          dangerouslySetInnerHTML={{
            __html: 'window.lateScriptRuns=(window.lateScriptRuns||0)+1',
          }}
        />
        <button onClick={() => setCount(count + 1)}>Count: {count}</button>
      </>
    );
  }
  const App = () => (
    <>
      <script
        id="initial-script"
        dangerouslySetInnerHTML={{
          __html: 'window.initialScriptRuns=(window.initialScriptRuns||0)+1',
        }}
      />
      <main>
        <Suspense fallback={<p>Waiting for detail</p>}>
          <Detail />
        </Suspense>
        <template id="script-shell" />
      </main>
    </>
  );
  const raw = new PassThrough();
  const errors: unknown[] = [];
  const server = renderToPipeableStream(<App />, {
    identifierPrefix: 'script-',
    onShellReady() {
      server.pipe(raw);
    },
    onError(error) {
      errors.push(error);
    },
  });
  const result = await normalizeBridgeSSR(
    {
      stream: Readable.toWeb(raw) as ReadableStream<Uint8Array>,
      snapshot: pending.then(() => ({ complete: true })),
      hydration: {
        snapshot: Promise.resolve({ pending: ['detail'] }),
        updates: new ReadableStream({
          start(controller) {
            controller.close();
          },
        }),
        shellMarker: 'script-shell',
      },
      abort: server.abort,
    },
    {
      instanceId: 'script-app',
      identifierPrefix: 'script-',
      url: 'https://host.example/inventory',
      props: {},
      signal: new AbortController().signal,
    },
  );
  const consume = (async () => {
    const reader = result.messages.getReader();
    try {
      while (true) {
        const next = await reader.read();
        if (next.done) return;
        runtime.accept('script-app', next.value);
      }
    } finally {
      reader.releaseLock();
    }
  })();
  let root: Root | undefined;
  try {
    await runtime.get('script-app')!.ready;
    const main = container.querySelector('main');
    const initialScript = container.querySelector('#initial-script');
    expect(globals.initialScriptRuns).toBe(1);
    const onRecoverableError = jest.fn();
    await act(async () => {
      root = hydrateRoot(container, <App />, {
        identifierPrefix: 'script-',
        onRecoverableError,
      });
      await tick();
    });
    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(initialScript).not.toBeNull();
    expect(container.querySelector('#initial-script')).toBe(initialScript);
    expect(container.querySelector('main')).toBe(main);
    expect(container.textContent).toContain('Waiting for detail');
    expect(globals.initialScriptRuns).toBe(1);

    await act(async () => {
      release();
      await consume;
      await runtime.get('script-app')!.done;
      await tick();
    });
    expect(errors).toEqual([]);
    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(container.querySelector('main')).toBe(main);
    expect(container.querySelectorAll('script')).toHaveLength(2);
    expect(container.querySelector('#late-script')).not.toBeNull();
    expect(container.querySelector('[data-mf-react-transport]')).toBeNull();
    expect(globals.initialScriptRuns).toBe(1);
    expect(globals.lateScriptRuns).toBe(1);
    const button = container.querySelector('button')!;
    fireEvent.click(button);
    expect(button.textContent).toBe('Count: 1');
    expect(globals.initialScriptRuns).toBe(1);
    expect(globals.lateScriptRuns).toBe(1);
  } finally {
    release();
    result.abort();
    await consume.catch(() => {});
    await act(async () => {
      root?.unmount();
      await tick();
    });
    delete globals.initialScriptRuns;
    delete globals.lateScriptRuns;
  }
});
