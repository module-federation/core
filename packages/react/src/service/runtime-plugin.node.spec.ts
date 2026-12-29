import { describe, expect, it, rstest } from '@rstest/core';
import { createInstance } from '@module-federation/enhanced/runtime';
import type { BridgeSSRMessage, BridgeSSRRequest } from '../types';
import { createBridgeServiceHandler } from './http.server';
import { BRIDGE_PRODUCER_PROTOCOL } from './protocol';
import bridgeServicePlugin from './runtime-plugin.node';

function createProducerFetch(label: string) {
  const calls: Array<{ url: string; moduleName?: string }> = [];
  const handler = createBridgeServiceHandler({
    buildVersion: `build-${label}`,
    async render(info: BridgeSSRRequest) {
      calls.push({ url: info.url, moduleName: info.moduleName });
      return {
        protocol: BRIDGE_PRODUCER_PROTOCOL,
        hydration: 'progressive' as const,
        abort() {},
        messages: new ReadableStream<BridgeSSRMessage>({
          start(controller) {
            controller.enqueue({
              type: 'html',
              html: `<div>${label}:${String(info.props.city)}</div>`,
            });
            controller.enqueue({
              type: 'ready',
              snapshot: { label, city: info.props.city },
            });
            controller.enqueue({ type: 'done' });
            controller.close();
          },
        }),
      };
    },
  });
  const customFetch = rstest.fn(
    async (input: RequestInfo | URL, init?: RequestInit) =>
      handler(new Request(input, init)),
  ) as unknown as typeof fetch;
  return { customFetch, calls };
}

function createSnapshotPlugin(
  remoteName: string,
  exposes: Array<{ name: string; path: string; servicePath: string }>,
) {
  return {
    name: `snapshot-${remoteName}`,
    loadSnapshot(args: any) {
      if (args.moduleInfo.name !== remoteName) return args;
      return {
        ...args,
        remoteSnapshot: {
          version: `https://${remoteName}.internal/mf-manifest.json`,
          buildVersion: '1.0.0',
          remoteEntry: 'remoteEntry.js',
          remoteEntryType: 'global',
          globalName: remoteName,
          publicPath: `https://${remoteName}.internal/`,
          serviceBaseUrl: `https://${remoteName}.internal/`,
          remotesInfo: {},
          shared: [],
          remoteTypes: '',
          remoteTypesZip: '',
          modules: exposes.map((item) => ({
            moduleName: item.name,
            modulePath: item.path,
            render: 'bridge',
            servicePath: item.servicePath,
            assets: {
              js: { sync: [], async: [] },
              css: { sync: [], async: [] },
            },
          })),
        },
      };
    },
  };
}

async function renderMessages(
  runtime: ReturnType<typeof createInstance>,
  id: string,
  city: string,
) {
  const remote = await runtime.loadRemote<{
    default: () => {
      renderStream: (info: BridgeSSRRequest) => Promise<{
        messages: ReadableStream<BridgeSSRMessage>;
      }>;
    };
  }>(id);
  const result = await remote!.default().renderStream({
    instanceId: `inst-${id}`,
    identifierPrefix: 'p-',
    url: 'https://host.edge/page',
    props: { city },
    signal: new AbortController().signal,
  });
  const reader = result.messages.getReader();
  const out: BridgeSSRMessage[] = [];
  while (true) {
    const next = await reader.read();
    if (next.done) break;
    out.push(next.value);
  }
  reader.releaseLock();
  return out;
}

describe('bridgeServicePlugin custom fetch and resolveFetch', () => {
  it('supports static per-service fetch bindings and distinguishes cache keys by function identity', async () => {
    const alpha = createProducerFetch('alpha');
    const beta = createProducerFetch('beta');

    const runtimeA = createInstance({
      name: 'host_static_fetch_a',
      remotes: [
        {
          name: 'weather',
          entry: 'https://weather.internal/mf-manifest.json',
        },
      ],
      shareStrategy: 'loaded-first',
      plugins: [
        createSnapshotPlugin('weather', [
          { name: 'App', path: './App', servicePath: '_modern/mf/service/App' },
        ]),
        bridgeServicePlugin({
          'weather/App': { fetch: alpha.customFetch },
        }),
      ],
    });

    const messagesA = await renderMessages(runtimeA, 'weather/App', 'Hangzhou');
    expect(messagesA).toContainEqual({
      type: 'html',
      html: '<div>alpha:Hangzhou</div>',
    });
    expect(alpha.customFetch).toHaveBeenCalledTimes(1);

    // Same runtime plugin with a dynamic services getter switching fetch binding
    let activeFetch = alpha.customFetch;
    const runtimeDynamic = createInstance({
      name: 'host_static_fetch_switch',
      remotes: [
        {
          name: 'weather',
          entry: 'https://weather.internal/mf-manifest.json',
        },
      ],
      shareStrategy: 'loaded-first',
      plugins: [
        createSnapshotPlugin('weather', [
          { name: 'App', path: './App', servicePath: '_modern/mf/service/App' },
        ]),
        bridgeServicePlugin(() => ({
          'weather/App': { fetch: activeFetch },
        })),
      ],
    });
    const first = await renderMessages(runtimeDynamic, 'weather/App', 'One');
    expect(first).toContainEqual({
      type: 'html',
      html: '<div>alpha:One</div>',
    });

    activeFetch = beta.customFetch;
    const second = await renderMessages(runtimeDynamic, 'weather/App', 'Two');
    expect(second).toContainEqual({
      type: 'html',
      html: '<div>beta:Two</div>',
    });
    expect(beta.customFetch).toHaveBeenCalledTimes(1);
  });

  it('supports dynamic resolveFetch via BridgeServicePluginOptions and remote/wildcard policy inheritance', async () => {
    const weatherSvc = createProducerFetch('weather-worker');
    const billingSvc = createProducerFetch('billing-worker');
    const seenContexts: Array<{
      id: string;
      remoteName: string;
      expose: string;
      url: string;
    }> = [];

    const runtime = createInstance({
      name: 'host_dynamic_resolve_fetch',
      remotes: [
        {
          name: 'weather',
          alias: 'forecast',
          entry: 'https://weather.internal/mf-manifest.json',
        },
        {
          name: 'billing',
          entry: 'https://billing.internal/mf-manifest.json',
        },
      ],
      shareStrategy: 'loaded-first',
      plugins: [
        createSnapshotPlugin('weather', [
          { name: 'App', path: './App', servicePath: '_modern/mf/service/App' },
        ]),
        createSnapshotPlugin('billing', [
          {
            name: 'Checkout',
            path: './Checkout',
            servicePath: '_modern/mf/service/Checkout',
          },
        ]),
        bridgeServicePlugin({
          resolveFetch(ctx) {
            seenContexts.push({
              id: ctx.id,
              remoteName: ctx.remoteName,
              expose: ctx.expose,
              url: ctx.url,
            });
            if (ctx.remoteName === 'billing') return billingSvc.customFetch;
            return undefined;
          },
          services: {
            weather: {
              fetch: weatherSvc.customFetch,
            },
          },
        }),
      ],
    });

    const billingMsgs = await renderMessages(
      runtime,
      'billing/Checkout',
      'Tokyo',
    );
    expect(billingMsgs).toContainEqual({
      type: 'html',
      html: '<div>billing-worker:Tokyo</div>',
    });

    // weather policy sets static fetch, while plugin-level resolveFetch runs first and falls back to binding.fetch when returning undefined
    const weatherMsgs = await renderMessages(
      runtime,
      'forecast/App',
      'Beijing',
    );
    expect(weatherMsgs).toContainEqual({
      type: 'html',
      html: '<div>weather-worker:Beijing</div>',
    });

    expect(seenContexts).toEqual([
      {
        id: 'billing/Checkout',
        remoteName: 'billing',
        expose: './Checkout',
        url: 'https://billing.internal/_modern/mf/service/Checkout',
      },
      {
        id: 'forecast/App',
        remoteName: 'weather',
        expose: './App',
        url: 'https://weather.internal/_modern/mf/service/App',
      },
    ]);
  });

  it('scopes module descriptor cache per FederationHost instance via WeakMap', async () => {
    const svcA = createProducerFetch('host-a');
    const svcB = createProducerFetch('host-b');
    let currentFetch = svcA.customFetch;
    const sharedPlugin = bridgeServicePlugin(() => ({
      'weather/App': { fetch: currentFetch },
    }));

    const runtimeA = createInstance({
      name: 'host_weakmap_a',
      remotes: [
        {
          name: 'weather',
          entry: 'https://weather.internal/mf-manifest.json',
        },
      ],
      shareStrategy: 'loaded-first',
      plugins: [
        createSnapshotPlugin('weather', [
          { name: 'App', path: './App', servicePath: '_modern/mf/service/App' },
        ]),
        sharedPlugin,
      ],
    });
    const runtimeB = createInstance({
      name: 'host_weakmap_b',
      remotes: [
        {
          name: 'weather',
          entry: 'https://weather.internal/mf-manifest.json',
        },
      ],
      shareStrategy: 'loaded-first',
      plugins: [
        createSnapshotPlugin('weather', [
          { name: 'App', path: './App', servicePath: '_modern/mf/service/App' },
        ]),
        sharedPlugin,
      ],
    });

    const msgA = await renderMessages(runtimeA, 'weather/App', 'Seoul');
    expect(msgA).toContainEqual({
      type: 'html',
      html: '<div>host-a:Seoul</div>',
    });

    currentFetch = svcB.customFetch;
    const msgB = await renderMessages(runtimeB, 'weather/App', 'Busan');
    expect(msgB).toContainEqual({
      type: 'html',
      html: '<div>host-b:Busan</div>',
    });
    expect(svcA.customFetch).toHaveBeenCalledTimes(1);
    expect(svcB.customFetch).toHaveBeenCalledTimes(1);
  });
});
