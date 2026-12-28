import React, { StrictMode } from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import {
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams,
} from 'react-router-dom';
import {
  BridgeRouterProvider,
  createBridgeComponent,
  createReactRemote,
  ReactRemote,
} from '../src';
import { useBridgeRouter } from '../src/provider/context';
import { federationRuntime } from '../src/provider/plugin';
import { registerBridgeServiceIngress } from '../src/service/config';
import { serviceApp } from '../src/service/service-app';
import type { BridgeNavigation } from '../src/types';
import { createContainer, getHtml, remoteRuntime } from './helpers';

function consumer(provider: any, navigation?: BridgeNavigation) {
  const runtime = remoteRuntime({ default: provider }, 'bridge');
  const Remote = createReactRemote({
    remote: runtime.remote,
    instance: runtime.instance,
    navigation,
    fallback: ({ error, retry }) => (
      <button onClick={retry}>{error.message}</button>
    ),
  });
  return { Remote, runtime };
}

describe('@module-federation/react Bridge renderer', () => {
  it('retains the Root and business props while routing controls update', async () => {
    let channel: BridgeNavigation | undefined;
    const navigation = {
      getLocation: () => '/app',
      subscribe: () => () => {},
      navigate: rs.fn(),
    };
    const businessNavigation = { screen: 'details' };
    function App(props: any) {
      channel = useBridgeRouter()?.navigation;
      const [count, setCount] = React.useState(0);
      return (
        <button onClick={() => setCount(count + 1)}>
          {props.label}:{count}:{props.navigation.screen}
        </button>
      );
    }
    const provider = rs.fn(createBridgeComponent({ rootComponent: App }));
    const { Remote } = consumer(provider, navigation);
    const view = render(
      <Remote label="first" navigation={businessNavigation} />,
    );
    await screen.findByText('first:0:details');
    act(() => screen.getByRole('button').click());
    view.rerender(<Remote label="updated" navigation={businessNavigation} />);
    await screen.findByText('updated:1:details');
    expect(channel).toBe(navigation);
    expect(provider).toHaveBeenCalledTimes(1);
    await act(async () => view.unmount());
  });

  it('does not leak the navigation adapter or non-enumerable signal/service into compiled producers', async () => {
    const received: any[] = [];
    const leakedBusinessProps: Record<string, unknown>[] = [];
    const navigation = {
      getLocation: () => '/app',
      subscribe: () => () => {},
      navigate: rs.fn(),
    };
    const legacyCompiledProducer = () => ({
      render(info: any) {
        received.push(info);
        const {
          moduleName: _m,
          dom,
          basename: _b,
          memoryRoute: _mr,
          rootOptions: _ro,
          ...propsInfo
        } = info;
        leakedBusinessProps.push(propsInfo);
        dom.textContent = `keys:${Object.keys(propsInfo).sort().join(',')}`;
      },
      destroy() {},
    });
    const runtime = remoteRuntime(
      { default: legacyCompiledProducer },
      'bridge',
      true,
    );
    registerBridgeServiceIngress(runtime.instance, '/_modern/mf/service/');
    const Remote = createReactRemote({
      remote: runtime.remote,
      instance: runtime.instance,
      navigation,
      noSSR: true,
      plugins: [serviceApp()],
    });
    const view = render(<Remote basename="/app" label="ok" />);
    await waitFor(() => expect(received).toHaveLength(1));
    expect(received[0].basename).toBe('/app');
    expect(received[0].navigation).toBeUndefined();
    expect(received[0].signal).toBeInstanceOf(AbortSignal);
    expect(received[0].service).toMatchObject({
      url: '/_modern/mf/service/alias%2FCard',
    });
    expect(
      Object.prototype.propertyIsEnumerable.call(received[0], 'signal'),
    ).toBe(false);
    expect(
      Object.prototype.propertyIsEnumerable.call(received[0], 'service'),
    ).toBe(false);
    expect(leakedBusinessProps[0]).not.toHaveProperty('signal');
    expect(leakedBusinessProps[0]).not.toHaveProperty('service');
    await act(async () => view.unmount());
  });

  it('retries asynchronous render failures with a fresh provider and disposes the failed one', async () => {
    const errors = rs.spyOn(console, 'error').mockImplementation(() => {});
    const destroy = rs.fn();
    let attempts = 0;
    const factory = rs.fn(() => {
      const attempt = ++attempts;
      return {
        render: async ({ dom }: any) => {
          if (attempt === 1) throw new Error('render failed');
          dom.textContent = 'recovered';
        },
        destroy,
      };
    });
    try {
      const { Remote } = consumer(factory);
      const view = render(<Remote />);
      const retry = await screen.findByRole('button', {
        name: 'render failed',
      });
      act(() => retry.click());
      await screen.findByText('recovered');
      expect(factory).toHaveBeenCalledTimes(2);
      expect(destroy).toHaveBeenCalledTimes(1);
      await act(async () => view.unmount());
      expect(destroy).toHaveBeenCalledTimes(2);
    } finally {
      errors.mockRestore();
    }
  });

  it('disposes a provider that resolves after unmount without rendering it', async () => {
    let resolve!: (provider: any) => void;
    const provider = { render: rs.fn(), destroy: rs.fn() };
    const factory = rs.fn(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const { Remote } = consumer(factory);
    const view = render(<Remote />);
    await waitFor(() => expect(factory).toHaveBeenCalledTimes(1));
    await act(async () => view.unmount());
    await act(async () => resolve(provider));
    expect(provider.render).not.toHaveBeenCalled();
    expect(provider.destroy).toHaveBeenCalledTimes(1);
  });

  it('commits placeholder removal before giving the container to the producer', async () => {
    let resolve!: (provider: any) => void;
    const seen: string[] = [];
    const provider = {
      render: rs.fn(({ dom }: any) => {
        seen.push(dom.textContent);
        dom.textContent = 'producer content';
      }),
      destroy: rs.fn(),
    };
    const factory = rs.fn(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const runtime = remoteRuntime({ default: factory }, 'bridge');
    const loading = <span>pending provider</span>;
    const Remote = createReactRemote({
      remote: runtime.remote,
      instance: runtime.instance,
      loading,
    });
    const view = render(
      <Remote className="styled-container" style={{ color: 'red' }} />,
    );
    await waitFor(() => expect(factory).toHaveBeenCalledTimes(1));
    const placeholder = screen.getByText('pending provider');
    const mount = placeholder.parentElement!;
    expect(provider.render).not.toHaveBeenCalled();
    await act(async () => resolve(provider));
    await screen.findByText('producer content');
    expect(provider.render.mock.calls[0][0].dom).toBe(mount);
    expect(seen).toEqual(['']);
    expect(screen.queryByText('pending provider')).toBeNull();
    await act(async () => view.unmount());
    expect(provider.destroy).toHaveBeenCalledTimes(1);
  });

  it('preserves render metadata in consumer destroy lifecycle hooks', async () => {
    const destroy = rs.fn();
    const { Remote, runtime } = consumer(() => ({
      render() {},
      destroy,
    }));
    const before = rs.fn();
    const after = rs.fn();
    (runtime.instance as any).bridgeHook = {
      lifecycle: {
        beforeBridgeRender: { emit: rs.fn() },
        afterBridgeRender: { emit: rs.fn() },
        beforeBridgeDestroy: { emit: before },
        afterBridgeDestroy: { emit: after },
      },
    };
    const memoryRoute = { entryPath: '/detail' };
    const view = render(
      <Remote basename="/app" memoryRoute={memoryRoute} label="business" />,
    );
    await waitFor(() =>
      expect(
        (runtime.instance as any).bridgeHook.lifecycle.afterBridgeRender.emit,
      ).toHaveBeenCalled(),
    );
    await act(async () => view.unmount());
    const info = before.mock.calls[0][0];
    expect(info).toMatchObject({
      basename: '/app',
      memoryRoute,
      label: 'business',
    });
    expect(after.mock.calls[0][0]).toBe(info);
    expect(destroy).toHaveBeenCalledWith({
      moduleName: info.moduleName,
      dom: info.dom,
    });
  });

  it('keeps one live provider through StrictMode replay', async () => {
    const destroy = rs.fn();
    const provider = rs.fn(() => ({
      render: ({ dom }: any) => {
        dom.textContent = 'strict';
      },
      destroy,
    }));
    const { Remote } = consumer(provider);
    const view = render(
      <StrictMode>
        <Remote />
      </StrictMode>,
    );
    await screen.findByText('strict');
    expect(provider).toHaveBeenCalledTimes(1);
    expect(destroy).not.toHaveBeenCalled();
    await act(async () => view.unmount());
    expect(destroy).toHaveBeenCalledTimes(1);
  });
});

describe('BridgeRouterProvider dynamic splat basename', () => {
  it.each([undefined, '/explicit'])(
    'infers the local boundary from splat and updates when dynamic route params change (basename=%s)',
    async (basename) => {
      const values: any[] = [];
      const provider = rs.fn(() => ({
        render: (info: any) => values.push(info),
        destroy() {},
      }));
      const runtime = remoteRuntime({ default: provider }, 'bridge');
      const Remote = createReactRemote({
        remote: runtime.remote,
        instance: runtime.instance,
        basename,
      });
      let navigate!: ReturnType<typeof useNavigate>;
      function Host() {
        const location = useLocation();
        navigate = useNavigate();
        const params = useParams();
        return (
          <BridgeRouterProvider
            value={{
              location,
              navigate,
              routerBasename: '/admin',
              splat: params['*'],
            }}
          >
            <Remote />
          </BridgeRouterProvider>
        );
      }
      const view = render(
        <MemoryRouter
          basename="/admin"
          initialEntries={['/admin/stores/100/inventory/detail/42']}
        >
          <Routes>
            <Route path="stores/:storeId/inventory/*" element={<Host />} />
          </Routes>
        </MemoryRouter>,
      );
      try {
        await waitFor(() => expect(values).toHaveLength(1));
        expect(values[0].basename).toBe(
          basename || '/admin/stores/100/inventory',
        );
        await act(async () =>
          navigate('/stores/200/inventory/detail/42?tab=stock#summary'),
        );
        await waitFor(() =>
          expect(values.at(-1).basename).toBe(
            basename || '/admin/stores/200/inventory',
          ),
        );
      } finally {
        await act(async () => view.unmount());
      }
    },
  );
});

it('keeps the Root when navigation integration is enabled and disabled', async () => {
  function App() {
    const [count, setCount] = React.useState(0);
    return <button onClick={() => setCount(count + 1)}>count:{count}</button>;
  }
  const provider = rs.fn(createBridgeComponent({ rootComponent: App }));
  const runtime = remoteRuntime({ default: provider }, 'bridge');
  const navigation = {
    getLocation: () => '/app',
    subscribe: () => () => {},
    navigate: rs.fn(),
  };
  const element = (adapter?: BridgeNavigation) => (
    <ReactRemote
      remote={runtime.remote}
      instance={runtime.instance}
      navigation={adapter}
    />
  );
  const view = render(element());
  await screen.findByText('count:0');
  act(() => screen.getByRole('button').click());
  view.rerender(element(navigation));
  await screen.findByText('count:1');
  view.rerender(element());
  await screen.findByText('count:1');
  expect(provider).toHaveBeenCalledTimes(1);
  await act(async () => view.unmount());
});

describe('React Bridge operation lifecycle', () => {
  const createLifecycleFixture = () => {
    const events: Array<{ lifecycle: string; payload: Record<string, any> }> =
      [];
    const eventHook = (lifecycle: string, result?: Record<string, any>) => ({
      emit: rs.fn(
        (
          payload: Record<string, any>,
          detail?: Record<string, any>,
        ): Record<string, any> | undefined => {
          events.push({ lifecycle, payload: detail || payload });
          return result;
        },
      ),
    });
    const lifecycle = {
      beforeBridgeRender: eventHook('beforeBridgeRender', {}),
      afterBridgeRender: eventHook('afterBridgeRender'),
      beforeBridgeDestroy: eventHook('beforeBridgeDestroy'),
      afterBridgeDestroy: eventHook('afterBridgeDestroy'),
    };
    federationRuntime.instance = { bridgeHook: { lifecycle } } as any;
    return { events, lifecycle };
  };

  const getContext = (event: { payload: Record<string, any> }) =>
    event.payload.context || event.payload;

  afterEach(() => {
    federationRuntime.instance = null;
    document.body.innerHTML = '';
  });

  it('records render and destroy for the React 18/19 provider path', async () => {
    const { events } = createLifecycleFixture();
    const containerInfo = createContainer();
    const bridge = createBridgeComponent({
      rootComponent: () => <div>committed</div>,
    })();

    await act(async () => {
      await bridge.render({
        dom: containerInfo.container,
        moduleName: 'remote/App',
        basename: '/safe',
      });
    });

    const renderEvents = events.filter(
      (event) => getContext(event).operation === 'render',
    );
    expect(renderEvents.map((event) => event.lifecycle)).toEqual([
      'beforeBridgeRender',
      'afterBridgeRender',
    ]);
    expect(new Set(renderEvents.map((event) => getContext(event))).size).toBe(
      1,
    );

    bridge.destroy({
      dom: containerInfo.container,
      moduleName: 'remote/App',
    });
    bridge.destroy({
      dom: containerInfo.container,
      moduleName: 'remote/App',
    });
    const destroyResults = events.filter(
      (event) =>
        event.lifecycle === 'afterBridgeDestroy' &&
        getContext(event).operation === 'destroy',
    );
    expect(destroyResults).toHaveLength(2);
    containerInfo.clean();
  });

  it('distinguishes updates and correlates consumer and producer operations', async () => {
    const { events } = createLifecycleFixture();
    const BridgeProvider = createBridgeComponent({
      rootComponent: ({ value }: { value?: string }) => <div>{value}</div>,
    });
    const runtime = remoteRuntime({ default: BridgeProvider }, 'bridge');
    (runtime.instance as any).bridgeHook =
      federationRuntime.instance!.bridgeHook;
    const RemoteComponent = createReactRemote<{ value?: string }>({
      remote: runtime.remote,
      instance: runtime.instance,
    });
    const result = render(<RemoteComponent value="first" />);

    await waitFor(() =>
      expect(result.container.textContent).toContain('first'),
    );
    const firstStarts = events.filter(
      (event) =>
        event.lifecycle === 'beforeBridgeRender' &&
        getContext(event).operation === 'render',
    );
    expect(firstStarts.map((event) => getContext(event).side).sort()).toEqual([
      'consumer',
      'producer',
    ]);

    result.rerender(<RemoteComponent value="second" />);
    await waitFor(() =>
      expect(result.container.textContent).toContain('second'),
    );
    expect(
      events.some(
        (event) =>
          event.lifecycle === 'beforeBridgeRender' &&
          getContext(event).operation === 'update' &&
          getContext(event).side === 'producer' &&
          getContext(event).reason === 'direct',
      ),
    ).toBe(true);
    result.unmount();
  });

  it.each([
    [
      'throw',
      () => {
        throw new Error('sync render failed token=secret');
      },
    ],
    [
      'reject',
      () => Promise.reject(new Error('async render failed token=secret')),
    ],
  ])(
    'preserves a custom render %s without reporting a completion',
    async (_, customRender) => {
      const { events } = createLifecycleFixture();
      const containerInfo = createContainer();
      const bridge = createBridgeComponent({
        rootComponent: () => <div />,
        render: customRender as any,
      })();

      await expect(
        bridge.render({
          dom: containerInfo.container,
          moduleName: 'remote/App',
        }),
      ).rejects.toThrow('render failed');
      expect(
        events.some(
          (event) =>
            event.lifecycle === 'afterBridgeRender' &&
            getContext(event).operation === 'render',
        ),
      ).toBe(false);
      containerInfo.clean();
    },
  );

  it('preserves destroy errors without reporting a completion', async () => {
    const { events } = createLifecycleFixture();
    const containerInfo = createContainer();
    const bridge = createBridgeComponent({
      rootComponent: () => <div />,
      createRoot: () => ({
        render: rs.fn(),
        unmount: () => {
          throw new Error('destroy failed');
        },
      }),
    })();
    await bridge.render({
      dom: containerInfo.container,
      moduleName: 'remote/App',
    });
    expect(() =>
      bridge.destroy({
        dom: containerInfo.container,
        moduleName: 'remote/App',
      }),
    ).toThrow('destroy failed');
    expect(
      events.some(
        (event) =>
          event.lifecycle === 'afterBridgeDestroy' &&
          getContext(event).operation === 'destroy',
      ),
    ).toBe(false);
    containerInfo.clean();
  });

  it('does not render host fallback inside the remote root', async () => {
    const consoleError = rs
      .spyOn(console, 'error')
      .mockImplementation(() => {});
    const containerInfo = createContainer();
    try {
      const HostFallback = rs.fn(() => <div>host fallback</div>);
      const lifeCycle = createBridgeComponent({
        rootComponent: () => {
          throw new Error('remote render failed');
        },
      })();
      await lifeCycle.render({
        dom: containerInfo.container,
        fallback: HostFallback,
      });
      await waitFor(() => {
        expect(getHtml(containerInfo.container)).toMatch(
          'Something went wrong',
        );
        expect(getHtml(containerInfo.container)).not.toMatch('host fallback');
      });
      expect(HostFallback).not.toHaveBeenCalled();
      lifeCycle.destroy({ dom: containerInfo.container, moduleName: 'test' });
    } finally {
      containerInfo.clean();
      consoleError.mockRestore();
    }
  });
});
