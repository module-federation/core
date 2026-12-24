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
      'accept-language',
      'x-*',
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
        'connection',
        'x-hop',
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
        connection: 'X-Hop',
        'x-hop': 'drop',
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
});
