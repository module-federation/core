import { describe, expect, it, rstest } from '@rstest/core';
import {
  createBridgeServiceProxyHandler,
  type BridgeServiceProxyOptions,
} from './proxy';
import { BRIDGE_PRODUCER_PROTOCOL } from './protocol';

const moduleInfo = {
  'weather:https://build.test/mf-manifest.json': {
    buildVersion: 'v1',
    remoteEntry: 'remote.js',
    serviceBaseUrl: 'https://service.test/base/',
    serviceForwardHeaders: [
      'cookie',
      'authorization',
      'proxy-authorization',
      'x-api-key',
      'accept-language',
      'x-tt-*',
      'connection',
    ],
    modules: [
      {
        moduleName: '.',
        modulePath: '.',
        render: 'bridge' as const,
        servicePath: 'root',
      },
      {
        moduleName: 'nested/App',
        modulePath: './nested/App',
        render: 'bridge' as const,
        servicePath: 'nested%2FApp',
      },
    ],
  },
};

function post(
  path: string,
  id: string,
  headers: HeadersInit = { origin: 'https://host.test' },
  signal?: AbortSignal,
  page = 'https://host.test/page',
) {
  return new Request(`https://host.test/service/${path}`, {
    method: 'POST',
    headers,
    signal,
    body: JSON.stringify({
      protocol: BRIDGE_PRODUCER_PROTOCOL,
      request: {
        moduleName: id,
        url: page,
        instanceId: 'i',
        identifierPrefix: 'p',
        props: {},
        headers: { cookie: 'forged' },
      },
    }),
  });
}
const setup = (options: BridgeServiceProxyOptions) =>
  createBridgeServiceProxyHandler({
    moduleInfo,
    remotes: [{ name: 'weather' }],
    basePath: '/service',
    ...options,
  });

describe('WinterTC Service ingress', () => {
  it.each([
    ['weather/@root', 'weather/@root', 'root'],
    ['weather/nested/App', 'weather/nested/App', 'nested%2FApp'],
    ['weather/nested%2FApp', 'weather/nested/App', 'nested%2FApp'],
    ['weather%2Fnested%2FApp', 'weather/nested/App', 'nested%2FApp'],
  ])('streams a registered Service at %s', async (path, id, endpoint) => {
    const abort = new AbortController();
    let stream!: ReadableStreamDefaultController<Uint8Array>;
    const fetch = rstest.fn(async (_url: unknown, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      expect(headers.get('accept-language')).toBe('fr');
      expect(headers.get('x-tt-env')).toBe('test');
      for (const name of [
        'cookie',
        'authorization',
        'proxy-authorization',
        'x-api-key',
        'connection',
        'x-tt-hop',
      ])
        expect(headers.has(name)).toBe(false);
      expect(JSON.parse(String(init?.body)).request.headers).toEqual({
        'accept-language': 'fr',
        'x-tt-env': 'test',
      });
      expect(init?.redirect).toBe('manual');
      return new Response(
        new ReadableStream({
          start(controller) {
            stream = controller;
            controller.enqueue(Uint8Array.of(1));
            init?.signal?.addEventListener('abort', () =>
              controller.error(init.signal?.reason),
            );
          },
        }),
        {
          headers: {
            'content-type': 'text/x-component',
            'set-cookie': 'hidden=true',
          },
        },
      );
    });
    const request = post(
      path,
      id,
      {
        origin: 'https://host.test',
        'accept-language': 'fr',
        'x-tt-env': 'test',
        cookie: 'private',
        authorization: 'private',
        'proxy-authorization': 'private',
        'x-api-key': 'secret-api-key',
        connection: 'X-TT-Hop',
        'x-tt-hop': 'drop',
      },
      abort.signal,
    );
    const response = await setup({ fetch })(request);
    expect(fetch.mock.calls[0][0]).toBe(
      `https://service.test/base/${endpoint}`,
    );
    expect(response.headers.get('content-type')).toBe('text/x-component');
    expect(response.headers.has('set-cookie')).toBe(false);
    const reader = response.body!.getReader();
    expect((await reader.read()).value).toEqual(Uint8Array.of(1));
    stream.enqueue(Uint8Array.of(2));
    expect((await reader.read()).value).toEqual(Uint8Array.of(2));
    abort.abort(Error('disconnected'));
    await expect(reader.read()).rejects.toThrow('disconnected');
  });

  it('allows credentials only by exact names and supports trusted reverse proxies', async () => {
    const fetch = rstest.fn(async (_url: unknown, init?: RequestInit) => {
      expect(new Headers(init?.headers).get('cookie')).toBe('session=ok');
      expect(new Headers(init?.headers).has('authorization')).toBe(false);
      return new Response('{}\n', {
        headers: { 'content-type': 'application/x-ndjson' },
      });
    });
    const handler = setup({
      fetch,
      allowForwardHeaders: ['Cookie', 'auth*'],
      trustForwardedHeaders: true,
    });
    const response = await handler(
      post(
        'weather/@root',
        'weather',
        {
          referer: 'https://public.test/page',
          'x-forwarded-proto': 'https',
          'x-forwarded-host': 'public.test',
          cookie: 'session=ok',
          authorization: 'private',
        },
        undefined,
        'https://public.test/page',
      ),
    );
    expect(await response.text()).toBe('{}\n');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('fails closed for cross-origin, unknown, traversal and mismatched requests', async () => {
    const fetch = rstest.fn();
    const handler = setup({ fetch });
    expect(
      (
        await handler(
          post('weather', 'weather', {
            origin: 'https://host.test',
            'sec-fetch-site': 'cross-site',
          }),
        )
      ).status,
    ).toBe(403);
    expect((await handler(post('weather', 'weather', {}))).status).toBe(403);
    expect(
      (
        await handler(
          post('weather', 'weather', {
            origin: 'https://attacker.test',
            'x-forwarded-host': 'attacker.test',
            'x-forwarded-proto': 'https',
          }),
        )
      ).status,
    ).toBe(403);
    expect((await handler(post('unknown/App', 'unknown/App'))).status).toBe(
      400,
    );
    expect(
      (await handler(post('weather%2F..%2FApp', 'weather/App'))).status,
    ).toBe(400);
    expect((await handler(post('weather', 'unknown'))).status).toBe(400);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rejects unsafe Service paths and never follows redirects', async () => {
    const fetch = rstest.fn(async () =>
      Response.redirect('https://other.test/private'),
    );
    const invalid = setup({
      fetch,
      moduleInfo: {
        weather: {
          ...Object.values(moduleInfo)[0],
          modules: [
            {
              moduleName: '.',
              render: 'bridge',
              servicePath: '//other.test/private',
            },
          ],
        },
      },
    });
    expect((await invalid(post('weather', 'weather'))).status).toBe(502);
    expect(fetch).not.toHaveBeenCalled();
    expect((await setup({ fetch })(post('weather', 'weather'))).status).toBe(
      502,
    );
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('restricts authorized targets strictly to explicit remotes or instance remotes without expanding from moduleInfo or global snapshots', async () => {
    const extraModuleInfo = {
      ...moduleInfo,
      'secret:https://secret.test/mf-manifest.json': {
        buildVersion: 'v1',
        remoteEntry: 'remote.js',
        serviceBaseUrl: 'https://secret.test/base/',
        modules: [
          {
            moduleName: '.',
            modulePath: '.',
            render: 'bridge' as const,
            servicePath: 'root',
          },
        ],
      },
    };
    const fetch = rstest.fn(
      async () =>
        new Response('{}\n', {
          headers: { 'content-type': 'application/x-ndjson' },
        }),
    );

    // 1. Neither remotes nor instance -> default empty allowlist even if moduleInfo & globalThis.__FEDERATION__.moduleInfo are populated.
    const prevFed = (globalThis as Record<string, unknown>).__FEDERATION__;
    (globalThis as Record<string, unknown>).__FEDERATION__ = {
      moduleInfo: extraModuleInfo,
    };
    try {
      const noAuthHandler = createBridgeServiceProxyHandler({
        basePath: '/service',
        moduleInfo: extraModuleInfo,
        fetch,
      });
      expect((await noAuthHandler(post('weather', 'weather'))).status).toBe(
        400,
      );
      expect((await noAuthHandler(post('secret', 'secret'))).status).toBe(400);
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      if (prevFed === undefined) {
        delete (globalThis as Record<string, unknown>).__FEDERATION__;
      } else {
        (globalThis as Record<string, unknown>).__FEDERATION__ = prevFed;
      }
    }

    // 2. Explicit empty remotes: [] overrides instance remotes and moduleInfo.
    const fakeInstance = {
      options: { remotes: [{ name: 'weather' }] },
    } as unknown as NonNullable<BridgeServiceProxyOptions['instance']>;
    const emptyRemotesHandler = createBridgeServiceProxyHandler({
      basePath: '/service',
      remotes: [],
      instance: fakeInstance,
      moduleInfo: extraModuleInfo,
      fetch,
    });
    expect((await emptyRemotesHandler(post('weather', 'weather'))).status).toBe(
      400,
    );
    expect(fetch).not.toHaveBeenCalled();

    // 3. Explicit remotes uses moduleInfo only as metadata dictionary and blocks unlisted snapshots.
    const explicitRemotesHandler = createBridgeServiceProxyHandler({
      basePath: '/service',
      remotes: [{ name: 'weather' }],
      moduleInfo: extraModuleInfo,
      fetch,
    });
    expect(
      (await explicitRemotesHandler(post('weather', 'weather'))).status,
    ).toBe(200);
    expect(
      (await explicitRemotesHandler(post('secret', 'secret'))).status,
    ).toBe(400);
    expect(fetch).toHaveBeenCalledTimes(1);

    // 4. Instance without explicit remotes authorizes only instance.options.remotes.
    const instanceOnlyHandler = createBridgeServiceProxyHandler({
      basePath: '/service',
      instance: {
        options: { remotes: [{ name: 'weather' }] },
        remoteHandler: {
          getRemoteModuleAndOptions: async () => ({
            remoteMatchInfo: {
              expose: '.',
              remoteSnapshot: Object.values(moduleInfo)[0],
            },
          }),
        },
      } as unknown as NonNullable<BridgeServiceProxyOptions['instance']>,
      moduleInfo: extraModuleInfo,
      fetch,
    });
    expect((await instanceOnlyHandler(post('weather', 'weather'))).status).toBe(
      200,
    );
    expect((await instanceOnlyHandler(post('secret', 'secret'))).status).toBe(
      400,
    );
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('allows per-remote allowForwardHeaders: [] to tighten top-level credentials while undefined inherits top-level policy', async () => {
    const dualModuleInfo = {
      ...moduleInfo,
      'billing:https://billing.test/mf-manifest.json': {
        ...Object.values(moduleInfo)[0],
        serviceBaseUrl: 'https://billing.test/base/',
        serviceForwardHeaders: ['cookie', 'x-tt-env'],
      },
    };
    const seen: Record<string, Record<string, string>> = {};
    const fetch = rstest.fn(async (url: unknown, init?: RequestInit) => {
      const host = new URL(String(url)).hostname;
      seen[host] = JSON.parse(String(init?.body)).request.headers;
      return new Response('{}\n', {
        headers: { 'content-type': 'application/x-ndjson' },
      });
    });
    const handler = createBridgeServiceProxyHandler({
      basePath: '/service',
      moduleInfo: dualModuleInfo,
      remotes: [{ name: 'weather' }, { name: 'billing' }],
      allowForwardHeaders: ['cookie'],
      services: {
        weather: { allowForwardHeaders: [] },
        billing: { allowForwardHeaders: undefined },
      },
      fetch,
    });
    const reqHeaders = {
      origin: 'https://host.test',
      cookie: 'sid=secret',
      'x-tt-env': 'ppe_canary',
    };
    expect((await handler(post('weather', 'weather', reqHeaders))).status).toBe(
      200,
    );
    expect((await handler(post('billing', 'billing', reqHeaders))).status).toBe(
      200,
    );
    expect(seen['service.test']).toEqual({ 'x-tt-env': 'ppe_canary' });
    expect(seen['billing.test']).toEqual({
      cookie: 'sid=secret',
      'x-tt-env': 'ppe_canary',
    });
  });

  it('blocks x-api-key by default and rejects overly broad bare * and x-* manifest wildcards', async () => {
    const seen: Array<Record<string, string>> = [];
    const fetch = rstest.fn(async (_url: unknown, init?: RequestInit) => {
      seen.push(JSON.parse(String(init?.body)).request.headers);
      return new Response('{}\n', {
        headers: { 'content-type': 'application/x-ndjson' },
      });
    });

    // Bare '*' and bare 'x-*' must not forward arbitrary headers; x-api-key requires exact allowForwardHeaders opt-in.
    const wildcardHandler = createBridgeServiceProxyHandler({
      basePath: '/service',
      remotes: [{ name: 'weather' }],
      moduleInfo: {
        weather: {
          ...Object.values(moduleInfo)[0],
          serviceForwardHeaders: ['*', 'x-*', 'x-api-key', 'x-tt-*'],
        },
      },
      allowForwardHeaders: ['x-api-*'],
      fetch,
    });
    const res1 = await wildcardHandler(
      post('weather', 'weather', {
        origin: 'https://host.test',
        'x-api-key': 'top-secret',
        'x-random': 'should-drop',
        'x-tt-env': 'canary',
      }),
    );
    expect(res1.status).toBe(200);
    expect(seen[0]).toEqual({ 'x-tt-env': 'canary' });

    // Exact allowForwardHeaders: ['x-api-key'] opts in x-api-key.
    const explicitApiKeyHandler = createBridgeServiceProxyHandler({
      basePath: '/service',
      remotes: [{ name: 'weather' }],
      moduleInfo,
      allowForwardHeaders: ['X-API-Key'],
      fetch,
    });
    const res2 = await explicitApiKeyHandler(
      post('weather', 'weather', {
        origin: 'https://host.test',
        'x-api-key': 'approved-key',
      }),
    );
    expect(res2.status).toBe(200);
    expect(seen[1]).toEqual({ 'x-api-key': 'approved-key' });
  });

  it('enforces timeoutMs across header phase (504), streaming body hang, and client cancellation without timer leaks', async () => {
    // 1. Header phase timeout -> 504 + upstream signal aborted.
    let headerSignalAborted = false;
    const hungHeaderFetch = rstest.fn(
      (_url: unknown, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            headerSignalAborted = true;
            reject(init.signal?.reason);
          });
        }),
    );
    const headerTimeoutHandler = setup({
      fetch: hungHeaderFetch,
      timeoutMs: 25,
    });
    const headerTimeoutRes = await headerTimeoutHandler(
      post('weather', 'weather'),
    );
    expect(headerTimeoutRes.status).toBe(504);
    expect(headerSignalAborted).toBe(true);

    // 2. Streaming body hang after headers -> per-remote policy.timeoutMs overrides options.timeoutMs and aborts output stream.
    let bodySignalAborted = false;
    let bodyCancelled = false;
    const hungBodyFetch = rstest.fn(
      async (_url: unknown, init?: RequestInit) => {
        init?.signal?.addEventListener('abort', () => {
          bodySignalAborted = true;
        });
        return new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(new TextEncoder().encode('{"type":"meta"}\n'));
            },
            cancel() {
              bodyCancelled = true;
            },
          }),
          { headers: { 'content-type': 'application/x-ndjson' } },
        );
      },
    );
    const bodyTimeoutHandler = setup({
      fetch: hungBodyFetch,
      timeoutMs: 5000,
      services: { weather: { timeoutMs: 30 } },
    });
    const bodyRes = await bodyTimeoutHandler(post('weather', 'weather'));
    expect(bodyRes.status).toBe(200);
    const reader = bodyRes.body!.getReader();
    const first = await reader.read();
    expect(first.done).toBe(false);
    await expect(reader.read()).rejects.toThrow(/timed out/i);
    expect(bodySignalAborted).toBe(true);
    expect(bodyCancelled).toBe(true);

    // 3. Downstream cancel cleans up upstream without waiting for timeout.
    let cancelTriggered = false;
    let cancelSignalAborted = false;
    const cancelFetch = rstest.fn(async (_url: unknown, init?: RequestInit) => {
      init?.signal?.addEventListener('abort', () => {
        cancelSignalAborted = true;
      });
      return new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(Uint8Array.of(1));
          },
          cancel() {
            cancelTriggered = true;
          },
        }),
        { headers: { 'content-type': 'application/x-ndjson' } },
      );
    });
    const cancelHandler = setup({ fetch: cancelFetch, timeoutMs: 5000 });
    const cancelRes = await cancelHandler(post('weather', 'weather'));
    const cancelReader = cancelRes.body!.getReader();
    await cancelReader.read();
    await cancelReader.cancel(Error('consumer-closed'));
    expect(cancelTriggered).toBe(true);
    expect(cancelSignalAborted).toBe(true);

    // 4. Client abort preserves abort reason instead of returning 504.
    const clientAbort = new AbortController();
    const abortHandler = setup({
      fetch: (_url: unknown, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(init.signal?.reason);
          });
        }),
      timeoutMs: 5000,
    });
    const pending = abortHandler(
      post(
        'weather',
        'weather',
        { origin: 'https://host.test' },
        clientAbort.signal,
      ),
    );
    clientAbort.abort(Error('client-cancelled'));
    await expect(pending).rejects.toThrow('client-cancelled');
  });

  it('applies timeoutMs and client abort during async snapshot resolution and enforces default 30s timeout with zero config', async () => {
    // 1. Hung resolveSnapshot receives the request composite AbortSignal and times out at timeoutMs with 504.
    const neverFetch = rstest.fn();
    let markTimeoutEntered!: () => void;
    const timeoutEntered = new Promise<void>((resolve) => {
      markTimeoutEntered = resolve;
    });
    let timeoutSignal: AbortSignal | undefined;
    const hungResolveHandler = setup({
      fetch: neverFetch,
      timeoutMs: 25,
      resolveSnapshot: (_id, _remote, context) => {
        timeoutSignal = context.signal;
        markTimeoutEntered();
        return new Promise<never>(() => {});
      },
    });
    const pendingTimeout = hungResolveHandler(post('weather', 'weather'));
    await timeoutEntered;
    expect(timeoutSignal).toBeDefined();
    expect(timeoutSignal!.aborted).toBe(false);
    const hungResolveRes = await pendingTimeout;
    expect(hungResolveRes.status).toBe(504);
    expect(timeoutSignal!.aborted).toBe(true);
    expect(neverFetch).not.toHaveBeenCalled();

    // 2. Per-remote policy.timeoutMs also governs hung instance.remoteHandler.getRemoteModuleAndOptions.
    let instanceSignal: AbortSignal | undefined;
    const hungInstanceHandler = createBridgeServiceProxyHandler({
      basePath: '/service',
      instance: {
        options: { remotes: [{ name: 'weather' }] },
        remoteHandler: {
          getRemoteModuleAndOptions: ({ signal }: { signal?: AbortSignal }) => {
            instanceSignal = signal;
            return new Promise<never>(() => {});
          },
        },
      } as unknown as NonNullable<BridgeServiceProxyOptions['instance']>,
      timeoutMs: 5000,
      services: { weather: { timeoutMs: 25 } },
      fetch: neverFetch,
    });
    const hungInstanceRes = await hungInstanceHandler(
      post('weather', 'weather'),
    );
    expect(hungInstanceRes.status).toBe(504);
    expect(instanceSignal?.aborted).toBe(true);
    expect(neverFetch).not.toHaveBeenCalled();

    // 3. Client abort AFTER entering hung snapshot resolution propagates AbortSignal and exits immediately.
    const clientAbort = new AbortController();
    let markAbortEntered!: () => void;
    const abortEntered = new Promise<void>((resolve) => {
      markAbortEntered = resolve;
    });
    let abortSignal: AbortSignal | undefined;
    const abortResolveHandler = setup({
      fetch: neverFetch,
      timeoutMs: 5000,
      resolveSnapshot: (_id, _remote, context) => {
        abortSignal = context.signal;
        markAbortEntered();
        return new Promise<never>(() => {});
      },
    });
    const pendingAbort = abortResolveHandler(
      post(
        'weather',
        'weather',
        { origin: 'https://host.test' },
        clientAbort.signal,
      ),
    );
    await abortEntered;
    expect(abortSignal).toBeDefined();
    expect(abortSignal!.aborted).toBe(false);
    clientAbort.abort(Error('client-aborted-during-snapshot'));
    await expect(pendingAbort).rejects.toThrow(
      'client-aborted-during-snapshot',
    );
    expect(abortSignal!.aborted).toBe(true);
    expect(neverFetch).not.toHaveBeenCalled();

    // 4. Zero-config (no timeoutMs passed) defaults to 30_000ms and aborts hung snapshot/fetch with 504.
    rstest.useFakeTimers();
    try {
      let resolved = false;
      const defaultTimeoutHandler = setup({
        fetch: neverFetch,
        resolveSnapshot: () => new Promise<never>(() => {}),
      });
      const req = post('weather', 'weather');
      const resPromise = defaultTimeoutHandler(req).then((res) => {
        resolved = true;
        return res;
      });
      await rstest.advanceTimersByTimeAsync(29_999);
      expect(resolved).toBe(false);
      await rstest.advanceTimersByTimeAsync(1);
      const res = await resPromise;
      expect(res.status).toBe(504);
      expect(neverFetch).not.toHaveBeenCalled();
    } finally {
      rstest.useRealTimers();
    }
  });
});
