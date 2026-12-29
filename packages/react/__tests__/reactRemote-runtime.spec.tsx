import React, { forwardRef, memo, useState } from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import { helpers } from '@module-federation/enhanced/runtime';
import { ReactRemote, createReactRemote } from '../src/reactRemote';
import {
  bridgeProvenancePlugin,
  hasBridgeProvenance,
} from '../src/remote/provenance';
import bridgeServicePlugin from '../src/service/runtime-plugin';
import { BRIDGE_PRODUCER_PROTOCOL } from '../src/service/protocol';
import { loadServiceClient } from '../src/service/client';
import { remoteRuntime, snapshotRuntime } from './helpers';

rs.mock('../src/service/client', () => ({ loadServiceClient: rs.fn() }));

const provider = () => ({
  default: () => ({
    render({ dom }: { dom: HTMLElement }) {
      dom.textContent = 'platform bridge';
    },
    destroy() {},
  }),
});

const Stateful = ({ label }: { label: string }) => {
  const [count, setCount] = useState(0);
  return (
    <button onClick={() => setCount(count + 1)}>
      {label} {count}
    </button>
  );
};

beforeEach(() => helpers.global.resetFederationGlobalInfo());

describe('React remote runtime snapshot resolution', () => {
  it.each([false, true])(
    'selects the platform snapshot once through the normal lifecycle (global: %s)',
    async (globalSnapshot) => {
      const runtime = snapshotRuntime({
        module: provider(),
        render: 'bridge',
        globalSnapshot,
      });
      const view = render(
        <ReactRemote
          remote={() => runtime.instance.loadRemote('alias/Card')}
          instance={runtime.instance}
        />,
      );
      await screen.findByText('platform bridge');
      expect(runtime.beforeRequest).toHaveBeenCalledTimes(1);
      expect(runtime.loadSnapshot).toHaveBeenCalledTimes(1);
      expect(runtime.afterResolve).toHaveBeenCalledTimes(1);
      expect(
        runtime.loadSnapshot.mock.calls[0][0].remoteSnapshot?.version,
      ).toBe(globalSnapshot ? 'selected' : undefined);
      expect(runtime.events).toEqual(['afterResolve', 'factory']);
      expect(runtime.onLoad).toHaveBeenCalledTimes(1);
      expect(runtime.afterLoadRemote).toHaveBeenCalledTimes(1);
      await act(async () => view.unmount());
    },
  );

  it('uses the rewritten request and expose from beforeRequest', async () => {
    const runtime = snapshotRuntime({ module: provider(), render: 'bridge' });
    runtime.snapshot.modules[0].moduleName = 'Selected';
    runtime.snapshot.modules[0].modulePath = './Selected';
    runtime.beforeRequest.mockImplementation((args) => ({
      ...args,
      id: `${runtime.name}/Selected`,
    }));
    const view = render(
      <ReactRemote
        remote={() => runtime.instance.loadRemote('deployment/Card')}
        instance={runtime.instance}
      />,
    );
    await screen.findByText('platform bridge');
    expect(runtime.get).toHaveBeenCalledWith('./Selected');
    expect(runtime.beforeRequest).toHaveBeenCalledTimes(1);
    expect(runtime.onLoad).toHaveBeenCalledWith(
      expect.objectContaining({ id: `${runtime.name}/Selected` }),
    );
    await act(async () => view.unmount());
  });

  it('uses the final afterResolve snapshot even for a pure entry URL', async () => {
    const runtime = snapshotRuntime({
      module: provider(),
      pureEntry: true,
      render: 'bridge',
    });
    runtime.instance.registerPlugins([
      {
        name: 'late-platform-resolution',
        afterResolve: async (args) => ({
          ...args,
          remoteSnapshot: runtime.snapshot,
        }),
      },
    ]);
    const view = render(
      <ReactRemote
        remote={() => runtime.instance.loadRemote('alias/Card')}
        instance={runtime.instance}
      />,
    );
    await screen.findByText('platform bridge');
    expect(runtime.loadSnapshot).not.toHaveBeenCalled();
    expect(runtime.afterResolve).toHaveBeenCalledTimes(1);
    await act(async () => view.unmount());
  });

  it.each(['component', 'bridge'] as const)(
    'preserves pure entry compatibility without a snapshot (%s)',
    async (renderHint) => {
      const runtime = snapshotRuntime({
        pureEntry: true,
        module:
          renderHint === 'bridge'
            ? provider()
            : { default: () => <p>legacy component</p> },
      });
      const view = render(
        <ReactRemote
          remote={() => runtime.instance.loadRemote('alias/Card')}
          instance={runtime.instance}
          render={renderHint === 'bridge' ? renderHint : undefined}
        />,
      );
      await screen.findByText(
        renderHint === 'bridge' ? 'platform bridge' : 'legacy component',
      );
      expect(runtime.loadSnapshot).not.toHaveBeenCalled();
      expect(runtime.beforeRequest).toHaveBeenCalledTimes(1);
      await act(async () => view.unmount());
    },
  );

  it('rejects Service metadata without a matching Bridge capability from a late platform hook', async () => {
    const errors = rs.spyOn(console, 'error').mockImplementation(() => {});
    const runtime = snapshotRuntime({
      module: provider(),
      pureEntry: true,
      servicePath: 'render',
    });
    runtime.instance.registerPlugins([
      {
        name: 'service-snapshot',
        afterResolve: (args) => ({ ...args, remoteSnapshot: runtime.snapshot }),
      },
    ]);
    try {
      render(
        <ReactRemote
          remote={() => runtime.instance.loadRemote('alias/Card')}
          instance={runtime.instance}
          fallback={({ error }) => <p>{error.message}</p>}
        />,
      );
      await screen.findByText(
        /Service App.*requires the Bridge rendering protocol/,
      );
      expect(runtime.loadEntry).toHaveBeenCalledTimes(1);
      expect(runtime.factory).toHaveBeenCalledTimes(1);
    } finally {
      errors.mockRestore();
    }
  });

  it('runs final runtime recovery and diagnostics once when resolution fails', async () => {
    const runtime = snapshotRuntime({ module: provider() });
    const error = new Error('platform resolution unavailable');
    const recover = rs.fn(() => ({ default: () => <p>runtime recovery</p> }));
    runtime.instance.registerPlugins([
      {
        name: 'resolution-recovery',
        afterResolve() {
          throw error;
        },
        errorLoadRemote: recover,
      },
    ]);
    const warnings = rs.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      render(
        <ReactRemote
          remote={() => runtime.instance.loadRemote('alias/Card')}
          instance={runtime.instance}
        />,
      );
      await screen.findByText('runtime recovery');
      expect(runtime.beforeRequest).toHaveBeenCalledTimes(1);
      expect(recover).toHaveBeenCalledTimes(1);
      expect(recover).toHaveBeenCalledWith(
        expect.objectContaining({ error, lifecycle: 'onLoad' }),
      );
      expect(runtime.afterLoadRemote).toHaveBeenCalledTimes(1);
      expect(runtime.afterLoadRemote).toHaveBeenCalledWith(
        expect.objectContaining({ error, recovered: true }),
      );
      expect(runtime.factory).not.toHaveBeenCalled();
      expect(runtime.onLoad).not.toHaveBeenCalled();
    } finally {
      warnings.mockRestore();
    }
  });

  it('retries failed platform resolution with a fresh request', async () => {
    const runtime = snapshotRuntime({
      module: { default: () => <p>resolution restored</p> },
      render: 'component',
    });
    let attempts = 0;
    runtime.instance.registerPlugins([
      {
        name: 'temporary-resolution-failure',
        afterResolve(args) {
          if (++attempts === 1) throw new Error('platform offline');
          return args;
        },
      },
    ]);
    const warnings = rs.spyOn(console, 'warn').mockImplementation(() => {});
    const errors = rs.spyOn(console, 'error').mockImplementation(() => {});
    try {
      render(
        <ReactRemote
          remote={() => runtime.instance.loadRemote('alias/Card')}
          instance={runtime.instance}
          fallback={({ error, retry }) => (
            <button onClick={retry}>{error.message}</button>
          )}
        />,
      );
      const retry = await screen.findByRole('button', {
        name: '[ Federation Runtime ]: platform offline',
      });
      expect(runtime.loadEntry).not.toHaveBeenCalled();
      act(() => retry.click());
      await screen.findByText('resolution restored');
      expect(runtime.beforeRequest).toHaveBeenCalledTimes(2);
      expect(runtime.onLoad).toHaveBeenCalledTimes(1);
      expect(runtime.afterLoadRemote).toHaveBeenCalledTimes(2);
      expect(runtime.afterLoadRemote.mock.calls[0][0]).toEqual(
        expect.objectContaining({ error: expect.any(Error) }),
      );
      expect(runtime.afterLoadRemote.mock.calls[1][0].error).toBeUndefined();
    } finally {
      warnings.mockRestore();
      errors.mockRestore();
    }
  });

  it('preserves onLoad wrappers when continuing a resolved request', async () => {
    const runtime = snapshotRuntime({
      module: provider(),
      render: 'component',
    });
    const wrapped = Object.assign(() => null, {
      default: () => <p>runtime wrapped export</p>,
    });
    runtime.instance.registerPlugins([
      {
        name: 'wrap-loaded-module',
        onLoad() {
          return wrapped;
        },
      },
    ]);
    render(
      <ReactRemote
        remote={() => runtime.instance.loadRemote('alias/Card')}
        instance={runtime.instance}
      />,
    );
    await screen.findByText('runtime wrapped export');
    expect(runtime.factory).toHaveBeenCalledTimes(1);
    expect(runtime.onLoad).toHaveBeenCalledTimes(1);
    expect(runtime.beforeRequest).toHaveBeenCalledTimes(1);
  });

  it.each([
    'ReactRemote-load',
    'ReactRemote-static',
    'factory-load',
    'factory-static',
  ])(
    'discovers Service without a Host policy and sends only to same-origin ingress (%s)',
    async (mode) => {
      delete window.__MF_BRIDGE_SSR__;
      const hydrate = rs.fn(({ dom }: { dom: HTMLElement }) => {
        dom.dataset.hydrated = 'true';
      });
      const destroy = rs.fn();
      const localRender = rs.fn();
      const runtime = snapshotRuntime({
        module: { default: () => ({ hydrate, destroy, render: localRender }) },
        render: 'bridge',
        servicePath: 'producer/render',
      });
      runtime.instance.registerPlugins([
        bridgeServicePlugin({ ingressPath: '/_modern/mf/service/' }),
      ]);
      const client = {
        name: runtime.name,
        expose: './Card',
        snapshot: { ...runtime.snapshot, buildVersion: 'response-build' },
      };
      rs.mocked(loadServiceClient).mockResolvedValue({
        factory: () => ({ hydrate, destroy, render: localRender }),
        release: rs.fn(),
      });
      const originalFetch = global.fetch;
      const fetcher = rs.fn(async (url, init) => {
        expect(String(url)).toBe(
          `${location.origin}/_modern/mf/service/alias%2FCard`,
        );
        const body = JSON.parse(init.body);
        expect(body.request.moduleName).toBe('alias/Card');
        expect(body.request.headers ?? {}).toEqual({});
        const frames = [
          {
            type: 'meta',
            protocol: BRIDGE_PRODUCER_PROTOCOL,
            buildVersion: 'response-build',
            client,
            identifierPrefix: body.request.identifierPrefix,
            hydration: 'progressive',
          },
          { type: 'html', html: '<p>service HTML</p>' },
          { type: 'ready', snapshot: { value: 'restored' } },
          { type: 'done' },
        ];
        return {
          status: 200,
          headers: { get: () => 'application/x-ndjson' },
          body: new ReadableStream({
            start(controller) {
              controller.enqueue(
                new TextEncoder().encode(
                  frames.map((frame) => JSON.stringify(frame)).join('\n') +
                    '\n',
                ),
              );
              controller.close();
            },
          }),
        } as Response;
      });
      global.fetch = fetcher;
      try {
        const loaded = mode.endsWith('static')
          ? await runtime.instance.loadRemote<{ default: () => any }>(
              'alias/Card',
            )
          : undefined;
        const remote = loaded
          ? () => loaded.default
          : () => runtime.instance.loadRemote('alias/Card');
        const Component = mode.startsWith('factory')
          ? createReactRemote({ remote, instance: runtime.instance })
          : () => <ReactRemote remote={remote} instance={runtime.instance} />;
        const view = render(<Component />);
        await screen.findByText('service HTML');
        await waitFor(() => expect(hydrate).toHaveBeenCalledTimes(1));
        expect(localRender).not.toHaveBeenCalled();
        expect(runtime.loadEntry).not.toHaveBeenCalled();
        expect(loadServiceClient).toHaveBeenLastCalledWith(
          client,
          runtime.instance,
        );
        expect(fetcher).toHaveBeenCalledTimes(1);
        await act(async () => view.unmount());
        await waitFor(() => expect(destroy).toHaveBeenCalledTimes(1));
      } finally {
        global.fetch = originalFetch;
        delete window.__MF_BRIDGE_SSR__;
      }
    },
  );

  it('forwards credentials, merged headers, and custom fetch in direct: true mode and preloads client chunks in parallel', async () => {
    delete window.__MF_BRIDGE_SSR__;
    document.head.innerHTML = '';
    const hydrate = rs.fn(({ dom }: { dom: HTMLElement }) => {
      dom.dataset.hydrated = 'true';
    });
    const destroy = rs.fn();
    const localRender = rs.fn();
    const runtime = snapshotRuntime({
      module: { default: () => ({ hydrate, destroy, render: localRender }) },
      render: 'bridge',
      servicePath: '_modern/mf/service/Card',
    });
    (runtime.snapshot as any).publicPath = 'https://cdn.producer.test/';
    (runtime.snapshot as any).remoteEntry = 'vmok-remote-entry.js';
    (runtime.snapshot.modules[0] as any).assets = {
      js: {
        sync: ['static/js/lib-router.js', 'static/js/expose-Card.js'],
        async: [],
      },
      css: { sync: ['static/css/Card.css'], async: [] },
    };
    const customFetch = rs.fn(
      async (url: RequestInfo | URL, init?: RequestInit) => {
        expect(String(url)).toBe(
          'https://service.test/_modern/mf/service/Card',
        );
        expect(init?.credentials).toBe('include');
        expect(init?.headers).toMatchObject({
          'x-global-auth': 'global-1',
          'x-service-tenant': 'tenant-a',
          'content-type': 'application/json',
        });
        // Parallel <link rel="preload"> hints must already be in document.head when POST fires!
        const preloadHrefs = Array.from(
          document.head.querySelectorAll('link[rel="preload"]'),
        ).map((el) => el.getAttribute('href'));
        expect(preloadHrefs).toEqual(
          expect.arrayContaining([
            'https://cdn.producer.test/vmok-remote-entry.js',
            'https://cdn.producer.test/static/js/lib-router.js',
            'https://cdn.producer.test/static/js/expose-Card.js',
            'https://cdn.producer.test/static/css/Card.css',
          ]),
        );
        const body = JSON.parse(init!.body as string);
        const frames = [
          {
            type: 'meta',
            protocol: BRIDGE_PRODUCER_PROTOCOL,
            buildVersion: 'direct-build',
            client: {
              name: runtime.name,
              expose: './Card',
              snapshot: { ...runtime.snapshot, buildVersion: 'direct-build' },
            },
            identifierPrefix: body.request.identifierPrefix,
            hydration: 'progressive',
          },
          { type: 'html', html: '<p>direct authed HTML</p>' },
          { type: 'ready', snapshot: { ok: true } },
          { type: 'done' },
        ];
        return {
          status: 200,
          headers: { get: () => 'application/x-ndjson' },
          body: new ReadableStream({
            start(controller) {
              controller.enqueue(
                new TextEncoder().encode(
                  frames.map((frame) => JSON.stringify(frame)).join('\n') +
                    '\n',
                ),
              );
              controller.close();
            },
          }),
        } as unknown as Response;
      },
    );
    runtime.instance.registerPlugins([
      bridgeServicePlugin({
        direct: true,
        credentials: 'include',
        headers: {
          'x-global-auth': 'global-1',
          'x-service-tenant': 'default',
        },
        services: {
          'alias/Card': {
            headers: { 'x-service-tenant': 'tenant-a' },
            fetch: customFetch as unknown as typeof fetch,
          },
        },
      }),
    ]);
    rs.mocked(loadServiceClient).mockResolvedValue({
      factory: () => ({ hydrate, destroy, render: localRender }),
      release: rs.fn(),
    });
    try {
      const view = render(
        <ReactRemote
          remote={() => runtime.instance.loadRemote('alias/Card')}
          instance={runtime.instance}
        />,
      );
      await screen.findByText('direct authed HTML');
      await waitFor(() => expect(hydrate).toHaveBeenCalledTimes(1));
      expect(customFetch).toHaveBeenCalledTimes(1);
      expect(runtime.loadEntry).not.toHaveBeenCalled();
      await act(async () => view.unmount());
      await waitFor(() => expect(destroy).toHaveBeenCalledTimes(1));
    } finally {
      document.head.innerHTML = '';
      delete window.__MF_BRIDGE_SSR__;
    }
  });

  it('intercepts Service loadRemote without downloading remoteEntry even on legacy MF 2.x Host runtimes lacking beforeLoadRemote', async () => {
    delete window.__MF_BRIDGE_SSR__;
    const hydrate = rs.fn();
    const destroy = rs.fn();
    const localRender = rs.fn();
    const runtime = snapshotRuntime({
      module: { default: () => ({ hydrate, destroy, render: localRender }) },
      render: 'bridge',
      servicePath: 'producer/render',
    });
    // Simulate an MF 2.x / @vmok/runtime Host instance lacking `beforeLoadRemote`:
    // remove `beforeLoadRemote` during plugin registration so `bridgeServicePlugin`
    // installs its MF 2.x `loadEntry` / `getModuleFactory` fallback, then stub an
    // inert `emit` so v3's `RemoteHandler.loadRemote` behaves like MF 2.x.
    delete (runtime.instance.remoteHandler.hooks.lifecycle as any)
      .beforeLoadRemote;
    // Remove snapshotRuntime's test `loadEntry` override so only `bridgeServicePlugin`'s
    // legacy `loadEntry` prevents real network `<script>` evaluation.
    runtime.instance.remoteHandler.hooks.lifecycle.loadEntry.removeAll();
    runtime.instance.registerPlugins([
      bridgeServicePlugin({
        direct: true,
        credentials: 'include',
      }),
    ]);
    (runtime.instance.remoteHandler.hooks.lifecycle as any).beforeLoadRemote = {
      emit: async () => undefined,
    };
    const customFetch = rs.fn(
      async (_url: RequestInfo | URL, init?: RequestInit) => {
        expect(init?.credentials).toBe('include');
        const body = JSON.parse(init!.body as string);
        const frames = [
          {
            type: 'meta',
            protocol: BRIDGE_PRODUCER_PROTOCOL,
            buildVersion: 'legacy-host-build',
            client: {
              name: runtime.name,
              expose: './Card',
              snapshot: {
                ...runtime.snapshot,
                buildVersion: 'legacy-host-build',
              },
            },
            identifierPrefix: body.request.identifierPrefix,
            hydration: 'progressive',
          },
          { type: 'html', html: '<p>legacy host streaming HTML</p>' },
          { type: 'ready', snapshot: {} },
          { type: 'done' },
        ];
        return {
          status: 200,
          headers: { get: () => 'application/x-ndjson' },
          body: new ReadableStream({
            start(controller) {
              controller.enqueue(
                new TextEncoder().encode(
                  frames.map((frame) => JSON.stringify(frame)).join('\n') +
                    '\n',
                ),
              );
              controller.close();
            },
          }),
        } as unknown as Response;
      },
    );
    const originalFetch = global.fetch;
    global.fetch = customFetch as unknown as typeof fetch;
    rs.mocked(loadServiceClient).mockResolvedValue({
      factory: () => ({ hydrate, destroy, render: localRender }),
      release: rs.fn(),
    });
    try {
      const view = render(
        <ReactRemote
          remote={() => runtime.instance.loadRemote('alias/Card')}
          instance={runtime.instance}
        />,
      );
      await screen.findByText('legacy host streaming HTML');
      await waitFor(() => expect(hydrate).toHaveBeenCalledTimes(1));
      // Host loadEntry must NEVER have been invoked before Service POST!
      expect(runtime.loadEntry).not.toHaveBeenCalled();
      expect(customFetch).toHaveBeenCalledTimes(1);
      await act(async () => view.unmount());
      await waitFor(() => expect(destroy).toHaveBeenCalledTimes(1));
    } finally {
      global.fetch = originalFetch;
      delete window.__MF_BRIDGE_SSR__;
    }
  });

  it('supports MF 2.x / Vmok v1 runtimes lacking afterLoadRemote and beforeLoadRemote with mixed Service (./App) and ordinary (.) exposes', async () => {
    delete window.__MF_BRIDGE_SSR__;
    const hydrate = rs.fn();
    const destroy = rs.fn();
    const localRender = rs.fn();
    const runtime = snapshotRuntime({
      module: { default: () => ({ hydrate, destroy, render: localRender }) },
      render: 'bridge',
      servicePath: '_modern/mf/service/App',
    });
    // Configure mixed exposes: Service `./App` + non-Service root `.` descriptor
    runtime.snapshot.modules = [
      {
        moduleName: 'App',
        modulePath: './App',
        render: 'bridge',
        servicePath: '_modern/mf/service/App',
        assets: { js: { sync: [], async: [] }, css: { sync: [], async: [] } },
      },
      {
        moduleName: '.',
        modulePath: '.',
        assets: { js: { sync: [], async: [] }, css: { sync: [], async: [] } },
      },
    ];

    // Simulate a legacy MF 2.x / Vmok v1 instance that has NEITHER `afterLoadRemote`
    // NOR `beforeLoadRemote` on `remoteHandler.hooks.lifecycle`, even when
    // `bridgeProvenancePlugin().apply(instance)` ran via `registerGlobalPlugins`.
    delete (runtime.instance.remoteHandler.hooks.lifecycle as any)
      .afterLoadRemote;
    delete (runtime.instance.remoteHandler.hooks.lifecycle as any)
      .beforeLoadRemote;
    runtime.instance.remoteHandler.hooks.lifecycle.loadEntry.removeAll();

    // Explicitly simulate `ensureGlobalBridgeProvenance()` applying to the legacy instance:
    const appliedHooks = bridgeProvenancePlugin().apply!(runtime.instance);
    expect(appliedHooks).toEqual({});
    expect(hasBridgeProvenance(runtime.instance)).toBe(false);

    runtime.instance.registerPlugins([
      bridgeServicePlugin({
        direct: true,
        credentials: 'include',
      }),
    ]);

    // Stub inert v3 lifecycle emitters so RemoteHandler.loadRemote executes like MF 2.x.
    (runtime.instance.remoteHandler.hooks.lifecycle as any).beforeLoadRemote = {
      emit: async () => undefined,
    };
    (runtime.instance.remoteHandler.hooks.lifecycle as any).afterLoadRemote = {
      emit: async () => undefined,
    };

    const loadScriptSpy = rs
      .spyOn(require('@module-federation/sdk'), 'loadScript')
      .mockImplementation(async () => {
        (globalThis as any)[runtime.name] = {
          init: rs.fn(),
          get: rs.fn(async (expose: string) => {
            expect(expose).toBe('.');
            return () => ({ descriptor: 'root-descriptor' });
          }),
        };
      });

    const customFetch = rs.fn(
      async (url: RequestInfo | URL, init?: RequestInit) => {
        expect(String(url)).toBe('https://service.test/_modern/mf/service/App');
        expect(init?.credentials).toBe('include');
        const body = JSON.parse(init!.body as string);
        const frames = [
          {
            type: 'meta',
            protocol: BRIDGE_PRODUCER_PROTOCOL,
            buildVersion: 'mixed-legacy-build',
            client: {
              name: runtime.name,
              expose: './App',
              snapshot: {
                ...runtime.snapshot,
                buildVersion: 'mixed-legacy-build',
              },
            },
            identifierPrefix: body.request.identifierPrefix,
            hydration: 'progressive',
          },
          { type: 'html', html: '<p>mixed legacy streaming HTML</p>' },
          { type: 'ready', snapshot: {} },
          { type: 'done' },
        ];
        return {
          status: 200,
          headers: { get: () => 'application/x-ndjson' },
          body: new ReadableStream({
            start(controller) {
              controller.enqueue(
                new TextEncoder().encode(
                  frames.map((frame) => JSON.stringify(frame)).join('\n') +
                    '\n',
                ),
              );
              controller.close();
            },
          }),
        } as unknown as Response;
      },
    );
    const originalFetch = global.fetch;
    global.fetch = customFetch as unknown as typeof fetch;
    rs.mocked(loadServiceClient).mockResolvedValue({
      factory: () => ({ hydrate, destroy, render: localRender }),
      release: rs.fn(),
    });
    try {
      // 1. Service expose `./App` on mixed remote must NOT download remoteEntry.js
      //    and must resolve identity via `Symbol.for('mf_module_id')`!
      const view = render(
        <ReactRemote
          remote={() => runtime.instance.loadRemote('alias/App')}
          instance={runtime.instance}
        />,
      );
      await screen.findByText('mixed legacy streaming HTML');
      await waitFor(() => expect(hydrate).toHaveBeenCalledTimes(1));
      expect(loadScriptSpy).not.toHaveBeenCalled();
      expect(runtime.loadEntry).not.toHaveBeenCalled();
      expect(customFetch).toHaveBeenCalledTimes(1);

      // 2. Subsequent load of non-Service root expose `.` lazily falls back to real entry!
      const rootMod = await runtime.instance.loadRemote<{
        descriptor: string;
      }>('alias');
      expect(rootMod).toMatchObject({ descriptor: 'root-descriptor' });
      expect(loadScriptSpy).toHaveBeenCalledTimes(1);
      expect((globalThis as any)[runtime.name].init).toHaveBeenCalledTimes(1);

      await act(async () => view.unmount());
      await waitFor(() => expect(destroy).toHaveBeenCalledTimes(1));
    } finally {
      loadScriptSpy.mockRestore();
      delete (globalThis as any)[runtime.name];
      global.fetch = originalFetch;
      delete window.__MF_BRIDGE_SSR__;
    }
  });

  it.each(['noSSR', 'csr-recovery'])(
    'keeps explicit %s independent of invalid Service endpoint configuration',
    async (mode) => {
      const runtime = snapshotRuntime({
        module: provider(),
        render: 'bridge',
        servicePath: '',
      });
      const originalFetch = global.fetch;
      const fetcher = rs.fn();
      global.fetch = fetcher;
      const originalLocation = location.href;
      if (mode === 'csr-recovery') history.replaceState(null, '', '?csr=1');
      try {
        const view = render(
          <ReactRemote
            remote={() => runtime.instance.loadRemote('alias/Card')}
            instance={runtime.instance}
            noSSR={mode === 'noSSR'}
          />,
        );
        await screen.findByText('platform bridge');
        expect(fetcher).not.toHaveBeenCalled();
        await act(async () => view.unmount());
      } finally {
        history.replaceState(null, '', originalLocation);
        global.fetch = originalFetch;
      }
    },
  );
});

describe('remote callback inputs', () => {
  it.each(['namespace', 'default', 'memo', 'forwardRef'])(
    'retains the exact preloaded %s without calling it outside React',
    async (kind) => {
      const Component =
        kind === 'memo'
          ? memo(Stateful)
          : kind === 'forwardRef'
            ? forwardRef<HTMLButtonElement, { label: string }>(
                (props, _ref) => <Stateful {...props} />,
              )
            : Stateful;
      const raw = Object.freeze({ default: Component });
      const runtime = snapshotRuntime({ module: raw, render: 'component' });
      const preloaded =
        await runtime.instance.loadRemote<typeof raw>('alias/Card');
      const loader = rs.fn(() =>
        kind === 'namespace' ? preloaded : preloaded!.default,
      );
      const Remote = createReactRemote<{ label: string }>({
        remote: loader,
        instance: runtime.instance,
      });
      const view = render(<Remote label="before" />);
      const button = await screen.findByRole('button', { name: 'before 0' });
      act(() => button.click());
      view.rerender(<Remote label="after" />);
      await screen.findByRole('button', { name: 'after 1' });
      expect(loader).toHaveBeenCalledTimes(1);
      expect(runtime.beforeRequest).toHaveBeenCalledTimes(1);
      expect(runtime.afterResolve).toHaveBeenCalledTimes(1);
      expect(preloaded).toBe(raw);
      expect(Object.getOwnPropertySymbols(raw)).toEqual([]);
    },
  );

  it('supports concurrent async namespace and default callbacks without resolving twice', async () => {
    const first = snapshotRuntime({ module: { default: () => <p>first</p> } });
    const second = snapshotRuntime({
      module: { default: () => <p>second</p> },
    });
    const a = rs.fn(() => first.instance.loadRemote('alias/Card'));
    const b = rs.fn(
      async () =>
        (await second.instance.loadRemote<{ default: React.ComponentType }>(
          'alias/Card',
        ))!.default,
    );
    render(
      <>
        <ReactRemote remote={a} instance={first.instance} />
        <ReactRemote remote={b} instance={second.instance} />
      </>,
    );
    await screen.findByText('first');
    await screen.findByText('second');
    for (const runtime of [first, second])
      expect(runtime.afterResolve).toHaveBeenCalledTimes(1);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
  });

  it('retries a rejected callback once with a fresh attempt', async () => {
    const errors = rs.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const runtime = snapshotRuntime({
        module: { default: () => <p>recovered callback</p> },
      });
      const loader = rs
        .fn()
        .mockRejectedValueOnce(new Error('callback failed'))
        .mockImplementation(() => runtime.instance.loadRemote('alias/Card'));
      render(
        <ReactRemote
          remote={loader}
          instance={runtime.instance}
          fallback={({ error, retry }) => (
            <button onClick={retry}>{error.message}</button>
          )}
        />,
      );
      const retry = await screen.findByRole('button', {
        name: 'callback failed',
      });
      act(() => retry.click());
      await screen.findByText('recovered callback');
      expect(loader).toHaveBeenCalledTimes(2);
      expect(runtime.afterResolve).toHaveBeenCalledTimes(1);
    } finally {
      errors.mockRestore();
    }
  });

  it('rejects a preloaded object belonging only to another runtime instance', async () => {
    const errors = rs.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const first = snapshotRuntime({
        module: { default: () => <p>wrong source</p> },
      });
      const second = snapshotRuntime({ module: { default: () => null } });
      const value = await first.instance.loadRemote('alias/Card');
      render(
        <ReactRemote
          remote={() => value}
          instance={second.instance}
          fallback={({ error }) => <p>{error.message}</p>}
        />,
      );
      await screen.findByText(
        /no MF module identity for this runtime instance/,
      );
      expect(second.afterResolve).not.toHaveBeenCalled();
    } finally {
      errors.mockRestore();
    }
  });

  it('keeps legacy namespace identity compatibility without requiring a sidecar', async () => {
    const raw = {
      default: () => <p>legacy namespace</p>,
      [Symbol.for('mf_module_id')]: 'shop/Card',
    };
    const runtime = remoteRuntime(raw);
    Object.defineProperty(
      runtime.instance.remoteHandler,
      'getLoadedRemoteInfo',
      {
        value: undefined,
      },
    );
    await runtime.loadRemote('shop/Card');
    const loader = rs.fn(() => raw);
    render(<ReactRemote remote={loader} instance={runtime.instance} />);
    await screen.findByText('legacy namespace');
    expect(loader).toHaveBeenCalledTimes(1);
    expect(runtime.getRemoteModuleAndOptions).toHaveBeenCalledTimes(1);
    expect(runtime.loadRemote).toHaveBeenCalledTimes(1);
  });

  it('renders a truly preloaded plain React component inline with host React Context and zero extra DOM wrapper', async () => {
    const HostThemeContext = React.createContext('default');
    const raw = {
      default: ({ label }: { label: string }) => {
        const theme = React.useContext(HostThemeContext);
        return (
          <p data-testid="inline-remote">
            {label}:{theme}
          </p>
        );
      },
    };
    const runtime = snapshotRuntime({ module: raw });
    const preloaded =
      await runtime.instance.loadRemote<typeof raw>('alias/Card');
    const loader = rs.fn(() => preloaded!.default);
    const { container } = render(
      <HostThemeContext.Provider value="dark">
        <ReactRemote
          remote={loader}
          instance={runtime.instance}
          props={{ label: 'weather' }}
        />
      </HostThemeContext.Provider>,
    );
    await screen.findByText('weather:dark');
    expect(container.querySelector('[data-mf-bridge]')).toBeNull();
    expect(container.firstElementChild?.getAttribute('data-testid')).toBe(
      'inline-remote',
    );
    expect(loader).toHaveBeenCalledTimes(1);
    expect(runtime.factory).toHaveBeenCalledTimes(1);
    expect(
      runtime.afterResolve.mock.calls.filter(
        ([args]) => args.expose === './Card',
      ),
    ).toHaveLength(1);
  });

  it.each(['namespace', 'default'])(
    'consumes a deferred plugin factory decorated %s',
    async (kind) => {
      const original = { default: () => <p>original export</p> };
      const Decorated = () => <p>decorated static import</p>;
      const decorated = Object.freeze({ default: Decorated });
      const runtime = snapshotRuntime({ module: original });
      runtime.instance.registerPlugins([
        {
          name: 'decorate-static-factory',
          onLoad: ({ exposeModuleFactory }) =>
            exposeModuleFactory
              ? () => {
                  exposeModuleFactory();
                  return decorated;
                }
              : undefined,
        },
      ]);
      const factory = await runtime.instance.loadRemote<() => typeof decorated>(
        'alias/Card',
        { loadFactory: false },
      );
      const preloaded = factory!();
      const loader = rs.fn(() =>
        kind === 'namespace' ? preloaded : preloaded.default,
      );
      render(<ReactRemote remote={loader} instance={runtime.instance} />);
      await screen.findByText('decorated static import');
      expect(loader).toHaveBeenCalledTimes(1);
      expect(runtime.afterResolve).toHaveBeenCalledTimes(1);
      expect(runtime.factory).toHaveBeenCalledTimes(1);
    },
  );

  it('identifies only the selected export of a synthetic interop namespace', async () => {
    const a = { default: () => <p>interop default</p> };
    const b = { default: () => <p>interop named</p> };
    const runtime = snapshotRuntime({ module: a });
    runtime.get.mockImplementation(
      (expose: string) => () => (expose === './Other' ? b : a),
    );
    await runtime.instance.loadRemote('alias/Card');
    await runtime.instance.loadRemote('alias/Other');
    const interop = Object.freeze({
      get default() {
        return a.default;
      },
      get Named() {
        return b.default;
      },
    });
    render(
      <>
        <ReactRemote remote={() => interop} instance={runtime.instance} />
        <ReactRemote
          remote={() => interop}
          exportName="Named"
          instance={runtime.instance}
        />
      </>,
    );
    await screen.findByText('interop default');
    await screen.findByText('interop named');
    expect(runtime.afterResolve).toHaveBeenCalledTimes(2);
  });

  it('renders runtime loader recovery values through callback inputs', async () => {
    const fallback = { default: () => <p>runtime callback recovery</p> };
    const runtime = snapshotRuntime({ module: {} });
    runtime.instance.registerPlugins([
      {
        name: 'recover-callback',
        errorLoadRemote: ({ lifecycle }) =>
          lifecycle === 'onLoad' ? fallback : undefined,
      },
    ]);
    const loader = rs.fn(() => runtime.instance.loadRemote('missing/Card'));
    render(<ReactRemote remote={loader} instance={runtime.instance} />);
    await screen.findByText('runtime callback recovery');
    expect(loader).toHaveBeenCalledTimes(1);
    expect(runtime.afterResolve).not.toHaveBeenCalled();
  });
});
