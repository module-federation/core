import type { Mock } from '@rstest/core';
import React, { StrictMode, createContext, useContext } from 'react';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server.node';
import { createReactRemote, ReactRemote } from '../src/reactRemote';
import { serviceApp } from '../src/service/service-app';
import { useServerEnvironment } from '../src/remote/environment.server';
import { useBrowserEnvironment } from '../src/remote/environment.browser';
import { BridgeSSRContext, type BridgeSSRContextValue } from '../src/ssr';
import { BRIDGE_ROUTING } from '../src/provider/routing';
import { useBridgeRouter } from '../src/provider/context';
import { createBridgeComponent } from '../src/provider/versions/modern';
import { remoteRuntime } from './helpers';

describe('unified React remote consumption', () => {
  it.each([false, true])(
    'hydrates noSSR without a redundant loading commit or recovery errors (ancestor Suspense: %s)',
    async (nested) => {
      const { instance, loadRemote } = remoteRuntime({
        default: () => <strong>client weather</strong>,
      });
      const Remote = createReactRemote({
        remote: () => instance.loadRemote('shop/Card'),
        instance,
        noSSR: true,
        loading: <p>connecting</p>,
      });
      const container = document.createElement('div');
      const commits: string[] = [];
      const content = (
        <React.Profiler
          id="noSSR"
          onRender={() => {
            commits.push(container.textContent || '');
          }}
        >
          <Remote />
        </React.Profiler>
      );
      const element = nested ? (
        <React.Suspense fallback={null}>{content}</React.Suspense>
      ) : (
        content
      );
      container.innerHTML = renderToString(element);
      expect(container.textContent).toBe('connecting');
      expect(loadRemote).not.toHaveBeenCalled();
      document.body.appendChild(container);
      const onRecoverableError = rs.fn();
      let root: ReturnType<typeof hydrateRoot>;
      try {
        act(() => {
          root = hydrateRoot(container, element, { onRecoverableError });
        });
        await screen.findByText('client weather');
        expect(onRecoverableError).not.toHaveBeenCalled();
        expect(commits).toEqual(['connecting', 'connecting', 'client weather']);
      } finally {
        act(() => root!.unmount());
        container.remove();
      }
    },
  );

  it('loads noSSR once through StrictMode and preserves component state when props change', async () => {
    function Weather({ label }: { label: string }) {
      const [count, setCount] = React.useState(0);
      return (
        <button onClick={() => setCount((v) => v + 1)}>
          {label}: {count}
        </button>
      );
    }
    const { instance, loadRemote, remote } = remoteRuntime({
      default: Weather,
    });
    const view = render(
      <StrictMode>
        <ReactRemote
          noSSR
          remote={remote}
          instance={instance}
          props={{ label: 'first' }}
        />
      </StrictMode>,
    );
    await screen.findByText('first: 0');
    act(() => screen.getByRole('button').click());
    view.rerender(
      <StrictMode>
        <ReactRemote
          noSSR
          remote={remote}
          instance={instance}
          props={{ label: 'updated' }}
        />
      </StrictMode>,
    );
    await screen.findByText('updated: 1');
    expect(loadRemote).toHaveBeenCalledTimes(1);
  });

  it('retries failed noSSR preparation without retaining the previous rejection', async () => {
    const errors = rs.spyOn(console, 'error').mockImplementation(() => {});
    const runtime = remoteRuntime({ default: () => <p>client recovered</p> });
    runtime.loadRemote.mockRejectedValueOnce(new Error('client offline'));
    try {
      render(
        <ReactRemote
          noSSR
          remote={runtime.remote}
          instance={runtime.instance}
          fallback={({ error, retry }) => (
            <button onClick={retry}>{error.message}</button>
          )}
        />,
      );
      const button = await screen.findByRole('button', {
        name: /client offline/,
      });
      act(() => button.click());
      await screen.findByText('client recovered');
      expect(runtime.loadRemote).toHaveBeenCalledTimes(2);
    } finally {
      errors.mockRestore();
    }
  });

  it('preserves runtime load recovery when the manifest protocol lookup fails', async () => {
    const runtime = remoteRuntime({ default: () => null });
    const error = new Error('manifest unavailable');
    runtime.snapshotHandler.loadRemoteSnapshotInfo.mockRejectedValue(error);
    runtime.errorLoadRemote.mockResolvedValue({
      default: () => <p>runtime recovered weather</p>,
    });
    render(<ReactRemote remote={runtime.remote} instance={runtime.instance} />);
    await screen.findByText('runtime recovered weather');
    expect(runtime.errorLoadRemote).toHaveBeenCalledTimes(1);
    expect(runtime.errorLoadRemote).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'shop/Card', error, lifecycle: 'onLoad' }),
    );
    expect(runtime.loadRemote).not.toHaveBeenCalled();
  });

  it('accepts callable namespaces returned by runtime plugins without changing raw exports', async () => {
    const module = Object.assign(() => null, {
      default: () => <span>plugin export</span>,
    });
    const { instance } = remoteRuntime(module);
    render(
      <ReactRemote
        remote={() => instance.loadRemote('shop/Card')}
        instance={instance}
      />,
    );
    await screen.findByText('plugin export');
    expect(typeof module).toBe('function');
    expect(Object.getOwnPropertySymbols(module)).toEqual([]);
  });

  it('renders an unmarked ordinary component in the host context and preserves props', async () => {
    const Context = createContext('missing');
    const raw = Object.freeze({
      default: ({ name }: { name: string }) => (
        <span>
          {useContext(Context)} {name}
        </span>
      ),
    });
    const { instance, loadRemote } = remoteRuntime(raw);
    const Card = createReactRemote<{ name: string }>({
      remote: () => instance.loadRemote('alias/Card'),
      instance,
    });
    const view = render(
      <Context.Provider value="host">
        <Card name="one" />
      </Context.Provider>,
    );
    await screen.findByText('host one');
    view.rerender(
      <Context.Provider value="host">
        <Card name="two" />
      </Context.Provider>,
    );
    await screen.findByText('host two');
    expect(loadRemote).toHaveBeenCalledTimes(1);
    expect(Object.getOwnPropertySymbols(raw)).toEqual([]);
  });

  it('supports named memo exports through the declarative API without recreating on rerender', async () => {
    const { instance, loadRemote, remote } = remoteRuntime(
      {
        Named: React.memo(({ value }: { value: string }) => (
          <span>{value}</span>
        )),
      },
      'component',
    );
    const view = render(
      <ReactRemote
        remote={remote}
        instance={instance}
        exportName="Named"
        props={{ value: 'first' }}
      />,
    );
    await screen.findByText('first');
    view.rerender(
      <ReactRemote
        remote={remote}
        instance={instance}
        exportName="Named"
        props={{ value: 'second' }}
      />,
    );
    await screen.findByText('second');
    expect(loadRemote).toHaveBeenCalledTimes(1);
  });

  it('selects Bridge from metadata, keeps each provider isolated and destroys each instance', async () => {
    const providers: { render: Mock; destroy: Mock }[] = [];
    const factory = rs.fn(() => {
      const provider = {
        render: rs.fn(({ dom, value }) => {
          dom.textContent = value;
        }),
        destroy: rs.fn(({ dom }) => {
          dom.textContent = '';
        }),
      };
      providers.push(provider);
      return provider;
    });
    const { instance } = remoteRuntime({ default: factory }, 'bridge');
    const Card = createReactRemote<{ value: string }>({
      remote: () => instance.loadRemote('shop/Card'),
      instance,
    });
    const view = render(
      <>
        <Card value="left" />
        <Card value="right" />
      </>,
    );
    await screen.findByText('left');
    await screen.findByText('right');
    expect(factory).toHaveBeenCalledTimes(2);
    view.rerender(
      <>
        <Card value="updated" />
        <Card value="right" />
      </>,
    );
    await screen.findByText('updated');
    expect(factory).toHaveBeenCalledTimes(2);
    view.unmount();
    await waitFor(() =>
      expect(
        providers.every((provider) => provider.destroy.mock.calls.length === 1),
      ).toBe(true),
    );
  });

  it('supports an explicit legacy Bridge hint', async () => {
    const factory = rs.fn(() => ({
      render: ({ dom }: { dom: HTMLElement }) => {
        dom.textContent = 'legacy';
      },
      destroy() {},
    }));
    const { instance } = remoteRuntime({ default: factory });
    render(
      <ReactRemote
        remote={() => instance.loadRemote('shop/Card')}
        instance={instance}
        render="bridge"
      />,
    );
    await screen.findByText('legacy');
  });

  it.each([
    ['conflict', 'bridge' as const, false, 'component' as const, /conflicts/],
    [
      'unbound service',
      'bridge' as const,
      true,
      undefined,
      /requires an ingress binding/,
    ],
  ])(
    'reports %s after loading without invoking the export',
    async (_name, protocol, service, hint, message) => {
      const errors = rs.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const exported = rs.fn(() => null);
        const { instance, loadRemote, errorLoadRemote } = remoteRuntime(
          { default: exported },
          protocol,
          service,
        );
        render(
          <ReactRemote
            remote={() => instance.loadRemote('shop/Card')}
            instance={instance}
            render={hint}
            plugins={service ? [serviceApp()] : undefined}
            fallback={({ error }) => <span>{error.message}</span>}
          />,
        );
        await screen.findByText(message);
        expect(loadRemote).toHaveBeenCalledTimes(1);
        expect(exported).not.toHaveBeenCalled();
        expect(errorLoadRemote).not.toHaveBeenCalled();
      } finally {
        errors.mockRestore();
      }
    },
  );

  it('retries a failed lazy loader instead of reusing its rejection', async () => {
    const errors = rs.spyOn(console, 'error').mockImplementation(() => {});
    const warnings = rs.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const runtime = remoteRuntime({ default: () => <span>recovered</span> });
      runtime.loadRemote.mockRejectedValueOnce(new Error('offline'));
      render(
        <ReactRemote
          remote={runtime.remote}
          instance={runtime.instance}
          fallback={({ error, retry }) => (
            <button onClick={retry}>{error.message}</button>
          )}
        />,
      );
      const button = await screen.findByRole('button');
      act(() => button.click());
      await screen.findByText('recovered');
      expect(runtime.loadRemote).toHaveBeenCalledTimes(2);
    } finally {
      errors.mockRestore();
      warnings.mockRestore();
    }
  });

  it('does not instantiate a provider after its container unmounts', async () => {
    let complete!: (value: any) => void;
    const factory = rs.fn(() => ({ render() {}, destroy() {} }));
    const runtime = remoteRuntime({ default: factory }, 'bridge');
    runtime.loadRemote.mockImplementation(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    const view = render(
      <ReactRemote
        remote={runtime.remote}
        instance={runtime.instance}
        loading={<span>waiting</span>}
      />,
    );
    await waitFor(() => expect(runtime.loadRemote).toHaveBeenCalledTimes(1));
    view.unmount();
    await act(async () => {
      complete({ default: factory });
    });
    expect(factory).not.toHaveBeenCalled();
  });
});

describe('Bridge routing controls', () => {
  it('keeps consumer mount paths and navigation channels independent across application mounts', async () => {
    function App({ label, basename }: { label: string; basename?: string }) {
      const routing = useBridgeRouter();
      return (
        <button
          data-testid={label}
          onClick={() =>
            routing?.navigation?.navigate(`${routing.basename}/detail/43`)
          }
        >
          {basename}:{routing?.navigation?.getLocation()}
        </button>
      );
    }
    const producer = createBridgeComponent({ rootComponent: App });
    const factory = rs.fn(() => producer());
    const { instance } = remoteRuntime({ default: factory }, 'bridge');
    const first = {
      getLocation: () => '/inventory/detail/42?tab=stock#summary',
      subscribe: () => () => {},
      navigate: rs.fn(),
    };
    const second = {
      getLocation: () => '/warehouse/detail/99',
      subscribe: () => () => {},
      navigate: rs.fn(),
    };
    const view = render(
      <>
        <ReactRemote
          remote={() => instance.loadRemote('shop/Card')}
          instance={instance}
          basename="/inventory"
          navigation={first}
          props={{ label: 'inventory' }}
        />
        <ReactRemote
          remote={() => instance.loadRemote('shop/Card')}
          instance={instance}
          basename="/warehouse"
          navigation={second}
          props={{ label: 'warehouse' }}
        />
      </>,
    );
    const inventory = await screen.findByTestId('inventory');
    const warehouse = await screen.findByTestId('warehouse');
    expect(inventory.textContent).toBe(
      '/inventory:/inventory/detail/42?tab=stock#summary',
    );
    expect(warehouse.textContent).toBe('/warehouse:/warehouse/detail/99');
    await act(async () => {
      inventory.click();
    });
    expect(first.navigate).toHaveBeenCalledWith('/inventory/detail/43');
    expect(second.navigate).not.toHaveBeenCalled();
    expect(factory).toHaveBeenCalledTimes(2);
    view.unmount();
  });

  it.each(['factory', 'declarative'] as const)(
    'preserves legacy routing props in the %s API when top-level controls are omitted',
    async (api) => {
      const provider = { render: rs.fn(), destroy: rs.fn() };
      const factory = rs.fn(() => provider);
      const { instance } = remoteRuntime({ default: factory }, 'bridge');
      const options = {
        remote: () => instance.loadRemote('shop/Card'),
        instance,
      };
      type Props = { basename: string; memoryRoute: { entryPath: string } };
      const Remote =
        api === 'factory'
          ? createReactRemote<Props>(options)
          : (props: Props) => <ReactRemote {...options} props={props} />;
      const memoryRoute = { entryPath: '/product/detail/42' };
      const view = render(
        <Remote basename="/shop" memoryRoute={memoryRoute} />,
      );
      await waitFor(() => expect(provider.render).toHaveBeenCalledTimes(1));
      expect(provider.render.mock.calls[0][0]).toMatchObject({
        basename: '/shop',
        memoryRoute,
      });
      view.rerender(
        <Remote basename="/stores/100" memoryRoute={memoryRoute} />,
      );
      await waitFor(() =>
        expect(provider.render.mock.calls.at(-1)?.[0]).toMatchObject({
          basename: '/stores/100',
          memoryRoute,
        }),
      );
      expect(factory).toHaveBeenCalledTimes(1);
      view.unmount();
      await waitFor(() => expect(provider.destroy).toHaveBeenCalledTimes(1));
    },
  );

  it('gives explicit top-level controls precedence over legacy routing props', async () => {
    const provider = { render: rs.fn(), destroy: rs.fn() };
    const { instance } = remoteRuntime({ default: () => provider }, 'bridge');
    const memoryRoute = { entryPath: '/product/detail/42' };
    const view = render(
      <ReactRemote
        remote={() => instance.loadRemote('shop/Card')}
        instance={instance}
        basename="/inventory"
        memoryRoute={memoryRoute}
        props={{ basename: '/legacy', memoryRoute: { entryPath: '/legacy' } }}
      />,
    );
    await waitFor(() => expect(provider.render).toHaveBeenCalledTimes(1));
    expect(provider.render.mock.calls[0][0]).toMatchObject({
      basename: '/inventory',
      memoryRoute,
    });
    view.unmount();
    await waitFor(() => expect(provider.destroy).toHaveBeenCalledTimes(1));
  });

  it('updates basename and the navigation channel without recreating a provider or leaking controls into business props', async () => {
    const received: any[] = [];
    const providers: any[] = [];
    const factory = rs.fn(() => {
      const provider = {
        render: rs.fn((info) => received.push(info)),
        destroy: rs.fn(),
      };
      providers.push(provider);
      return provider;
    });
    const { instance, loadRemote, remote } = remoteRuntime(
      { default: factory },
      'bridge',
    );
    const first = {
      getLocation: () => '/stores/100/app/product',
      subscribe: () => () => {},
      navigate: rs.fn(),
    };
    const second = { ...first, getLocation: () => '/stores/200/app/product' };
    const view = render(
      <ReactRemote
        remote={remote}
        instance={instance}
        basename="/stores/100/app"
        navigation={first}
        props={{ label: 'first' }}
      />,
    );
    await waitFor(() => expect(received).toHaveLength(1));
    view.rerender(
      <ReactRemote
        remote={remote}
        instance={instance}
        basename="/stores/200/app"
        navigation={second}
        props={{ label: 'second' }}
      />,
    );
    await waitFor(() =>
      expect(received.at(-1)).toMatchObject({
        basename: '/stores/200/app',
        [BRIDGE_ROUTING]: { navigation: second },
        label: 'second',
      }),
    );
    expect(factory).toHaveBeenCalledTimes(1);
    expect(loadRemote).toHaveBeenCalledTimes(1);
    view.unmount();
    await waitFor(() => expect(providers[0].destroy).toHaveBeenCalledTimes(1));
  });

  it('does not pass Bridge controls to ordinary components', async () => {
    let business: any;
    const { instance } = remoteRuntime({
      default: (props: any) => {
        business = props;
        return <p>ordinary</p>;
      },
    });
    render(
      <ReactRemote
        remote={() => instance.loadRemote('shop/Card')}
        instance={instance}
        basename="/app"
        props={{ label: 'business' }}
      />,
    );
    await screen.findByText('ordinary');
    expect(business).toEqual({ label: 'business' });
  });
});

describe('remote environment hooks & runtime contract', () => {
  it.each([
    ['server', useServerEnvironment],
    ['browser', useBrowserEnvironment],
  ] as const)(
    'keeps %s Hook order and identity when noSSR and Context change',
    (_name, useEnvironment) => {
      const reservation = {
        signal: new AbortController().signal,
        wait: <T,>(promise: Promise<T>) => promise,
        skip: rs.fn(),
        fail: rs.fn(),
        activate: rs.fn(),
      };
      const context: BridgeSSRContextValue = {
        reserve: rs.fn(() => reservation),
        register: rs.fn(),
        registerStyles: rs.fn(),
      };
      function Probe({ noSSR }: { noSSR: boolean }) {
        const environment = useEnvironment(
          () => ({ remote: () => null, noSSR }),
          0,
          null,
        );
        const [value, setValue] = React.useState('initial');
        return (
          <button
            id={environment.instanceId}
            onClick={() => setValue('updated')}
          >
            {value}
          </button>
        );
      }
      const view = render(
        <BridgeSSRContext.Provider value={null}>
          <Probe noSSR />
        </BridgeSSRContext.Provider>,
      );
      const button = view.getByRole('button');
      const id = button.id;
      fireEvent.click(button);
      expect(button.textContent).toBe('updated');
      view.rerender(
        <BridgeSSRContext.Provider value={context}>
          <Probe noSSR={false} />
        </BridgeSSRContext.Provider>,
      );
      expect(view.getByRole('button')).toBe(button);
      expect(button.id).toBe(id);
      view.rerender(
        <BridgeSSRContext.Provider value={null}>
          <Probe noSSR />
        </BridgeSSRContext.Provider>,
      );
      expect(view.getByRole('button')).toBe(button);
      expect(button.id).toBe(id);
      expect(button.textContent).toBe('updated');
    },
  );

  it('commits a client mount after preparation without suspending its ancestor', async () => {
    let resolve!: (value: any) => void;
    const prepare = rs.fn(() => new Promise<any>((done) => (resolve = done)));
    const Lazy = React.lazy(() => new Promise<any>(() => {}));
    const resource = { prepare, Lazy };
    function Probe() {
      const environment = useBrowserEnvironment(
        () => ({ remote: () => null }),
        0,
        null,
      );
      if (environment.target !== 'browser') throw Error('Expected browser');
      return (
        <environment.BrowserRemote
          resource={resource}
          remoteProps={{}}
          loading={<span>preparing</span>}
        />
      );
    }
    const view = render(
      <React.StrictMode>
        <React.Suspense fallback={<span>ancestor fallback</span>}>
          <Probe />
        </React.Suspense>
      </React.StrictMode>,
    );
    expect(view.getByText('preparing')).toBeTruthy();
    expect(prepare).toHaveBeenCalledTimes(1);
    await act(async () => resolve({ Component: () => <button>ready</button> }));
    expect(view.getByRole('button').textContent).toBe('ready');
    expect(view.queryByText('ancestor fallback')).toBeNull();
  });

  it.each([
    ['server', useServerEnvironment],
    ['modern browser', useBrowserEnvironment],
  ] as const)(
    'rejects a missing useId in the %s runtime instead of dropping SSR identity',
    (_name, useEnvironment) => {
      const descriptor = Object.getOwnPropertyDescriptor(React, 'useId')!;
      function Probe() {
        const environment = useEnvironment(
          () => ({ remote: () => null }),
          0,
          null,
        );
        return <span>{environment.instanceId}</span>;
      }
      try {
        Object.defineProperty(React, 'useId', {
          ...descriptor,
          value: undefined,
        });
        expect(() => renderToString(<Probe />)).toThrow(/useId/);
      } finally {
        Object.defineProperty(React, 'useId', descriptor);
      }
    },
  );
});
