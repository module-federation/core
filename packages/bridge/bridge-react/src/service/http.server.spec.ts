import { describe, expect, it, rstest } from '@rstest/core';
import {
  collectStream as collect,
  createHandlerFetch,
  createWorkTracker,
  makeSSRRequest,
} from '../ssr-stream/__tests__/harness';
import { createBridgeServiceHandler } from './http.server';
import { fetchBridgeService } from './fetch';
import { frames, BRIDGE_PRODUCER_PROTOCOL } from './protocol';
import type { BridgeSSRMessage, BridgeSSRRequest } from '../types';

const encoder = new TextEncoder();
const input = (signal = new AbortController().signal): BridgeSSRRequest =>
  makeSSRRequest({
    instanceId: 'app',
    identifierPrefix: 'prefix-',
    url: 'https://host.test/weather',
    props: { city: '北京' },
    signal,
  });
const messages: BridgeSSRMessage[] = [
  { type: 'html', html: '<div>晴\n天</div>' },
  { type: 'ready', snapshot: { initial: true } },
  { type: 'update', value: { temperature: 20 } },
  { type: 'done' },
];
function fixture(
  options: {
    cache?: boolean;
    delay?: number;
    invalid?: boolean;
    client?: import('./protocol').BridgeServiceClient;
  } = {},
) {
  let aborts = 0;
  const render = rstest.fn(async (info: BridgeSSRRequest) => ({
    protocol: BRIDGE_PRODUCER_PROTOCOL as typeof BRIDGE_PRODUCER_PROTOCOL,
    hydration: 'progressive' as const,
    client: options.client,
    messages: new ReadableStream<BridgeSSRMessage>({
      async start(controller) {
        controller.enqueue(messages[0]);
        controller.enqueue(messages[1]);
        if (options.delay)
          await new Promise((resolve) => setTimeout(resolve, options.delay));
        if (info.signal.aborted) {
          controller.error(info.signal.reason);
          return;
        }
        if (options.invalid) {
          controller.close();
          return;
        }
        controller.enqueue(messages[2]);
        controller.enqueue(messages[3]);
        controller.close();
      },
    }),
    abort() {
      aborts++;
    },
  }));
  const authorize = rstest.fn();
  const handler = createBridgeServiceHandler({
    buildVersion: 'build-1',
    render,
    authorize,
    ...(options.cache ? { cache: { maxAgeMs: 40, maxEntries: 2 } } : {}),
  });
  const fetcher = rstest.fn(
    createHandlerFetch(handler),
  ) as unknown as typeof fetch;
  const load = (info = input(), version = 'build-1') =>
    fetchBridgeService(info, {
      url: 'https://service.test/render',
      buildVersion: version,
      fetch: fetcher,
      timeoutMs: 1000,
    });
  return { render, authorize, load, handler, aborts: () => aborts };
}
describe('Service producer transport', () => {
  it('tracks the original HTTP transfer after abort and keeps ownership out of its payload', async () => {
    const { pending, work } = createWorkTracker();
    let rejectFetch!: (reason: Error) => void;
    const response = new Promise<Response>((_resolve, reject) => {
      rejectFetch = reject;
    });
    let body: any;
    const aborter = new AbortController();
    const result = fetchBridgeService(
      { ...input(aborter.signal), work },
      {
        url: 'https://service.test/render',
        buildVersion: 'build-1',
        fetch: (_url, init) => {
          body = JSON.parse(init!.body as string);
          return response;
        },
      },
    );
    expect(body.request).not.toHaveProperty('work');
    expect(body.request).not.toHaveProperty('signal');
    aborter.abort(Error('disconnected'));
    await expect(result).rejects.toThrow('disconnected');
    expect(pending.size).toBe(1);
    const transfer = [...pending];
    rejectFetch(Error('fetch cancellation completed'));
    await Promise.all(transfer);
    expect(pending.size).toBe(0);
  });

  it('decodes every UTF-8 byte split and distinguishes JSON separators from HTML newlines', async () => {
    const bytes = encoder.encode(
      messages.map((message) => JSON.stringify(message) + '\n').join(''),
    );
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const byte of bytes) controller.enqueue(new Uint8Array([byte]));
        controller.close();
      },
    });
    const reader = stream.getReader();
    const decoded = [];
    for await (const frame of frames(reader, 1000)) decoded.push(frame);
    expect(decoded).toEqual(messages);
  });
  it('returns at meta and delivers ready while HTTP is still running', async () => {
    const f = fixture({ delay: 80 });
    const result = await f.load();
    const reader = result.messages.getReader();
    expect((await reader.read()).value).toEqual(messages[0]);
    expect((await reader.read()).value).toEqual(messages[1]);
    expect(f.aborts()).toBe(0);
    expect((await reader.read()).value).toEqual(messages[2]);
    expect((await reader.read()).value).toEqual(messages[3]);
    expect((await reader.read()).done).toBe(true);
  });
  it('caches only successful transcripts, authenticates hits and isolates effective input', async () => {
    const f = fixture({ cache: true });
    expect(await collect((await f.load()).messages)).toEqual(messages);
    expect(await collect((await f.load()).messages)).toEqual(messages);
    expect(f.render).toHaveBeenCalledTimes(1);
    expect(f.authorize).toHaveBeenCalledTimes(2);
    await collect((await f.load({ ...input(), nonce: 'different' })).messages);
    expect(f.render).toHaveBeenCalledTimes(2);
    await new Promise((resolve) => setTimeout(resolve, 50));
    await collect((await f.load()).messages);
    expect(f.render).toHaveBeenCalledTimes(3);
  });
  it('renders the current producer even when the caller retains an older build identity', async () => {
    const f = fixture();
    const result = await f.load(input(), 'build-2');
    await collect(result.messages);
    expect(f.render).toHaveBeenCalledTimes(1);
  });
  it('forwards the producer selected client snapshot without sending a caller version', async () => {
    const client = {
      name: 'remote',
      expose: './App',
      snapshot: {
        buildVersion: 'new',
        version: 'https://service.test/mf-manifest.json',
        remoteTypes: '',
        remoteTypesZip: '',
        remotesInfo: {},
        shared: [],
        remoteEntry: 'remoteEntry.hash.js',
        remoteEntryType: 'global',
        globalName: 'remote',
        publicPath: 'https://service.test/',
        modules: [],
      },
    } as import('./protocol').BridgeServiceClient;
    const f = fixture({ client });
    let payload: any;
    const result = await fetchBridgeService(input(), {
      url: 'https://service.test/render',
      fetch: async (url, init) => {
        payload = JSON.parse(String(init?.body));
        return f.handler(new Request(url, init));
      },
    });
    expect(payload).not.toHaveProperty('buildVersion');
    expect(result.client).toEqual(client);
    await collect(result.messages);
  });

  it('keeps its timeout through the delayed body and cancels the renderer', async () => {
    const f = fixture({ delay: 100 });
    const result = await fetchBridgeService(input(), {
      url: 'https://service.test/render',
      buildVersion: 'build-1',
      timeoutMs: 15,
      fetch: async (url, init) => f.handler(new Request(url, init)),
    });
    await expect(collect(result.messages)).rejects.toThrow('timed out');
    expect(f.aborts()).toBeGreaterThan(0);
  });
  it('rejects truncation and never caches it', async () => {
    const f = fixture({ cache: true, invalid: true });
    for (let i = 0; i < 2; i++)
      await expect(collect((await f.load()).messages)).rejects.toThrow(
        'Truncated',
      );
    expect(f.render).toHaveBeenCalledTimes(2);
  });
  it('rejects unterminated JSON lines', async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('{"type":"done"}'));
        controller.close();
      },
    });
    await expect(
      (async () => {
        for await (const _ of frames(stream.getReader(), 100)) {
        }
      })(),
    ).rejects.toThrow('Truncated');
  });
});

describe('Service producer ownership', () => {
  const request = (signal: AbortSignal) => {
    const { signal: _signal, ...info } = input(signal);
    return new Request('https://service.test/render', {
      method: 'POST',
      body: JSON.stringify({
        protocol: BRIDGE_PRODUCER_PROTOCOL,
        buildVersion: 'build-1',
        request: info,
      }),
      signal,
    });
  };
  const tracker = createWorkTracker;

  it.each(
    (['render', 'snapshot'] as const).flatMap((stage) =>
      (['resolve', 'reject'] as const).map((settlement) => ({
        stage,
        settlement,
      })),
    ),
  )(
    'retains original $stage work after abort until it can $settlement',
    async ({ stage, settlement }) => {
      const { pending, work } = tracker();
      let resolve!: (value: any) => void;
      let reject!: (reason: Error) => void;
      const original = new Promise<any>((yes, no) => {
        resolve = yes;
        reject = no;
      });
      let entered!: () => void;
      const started = new Promise<void>((yes) => {
        entered = yes;
      });
      const raw = {
        stream: new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(encoder.encode('<p>ready</p>'));
            controller.close();
          },
        }),
        snapshot:
          stage === 'snapshot' ? original : Promise.resolve({ value: 'ready' }),
        abort: rstest.fn(),
      };
      const handler = createBridgeServiceHandler({
        buildVersion: 'build-1',
        render(info) {
          expect(info.work).toBe(work);
          entered();
          return stage === 'render' ? original : Promise.resolve(raw);
        },
      });
      const aborter = new AbortController();
      const response = handler(request(aborter.signal), { work });
      await started;
      const body =
        stage === 'snapshot'
          ? (await response).text().catch((error) => error)
          : undefined;
      aborter.abort(Error('disconnected'));
      if (stage === 'render') expect((await response).status).toBe(500);
      else expect(await body).toBeInstanceOf(Error);
      expect(pending.has(original)).toBe(true);
      const tasks = [...pending];
      if (settlement === 'reject')
        reject(Error('producer cancellation completed'));
      else resolve(stage === 'render' ? raw : { value: 'late snapshot' });
      await Promise.allSettled(tasks);
      expect(pending.size).toBe(0);
      if (settlement === 'resolve' || stage === 'snapshot')
        expect(raw.abort).toHaveBeenCalled();
    },
  );

  it('keeps request ownership out of response frames and transcript cache identity', async () => {
    const f = fixture({ cache: true });
    const first = await f.handler(request(new AbortController().signal), {
      work: tracker().work,
    });
    const text = await first.text();
    expect(text).toContain('"type":"done"');
    expect(text).not.toContain('"work"');
    expect(text).not.toContain('"track"');
    const second = await f.handler(request(new AbortController().signal), {
      work: tracker().work,
    });
    expect(second.headers.get('x-mf-bridge-cache')).toBe('hit');
    expect(await second.text()).toBe(text);
    expect(f.render).toHaveBeenCalledTimes(1);
  });

  it('retains a snapshot discovered when an already aborted renderer returns late', async () => {
    const { pending, work } = tracker();
    let finishRender!: (value: any) => void;
    let finishSnapshot!: (reason: Error) => void;
    const rendering = new Promise<any>((resolve) => {
      finishRender = resolve;
    });
    const snapshot = new Promise<unknown>((_resolve, reject) => {
      finishSnapshot = reject;
    });
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const handler = createBridgeServiceHandler({
      buildVersion: 'build-1',
      render() {
        entered();
        return rendering;
      },
    });
    const aborter = new AbortController();
    const response = handler(request(aborter.signal), { work });
    await started;
    aborter.abort(Error('disconnected'));
    expect((await response).status).toBe(500);
    finishRender({
      stream: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.close();
        },
      }),
      snapshot,
      abort() {},
    });
    await Promise.allSettled([...pending]);
    expect(pending.has(snapshot)).toBe(true);
    finishSnapshot(Error('late producer cancellation'));
    await Promise.allSettled([...pending]);
    expect(pending.size).toBe(0);
  });
});

describe('Service input and completion boundaries', () => {
  it('rejects non-serializable application props before calling the producer', async () => {
    const f = fixture();
    const result = f.load({ ...input(), props: { callback() {} } });
    await expect(result).rejects.toThrow('JSON serializable');
    expect(f.render).not.toHaveBeenCalled();
  });
  it.each(
    (
      [
        [{ type: 'ready', snapshot: {} }, { type: 'done' }],
        [
          { type: 'html', html: '<p>x</p>' },
          { type: 'update', value: {} },
          { type: 'done' },
        ],
        [messages[0], messages[1], messages[1], messages[3]],
        [...messages, messages[3]],
      ] as BridgeSSRMessage[][]
    ).map((sequence) => ({ sequence })),
  )(
    'rejects illegal producer ordering without caching it',
    async ({ sequence }) => {
      let calls = 0;
      const handler = createBridgeServiceHandler({
        buildVersion: 'build-1',
        cache: { maxAgeMs: 1000 },
        async render() {
          calls++;
          return {
            protocol: BRIDGE_PRODUCER_PROTOCOL,
            hydration: 'progressive' as const,
            abort() {},
            messages: new ReadableStream<BridgeSSRMessage>({
              start(controller) {
                for (const message of sequence) controller.enqueue(message);
                controller.close();
              },
            }),
          };
        },
      });
      for (let i = 0; i < 2; i++) {
        const result = await fetchBridgeService(input(), {
          url: 'https://service.test/render',
          buildVersion: 'build-1',
          fetch: (url, init) => handler(new Request(url, init)),
        });
        await expect(collect(result.messages)).rejects.toThrow();
      }
      expect(calls).toBe(2);
    },
  );
  it('does not cache a cancelled render and allows an independent retry to finish', async () => {
    const f = fixture({ cache: true, delay: 50 });
    const abort = new AbortController();
    const result = await f.load(input(abort.signal));
    const read = result.messages.getReader();
    await read.read();
    abort.abort(Error('unmounted'));
    await expect(read.read()).rejects.toThrow('unmounted');
    expect(await collect((await f.load()).messages)).toEqual(messages);
    expect(f.render).toHaveBeenCalledTimes(2);
  });

  it('partitions cached transcripts by server-selected dynamic buildVersion', async () => {
    let activeBuild = 'build-a';
    const render = rstest.fn(async () => ({
      protocol: BRIDGE_PRODUCER_PROTOCOL as typeof BRIDGE_PRODUCER_PROTOCOL,
      hydration: 'complete' as const,
      messages: new ReadableStream<BridgeSSRMessage>({
        start(controller) {
          controller.enqueue({ type: 'html', html: `<p>${activeBuild}</p>` });
          controller.enqueue({
            type: 'data',
            snapshot: { build: activeBuild },
          });
          controller.enqueue({ type: 'done' });
          controller.close();
        },
      }),
      abort() {},
    }));
    const handler = createBridgeServiceHandler({
      buildVersion: () => activeBuild,
      cache: { maxAgeMs: 60_000 },
      render,
    });
    const cacheHeaders: (string | null)[] = [];
    const fetchWithHeader = (async (
      url: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      const res = await handler(new Request(url, init));
      cacheHeaders.push(res.headers.get('x-mf-bridge-cache'));
      return res;
    }) as typeof fetch;

    const first = await collect(
      (
        await fetchBridgeService(input(), {
          url: 'https://service.test/render',
          fetch: fetchWithHeader,
        })
      ).messages,
    );
    const second = await collect(
      (
        await fetchBridgeService(input(), {
          url: 'https://service.test/render',
          fetch: fetchWithHeader,
        })
      ).messages,
    );
    activeBuild = 'build-b';
    const third = await collect(
      (
        await fetchBridgeService(input(), {
          url: 'https://service.test/render',
          fetch: fetchWithHeader,
        })
      ).messages,
    );

    expect(first[0]).toEqual({ type: 'html', html: '<p>build-a</p>' });
    expect(second[0]).toEqual({ type: 'html', html: '<p>build-a</p>' });
    expect(third[0]).toEqual({ type: 'html', html: '<p>build-b</p>' });
    expect(cacheHeaders).toEqual(['miss', 'hit', 'miss']);
    expect(render).toHaveBeenCalledTimes(2);
  });
});

describe('Service inbound body lifetime', () => {
  function request(body: ReadableStream<Uint8Array>, signal: AbortSignal) {
    return new Request('https://service.test/render', {
      method: 'POST',
      body,
      signal,
      duplex: 'half',
    } as RequestInit);
  }
  async function promptly<T>(result: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout>;
    try {
      return await Promise.race([
        result,
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(Error('handler kept waiting for body')),
            500,
          );
        }),
      ]);
    } finally {
      clearTimeout(timer!);
    }
  }
  it('rejects an already aborted request without locking its open body', async () => {
    const f = fixture();
    const aborter = new AbortController();
    aborter.abort(Error('already cancelled'));
    const body = new ReadableStream<Uint8Array>();
    await expect(
      promptly(f.handler(request(body, aborter.signal))),
    ).rejects.toThrow('already cancelled');
    expect(body.locked).toBe(false);
    expect(f.render).not.toHaveBeenCalled();
  });
  it('cancels a reader waiting after a partial body without the adapter closing the stream', async () => {
    const f = fixture();
    const aborter = new AbortController();
    let read!: () => void;
    const reading = new Promise<void>((resolve) => {
      read = resolve;
    });
    // Reader cancellation must unblock read even if the source cleanup stays pending.
    const cancel = rstest.fn(() => new Promise<void>(() => {}));
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('{"protocol":'));
      },
      pull() {
        read();
      },
      cancel,
    });
    const req = request(body, aborter.signal);
    const remove = rstest.spyOn(req.signal, 'removeEventListener');
    const result = f.handler(req);
    await reading;
    await Promise.resolve();
    expect(body.locked).toBe(true);
    const reason = Error('body cancelled');
    aborter.abort(reason);
    await expect(promptly(result)).rejects.toBe(reason);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(cancel).toHaveBeenCalledWith(reason);
    expect(body.locked).toBe(false);
    expect(remove).toHaveBeenCalledWith('abort', expect.any(Function));
    expect(f.render).not.toHaveBeenCalled();
  });
  it('unlocks and returns a bad request when the body itself errors', async () => {
    const f = fixture();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.error(Error('broken body'));
      },
    });
    const req = request(body, new AbortController().signal);
    const remove = rstest.spyOn(req.signal, 'removeEventListener');
    expect((await promptly(f.handler(req))).status).toBe(400);
    expect(body.locked).toBe(false);
    expect(remove).toHaveBeenCalledWith('abort', expect.any(Function));
    expect(f.render).not.toHaveBeenCalled();
  });
  it('renders a valid streamed request and unlocks the body', async () => {
    const f = fixture();
    const { signal, ...info } = input();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            JSON.stringify({
              protocol: BRIDGE_PRODUCER_PROTOCOL,
              buildVersion: 'build-1',
              request: info,
            }),
          ),
        );
        controller.close();
      },
    });
    const response = await f.handler(request(body, signal));
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('"type":"done"');
    expect(body.locked).toBe(false);
    expect(f.render).toHaveBeenCalledTimes(1);
  });
  it('forwards extended memoryRoute (initialEntries, initialIndex, initialState, basename) through the Service HTTP boundary', async () => {
    const f = fixture();
    const memoryRoute = {
      initialEntries: [
        '/home',
        {
          pathname: '/detail/42',
          search: '?tab=specs',
          state: { from: 'svc' },
        },
      ] as [
        string,
        { pathname: string; search: string; state: { from: string } },
      ],
      initialIndex: 1,
      basename: '/shop',
    };
    const result = await fetchBridgeService(
      { ...input(), memoryRoute },
      {
        url: 'http://service.test/render',
        fetch: ((url: string | URL | Request, init?: RequestInit) =>
          f.handler(new Request(url, init))) as typeof fetch,
      },
    );
    const messages = await collect(result.messages);
    expect(messages.at(-1)).toEqual({ type: 'done' });
    expect(f.render).toHaveBeenCalledWith(
      expect.objectContaining({ memoryRoute }),
    );
  });
});

describe('Pure static CSR direct mode & Producer CORS', () => {
  it('handles OPTIONS preflight and Origin allowlists when cors is configured, while defaulting to 405 without cors', async () => {
    const fDefault = fixture();
    const corsAllowlistHandler = createBridgeServiceHandler({
      buildVersion: 'build-1',
      cors: ['https://static-csr.test'],
      render: fDefault.render,
    });
    const cases = [
      {
        handler: fDefault.handler,
        method: 'OPTIONS',
        origin: 'https://static-csr.test',
        status: 405,
      },
      {
        handler: corsAllowlistHandler,
        method: 'OPTIONS',
        origin: 'https://static-csr.test',
        status: 204,
        acao: 'https://static-csr.test',
        vary: 'Origin',
      },
      {
        handler: corsAllowlistHandler,
        method: 'OPTIONS',
        origin: 'https://untrusted.test',
        status: 403,
      },
      {
        handler: corsAllowlistHandler,
        method: 'POST',
        origin: 'https://untrusted.test',
        status: 403,
      },
    ];
    for (const c of cases) {
      const res = await c.handler(
        new Request('https://service.test/render', {
          method: c.method,
          headers: {
            origin: c.origin,
            ...(c.method === 'POST'
              ? { 'content-type': 'application/json' }
              : {}),
          },
          ...(c.method === 'POST' ? { body: '{}' } : {}),
        }),
      );
      expect(res.status).toBe(c.status);
      if (c.acao) {
        expect(res.headers.get('access-control-allow-origin')).toBe(c.acao);
        expect(res.headers.get('access-control-allow-credentials')).toBe(
          'true',
        );
        expect(res.headers.get('access-control-allow-headers')).toContain(
          'x-mf-bridge-buffer-bytes',
        );
        expect(res.headers.get('vary')).toBe(c.vary);
      }
    }
    expect(fDefault.render).not.toHaveBeenCalled();

    // Preflight with custom headers (for example Authorization / X-Tenant) reflects allowed headers.
    const preflightWithCustomHeaders = await corsAllowlistHandler(
      new Request('https://service.test/render', {
        method: 'OPTIONS',
        headers: {
          origin: 'https://static-csr.test',
          'access-control-request-headers':
            'Authorization, X-Tenant-Id, content-type',
        },
      }),
    );
    expect(preflightWithCustomHeaders.status).toBe(204);
    expect(
      preflightWithCustomHeaders.headers.get(
        'access-control-allow-credentials',
      ),
    ).toBe('true');
    expect(
      preflightWithCustomHeaders.headers.get('access-control-allow-headers'),
    ).toContain('authorization');
    expect(
      preflightWithCustomHeaders.headers.get('access-control-allow-headers'),
    ).toContain('x-tenant-id');
    expect(preflightWithCustomHeaders.headers.get('vary')).toBe(
      'Origin, Access-Control-Request-Headers',
    );

    const result = await fetchBridgeService(input(), {
      url: 'https://service.test/render',
      serviceHeaders: { origin: 'https://static-csr.test' },
      fetch: async (url, init) => {
        const res = await corsAllowlistHandler(new Request(url, init));
        expect(res.headers.get('access-control-allow-origin')).toBe(
          'https://static-csr.test',
        );
        return res;
      },
    });
    expect((await collect(result.messages)).at(-1)).toEqual({ type: 'done' });
  });

  it.each([
    {
      stage: 'authorize' as const,
      body: 'Login required',
      status: 401,
      headers: {
        'www-authenticate': 'Bearer realm="mf"',
        vary: 'Authorization',
      } as Record<string, string>,
      expectedAcao: 'https://static-csr.test',
      expectedVary: 'Authorization, Origin',
      extraHeader: ['www-authenticate', 'Bearer realm="mf"'] as const,
    },
    {
      stage: 'validate' as const,
      body: 'Stale tenant state',
      status: 409,
      headers: {
        'x-custom-reason': 'tenant-mismatch',
        'access-control-allow-origin': 'https://override.test',
      } as Record<string, string>,
      expectedAcao: 'https://override.test',
      expectedVary: 'Origin',
      extraHeader: ['x-custom-reason', 'tenant-mismatch'] as const,
    },
  ])(
    'merges CORS headers onto custom $stage response while preserving callback headers',
    async ({
      stage,
      body,
      status,
      headers,
      expectedAcao,
      expectedVary,
      extraHeader,
    }) => {
      const f = fixture();
      const { signal: _signal, ...reqInfo } = input();
      const handler = createBridgeServiceHandler({
        buildVersion: 'build-1',
        cors: ['https://static-csr.test'],
        [stage]: () => new Response(body, { status, headers }),
        render: f.render,
      });
      const res = await handler(
        new Request('https://service.test/render', {
          method: 'POST',
          headers: {
            origin: 'https://static-csr.test',
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            protocol: BRIDGE_PRODUCER_PROTOCOL,
            request: reqInfo,
          }),
        }),
      );
      expect(res.status).toBe(status);
      expect(await res.text()).toBe(body);
      expect(res.headers.get('access-control-allow-origin')).toBe(expectedAcao);
      expect(res.headers.get('access-control-expose-headers')).toBe(
        'x-mf-bridge-cache',
      );
      expect(res.headers.get(extraHeader[0])).toBe(extraHeader[1]);
      expect(res.headers.get('vary')).toBe(expectedVary);
      expect(f.render).not.toHaveBeenCalled();
    },
  );

  it('enforces same-origin ingress by default in browser receiveBridgeService and allows cross-origin Producer when direct: true', async () => {
    const { JSDOM } = await import('jsdom');
    const { receiveBridgeService } = await import('./browser');
    const dom = new JSDOM(
      '<!doctype html><html><body><div id="csr-slot"></div></body></html>',
      { url: 'https://static-csr.test/' },
    );
    const prevWindow = globalThis.window;
    const prevDocument = globalThis.document;
    const prevLocation = globalThis.location;
    const prevMutationObserver = globalThis.MutationObserver;
    const prevFetch = globalThis.fetch;
    globalThis.window = dom.window as unknown as Window & typeof globalThis;
    globalThis.document = dom.window.document;
    globalThis.location = dom.window.location;
    globalThis.MutationObserver = dom.window.MutationObserver;
    try {
      const f = fixture();
      const corsHandler = createBridgeServiceHandler({
        buildVersion: 'build-1',
        cors: true,
        render: f.render,
      });
      globalThis.fetch = ((url: string | URL | Request, init?: RequestInit) =>
        corsHandler(new Request(url, init))) as typeof fetch;

      const element = dom.window.document.getElementById('csr-slot')!;
      // Default (`direct` omitted/false) rejects cross-origin Producer URL
      expect(() =>
        receiveBridgeService(
          element,
          'csr-1',
          {
            url: 'https://static-csr.test/',
            props: { city: '上海' },
            signal: new AbortController().signal,
          },
          {
            moduleName: 'weather/App',
            url: 'https://producer.test/_modern/mf/service/App',
          },
        ),
      ).toThrow('Browser Service ingress must be same-origin.');

      // Opt-in `direct: true` streams directly from cross-origin Producer
      const received = receiveBridgeService(
        element,
        'csr-1',
        {
          url: 'https://static-csr.test/',
          props: { city: '上海' },
          signal: new AbortController().signal,
        },
        {
          moduleName: 'weather/App',
          url: 'https://producer.test/_modern/mf/service/App',
          direct: true,
        },
      );
      await received.done;
      const ready = await received.session.ready!;
      expect(ready.snapshot).toEqual({ initial: true });
      expect(element.innerHTML).toContain('晴');
      received.release();
    } finally {
      globalThis.window = prevWindow;
      globalThis.document = prevDocument;
      globalThis.location = prevLocation;
      globalThis.MutationObserver = prevMutationObserver;
      globalThis.fetch = prevFetch;
      dom.window.close();
    }
  });

  it('resolves direct Producer URLs from loaded runtime snapshots for browser fallback mounts', async () => {
    const { default: bridgeServicePlugin } = await import('./runtime-plugin');
    const { getBridgeService, getDirectBridgeServiceUrl } =
      await import('./config');
    const remoteInfo = {
      name: 'weather',
      entry: 'https://producer.test/mf-manifest.json',
    };
    const instance = {
      options: {
        remotes: [
          { name: 'weather', alias: 'forecast', entry: remoteInfo.entry },
        ],
      },
      remoteHandler: {
        idToRemoteMap: {
          'forecast/App': { name: 'weather', expose: './App' },
        },
      },
      moduleCache: new Map([['weather', { remoteInfo }]]),
      snapshotHandler: {
        getGlobalRemoteInfo: () => ({
          remoteSnapshot: {
            serviceBaseUrl: 'https://producer.test/_modern/mf/service/',
            modules: [
              {
                moduleName: 'App',
                modulePath: './App',
                render: 'bridge',
                servicePath: 'App',
              },
            ],
          },
        }),
      },
    } as any;

    bridgeServicePlugin({ direct: true }).apply!(instance);

    const binding = getBridgeService(instance, 'forecast/App');
    expect(binding.direct).toBe(true);
    expect(binding.moduleName).toBe('forecast/App');
    expect(getDirectBridgeServiceUrl(instance, 'forecast/App')).toBe(
      'https://producer.test/_modern/mf/service/App',
    );
  });

  it('merges headers and serviceHeaders case-insensitively across layers without unioning forwardHeaders', async () => {
    const { registerBridgeServices, getBridgeService } =
      await import('./config');
    const instance = {
      options: {
        remotes: [
          {
            name: 'weather',
            alias: 'forecast',
            entry: 'https://producer.test/mf-manifest.json',
          },
        ],
      },
    } as any;

    registerBridgeServices(
      instance,
      {
        '*': {
          forwardHeaders: ['cookie', 'accept-language'],
          headers: { 'X-Base': 'root', 'Accept-Language': 'en' },
          serviceHeaders: {
            Authorization: 'Bearer base-secret',
            'X-Service-Trace': '1',
          },
        },
        weather: {
          headers: { 'accept-language': 'zh', 'x-remote': 'weather' },
          serviceHeaders: { 'x-tenant': 'eu' },
        },
        'forecast/App': {
          forwardHeaders: [],
          serviceHeaders: { authorization: 'Bearer override-secret' },
        },
      },
      { headers: { 'x-default': 'fallback' } },
    );

    const binding = getBridgeService(instance, 'forecast/App');
    expect(binding.headers).toEqual({
      'x-default': 'fallback',
      'X-Base': 'root',
      'accept-language': 'zh',
      'x-remote': 'weather',
    });
    expect(binding.serviceHeaders).toEqual({
      'X-Service-Trace': '1',
      'x-tenant': 'eu',
      authorization: 'Bearer override-secret',
    });
    expect(binding.forwardHeaders).toEqual([]);
  });
});

describe('Service cross-user cache (varyHeaders, forwardHeaders & cacheScope)', () => {
  const makePostRequest = (
    reqOverrides: Partial<BridgeSSRRequest> = {},
    outerHeaders: Record<string, string> = {},
    rawBody?: string,
  ) => {
    const { signal: _signal, ...base } = input();
    const requestPayload = { ...base, ...reqOverrides };
    return new Request('https://service.test/render', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...outerHeaders,
      },
      body:
        rawBody ??
        JSON.stringify({
          protocol: BRIDGE_PRODUCER_PROTOCOL,
          request: requestPayload,
        }),
    });
  };

  const makeSimpleRender = () =>
    rstest.fn(async (info: BridgeSSRRequest) => ({
      protocol: BRIDGE_PRODUCER_PROTOCOL as typeof BRIDGE_PRODUCER_PROTOCOL,
      hydration: 'complete' as const,
      messages: new ReadableStream<BridgeSSRMessage>({
        start(controller) {
          controller.enqueue({
            type: 'html',
            html: `<p>${info.headers?.['accept-language'] ?? 'default'}|${info.headers?.cookie ?? 'anon'}</p>`,
          });
          controller.enqueue({
            type: 'data',
            snapshot: { headers: info.headers ?? null },
          });
          controller.enqueue({ type: 'done' });
          controller.close();
        },
      }),
      abort() {},
    }));

  it('isolates cache entries by default (secure-by-default) when varyHeaders is omitted', async () => {
    const render = makeSimpleRender();
    const handler = createBridgeServiceHandler({
      buildVersion: 'build-1',
      forwardHeaders: ['cookie', 'accept-language'],
      cache: { maxAgeMs: 60_000 },
      render,
    });

    const resA = await handler(
      makePostRequest({}, { cookie: 'u=1', 'accept-language': 'en-US' }),
    );
    expect(resA.headers.get('x-mf-bridge-cache')).toBe('miss');
    expect(await resA.text()).toContain('en-US|u=1');

    const resB = await handler(
      makePostRequest({}, { cookie: 'u=2', 'accept-language': 'en-US' }),
    );
    expect(resB.headers.get('x-mf-bridge-cache')).toBe('miss');
    expect(await resB.text()).toContain('en-US|u=2');

    // Same user hits cache
    const resA2 = await handler(
      makePostRequest({}, { cookie: 'u=1', 'accept-language': 'en-US' }),
    );
    expect(resA2.headers.get('x-mf-bridge-cache')).toBe('hit');
    expect(await resA2.text()).toContain('en-US|u=1');

    // Body request.headers also stays strictly isolated by default
    const resBodyA = await handler(
      makePostRequest({ headers: { cookie: 'body=1' } }),
    );
    const resBodyB = await handler(
      makePostRequest({ headers: { cookie: 'body=2' } }),
    );
    expect(resBodyA.headers.get('x-mf-bridge-cache')).toBe('miss');
    expect(resBodyB.headers.get('x-mf-bridge-cache')).toBe('miss');
    expect(await resBodyA.text()).toContain('body=1');
    expect(await resBodyB.text()).toContain('body=2');
    expect(render).toHaveBeenCalledTimes(4);
  });

  it('shares cached renders across users via varyHeaders while passing full effectiveHeaders to validate and render on miss', async () => {
    const render = makeSimpleRender();
    const validate = rstest.fn();
    const handler = createBridgeServiceHandler({
      buildVersion: 'build-1',
      forwardHeaders: ['cookie', 'accept-language', 'x-gw-*'],
      cache: {
        maxAgeMs: 60_000,
        varyHeaders: ['Accept-Language', 'x-gw-*'],
      },
      validate,
      render,
    });

    // User A: miss, receives full headers including cookie in both validate and render
    const resA = await handler(
      makePostRequest(
        {},
        {
          cookie: 'session=user-a',
          'accept-language': 'en-US',
          'x-gw-region': 'sg',
          'x-unforwarded': 'ignored',
        },
      ),
    );
    expect(resA.headers.get('x-mf-bridge-cache')).toBe('miss');
    const bodyA = await resA.text();
    expect(bodyA).toContain('en-US|session=user-a');
    expect(validate).toHaveBeenLastCalledWith(
      expect.objectContaining({
        headers: {
          'accept-language': 'en-US',
          cookie: 'session=user-a',
          'x-gw-region': 'sg',
        },
      }),
      expect.any(Request),
    );
    expect(render).toHaveBeenLastCalledWith(
      expect.objectContaining({
        headers: {
          'accept-language': 'en-US',
          cookie: 'session=user-a',
          'x-gw-region': 'sg',
        },
      }),
    );

    // User B: different cookie, same varied headers -> cache hit!
    const resB = await handler(
      makePostRequest(
        {},
        {
          cookie: 'session=user-b',
          'accept-language': 'en-US',
          'x-gw-region': 'sg',
        },
      ),
    );
    expect(resB.headers.get('x-mf-bridge-cache')).toBe('hit');
    expect(await resB.text()).toBe(bodyA);
    expect(render).toHaveBeenCalledTimes(1);

    // User C: language changed -> cache miss
    const resC = await handler(
      makePostRequest(
        {},
        {
          cookie: 'session=user-c',
          'accept-language': 'zh-CN',
          'x-gw-region': 'sg',
        },
      ),
    );
    expect(resC.headers.get('x-mf-bridge-cache')).toBe('miss');
    expect(await resC.text()).toContain('zh-CN|session=user-c');
    expect(render).toHaveBeenCalledTimes(2);

    // User D: wildcard matched header changed -> cache miss
    const resD = await handler(
      makePostRequest(
        {},
        {
          cookie: 'session=user-d',
          'accept-language': 'en-US',
          'x-gw-region': 'us',
        },
      ),
    );
    expect(resD.headers.get('x-mf-bridge-cache')).toBe('miss');
    expect(await resD.text()).toContain('en-US|session=user-d');
    expect(render).toHaveBeenCalledTimes(3);
  });

  it('applies varyHeaders consistently across SSR Host body request.headers and outer HTTP forwardHeaders while preserving raw JSON precision', async () => {
    const render = makeSimpleRender();
    const handler = createBridgeServiceHandler({
      buildVersion: 'build-1',
      forwardHeaders: ['cookie', 'accept-language'],
      cache: {
        maxAgeMs: 60_000,
        varyHeaders: ['accept-language'],
      },
      render,
    });

    // SSR Host sends cookie & Accept-Language in JSON body request.headers
    const ssrA = await handler(
      makePostRequest({
        headers: { cookie: 'ssr-u=1', 'Accept-Language': 'en-US' },
      }),
    );
    expect(ssrA.headers.get('x-mf-bridge-cache')).toBe('miss');
    const textA = await ssrA.text();
    expect(textA).toContain('ssr-u=1');

    // SSR Host second user with different body cookie -> hit!
    const ssrB = await handler(
      makePostRequest({
        headers: { cookie: 'ssr-u=2', 'accept-language': 'en-US' },
      }),
    );
    expect(ssrB.headers.get('x-mf-bridge-cache')).toBe('hit');
    expect(await ssrB.text()).toBe(textA);

    // Direct browser request using outer HTTP headers (no body request.headers) hits the exact same entry!
    const directC = await handler(
      makePostRequest(
        {},
        { cookie: 'browser-u=3', 'accept-language': 'en-US' },
      ),
    );
    expect(directC.headers.get('x-mf-bridge-cache')).toBe('hit');
    expect(await directC.text()).toBe(textA);
    expect(render).toHaveBeenCalledTimes(1);

    // Body request.headers takes precedence over outer HTTP forwardHeaders case-insensitively
    const precedence = await handler(
      makePostRequest(
        { headers: { Cookie: 'body-cookie', 'Accept-Language': 'fr-FR' } },
        { cookie: 'outer-cookie', 'accept-language': 'de-DE' },
      ),
    );
    expect(precedence.headers.get('x-mf-bridge-cache')).toBe('miss');
    await precedence.text();
    expect(render).toHaveBeenLastCalledWith(
      expect.objectContaining({
        headers: { Cookie: 'body-cookie', 'Accept-Language': 'fr-FR' },
      }),
    );

    // Preserves raw JSON tokens like -0 vs 0 in props and never strips nested props.headers
    const { signal: _signal, ...base } = input();
    const rawNegZero = `{"protocol":${JSON.stringify(BRIDGE_PRODUCER_PROTOCOL)},"request":{"instanceId":${JSON.stringify(base.instanceId)},"identifierPrefix":${JSON.stringify(base.identifierPrefix)},"url":${JSON.stringify(base.url)},"headers":{"cookie":"u=1","accept-language":"ja-JP"},"props":{"zero":-0,"headers":{"nested":"a"}}}}`;
    const rawPosZero = `{"protocol":${JSON.stringify(BRIDGE_PRODUCER_PROTOCOL)},"request":{"instanceId":${JSON.stringify(base.instanceId)},"identifierPrefix":${JSON.stringify(base.identifierPrefix)},"url":${JSON.stringify(base.url)},"headers":{"cookie":"u=2","accept-language":"ja-JP"},"props":{"zero":0,"headers":{"nested":"a"}}}}`;
    const rawNestedDiff = `{"protocol":${JSON.stringify(BRIDGE_PRODUCER_PROTOCOL)},"request":{"instanceId":${JSON.stringify(base.instanceId)},"identifierPrefix":${JSON.stringify(base.identifierPrefix)},"url":${JSON.stringify(base.url)},"headers":{"cookie":"u=3","accept-language":"ja-JP"},"props":{"zero":-0,"headers":{"nested":"b"}}}}`;
    const rawNegZeroHit = `{"protocol":${JSON.stringify(BRIDGE_PRODUCER_PROTOCOL)},"request":{"instanceId":${JSON.stringify(base.instanceId)},"identifierPrefix":${JSON.stringify(base.identifierPrefix)},"url":${JSON.stringify(base.url)},"headers":{"cookie":"u=4","accept-language":"ja-JP"},"props":{"zero":-0,"headers":{"nested":"a"}}}}`;

    const r1 = await handler(makePostRequest({}, {}, rawNegZero));
    await r1.text();
    const r2 = await handler(makePostRequest({}, {}, rawPosZero));
    await r2.text();
    const r3 = await handler(makePostRequest({}, {}, rawNestedDiff));
    await r3.text();
    const r4 = await handler(makePostRequest({}, {}, rawNegZeroHit));
    await r4.text();

    expect(r1.headers.get('x-mf-bridge-cache')).toBe('miss');
    expect(r2.headers.get('x-mf-bridge-cache')).toBe('miss');
    expect(r3.headers.get('x-mf-bridge-cache')).toBe('miss');
    expect(r4.headers.get('x-mf-bridge-cache')).toBe('hit');
  });

  it('enforces auth-before-cache and partitions cache via authorize() cacheScope and context.cacheScope', async () => {
    const render = makeSimpleRender();
    const handler = createBridgeServiceHandler({
      buildVersion: 'build-1',
      cors: ['https://portal.test'],
      forwardHeaders: ['cookie'],
      cache: {
        maxAgeMs: 60_000,
        varyHeaders: [],
      },
      authorize(req) {
        const cookie = req.headers.get('cookie') || '';
        if (!cookie.includes('token=')) {
          return new Response('Unauthorized', { status: 401 });
        }
        const role = cookie.includes('admin') ? 'role:admin' : 'role:guest';
        return { cacheScope: role };
      },
      render,
    });

    // Admin A warms the admin bucket
    const adminA = await handler(
      makePostRequest(
        {},
        { origin: 'https://portal.test', cookie: 'token=a; admin' },
      ),
    );
    expect(adminA.status).toBe(200);
    expect(adminA.headers.get('x-mf-bridge-cache')).toBe('miss');
    const adminBody = await adminA.text();
    expect(adminBody).toContain('token=a; admin');

    // Unauthenticated request is rejected BEFORE cache lookup (with CORS headers)
    const unauth = await handler(
      makePostRequest({}, { origin: 'https://portal.test' }),
    );
    expect(unauth.status).toBe(401);
    expect(unauth.headers.get('access-control-allow-origin')).toBe(
      'https://portal.test',
    );
    expect(unauth.headers.get('x-mf-bridge-cache')).toBeNull();

    // Admin B hits admin bucket
    const adminB = await handler(
      makePostRequest(
        {},
        { origin: 'https://portal.test', cookie: 'token=b; admin' },
      ),
    );
    expect(adminB.headers.get('x-mf-bridge-cache')).toBe('hit');
    expect(await adminB.text()).toBe(adminBody);

    // Guest A does NOT hit admin bucket
    const guestA = await handler(
      makePostRequest(
        {},
        { origin: 'https://portal.test', cookie: 'token=c; guest' },
      ),
    );
    expect(guestA.headers.get('x-mf-bridge-cache')).toBe('miss');
    const guestBody = await guestA.text();
    expect(guestBody).toContain('token=c; guest');

    // Context cacheScope further partitions the same authorize role bucket
    const tenant1 = await handler(
      makePostRequest(
        {},
        { origin: 'https://portal.test', cookie: 'token=d; admin' },
      ),
      { cacheScope: 'tenant:1' },
    );
    expect(tenant1.headers.get('x-mf-bridge-cache')).toBe('miss');
    const tenant1Body = await tenant1.text();

    const tenant1Hit = await handler(
      makePostRequest(
        {},
        { origin: 'https://portal.test', cookie: 'token=e; admin' },
      ),
      { cacheScope: 'tenant:1' },
    );
    expect(tenant1Hit.headers.get('x-mf-bridge-cache')).toBe('hit');
    expect(await tenant1Hit.text()).toBe(tenant1Body);

    const tenant2 = await handler(
      makePostRequest(
        {},
        { origin: 'https://portal.test', cookie: 'token=f; admin' },
      ),
      { cacheScope: 'tenant:2' },
    );
    expect(tenant2.headers.get('x-mf-bridge-cache')).toBe('miss');
    await tenant2.text();

    expect(render).toHaveBeenCalledTimes(4);
  });

  it('rejects invalid forwardHeaders configuration and invalid cacheScope values', async () => {
    const render = makeSimpleRender();
    expect(() =>
      createBridgeServiceHandler({
        buildVersion: 'build-1',
        forwardHeaders: ['*'],
        render,
      }),
    ).toThrow(/forwardHeaders/);

    const badAuthHandler = createBridgeServiceHandler({
      buildVersion: 'build-1',
      authorize: () => ({ cacheScope: 123 as unknown as string }),
      render,
    });
    await expect(badAuthHandler(makePostRequest())).rejects.toThrow(
      /authorize\(\)/,
    );

    const normalHandler = createBridgeServiceHandler({
      buildVersion: 'build-1',
      render,
    });
    await expect(
      normalHandler(makePostRequest(), {
        cacheScope: 42 as unknown as string,
      }),
    ).rejects.toThrow(/cacheScope/);
  });
});
