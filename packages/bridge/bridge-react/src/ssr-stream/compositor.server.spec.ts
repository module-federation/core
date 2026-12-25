import { describe, expect, it, rstest } from '@rstest/core';
import { createWorkTracker, tick } from './__tests__/harness';
import {
  createBridgeSSRController,
  type BridgeSSRControllerOptions,
} from '../ssr';
import type {
  BridgeProviderInstance,
  BridgeSSRMessage,
  BridgeSSRRequest,
} from '../types';

const marker = '<template id="host-shell"></template>';
function setup(
  timeoutMs = 1000,
  signal?: AbortSignal,
  onError?: BridgeSSRControllerOptions['onError'],
  work?: BridgeSSRControllerOptions['work'],
) {
  return createBridgeSSRController({
    request: new Request('https://host.example/inventory/detail/42', {
      headers: { cookie: 'session=a' },
      signal,
    }),
    nonce: 'nonce-a',
    shellEndMarker: marker,
    identifierPrefix: 'host-',
    timeoutMs,
    onError,
    work,
  });
}
function producer() {
  let controller!: ReadableStreamDefaultController<BridgeSSRMessage>;
  let request: BridgeSSRRequest | undefined;
  let aborts = 0;
  const messages = new ReadableStream<BridgeSSRMessage>({
    start(value) {
      controller = value;
    },
  });
  const provider: BridgeProviderInstance = {
    render() {},
    destroy() {},
    async renderStream(info) {
      request = info;
      return {
        protocol: 'module-federation/bridge-ssr/producer/v1',
        hydration: 'complete',
        messages,
        abort() {
          aborts++;
        },
      };
    },
  };
  return {
    provider,
    html(html: string) {
      controller.enqueue({ type: 'html', html });
    },
    end() {
      controller.enqueue({ type: 'data', snapshot: { value: 'ready' } });
      controller.enqueue({ type: 'done' });
      controller.close();
    },
    get request() {
      return request;
    },
    get aborts() {
      return aborts;
    },
  };
}
function collect(controller: ReturnType<typeof setup>) {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  let inputController!: ReadableStreamDefaultController<Uint8Array>;
  let inputCancelled = false;
  const inputStream = new ReadableStream<Uint8Array>({
    start(c) {
      inputController = c;
    },
    cancel() {
      inputCancelled = true;
    },
  });
  const output = controller.processReadableStream(inputStream);
  const reader = output.getReader();
  let html = '';
  const done = (async () => {
    try {
      while (true) {
        const next = await reader.read();
        if (next.done) break;
        html += decoder.decode(next.value, { stream: true });
      }
      html += decoder.decode();
    } finally {
      reader.releaseLock();
    }
  })();
  return {
    input: {
      write(text: string) {
        inputController.enqueue(encoder.encode(text));
      },
      end(text?: string) {
        if (text) inputController.enqueue(encoder.encode(text));
        inputController.close();
      },
      get cancelled() {
        return inputCancelled;
      },
    },
    output,
    reader,
    done,
    get html() {
      return html;
    },
  };
}
describe('request-scoped Bridge composition', () => {
  it.each(['resolve', 'reject'] as const)(
    'retains original work after abort until its promises %s',
    async (settlement) => {
      const { pending, work } = createWorkTracker();
      const abort = new AbortController();
      const controller = setup(1000, abort.signal, undefined, work);
      let finishPreparation!: () => void;
      const preparation = new Promise<void>((resolve, reject) => {
        finishPreparation =
          settlement === 'resolve'
            ? resolve
            : () => reject(Error('preparation cancelled'));
      });
      const reserved = controller.context.reserve('preparing');
      const waiting = reserved.wait(preparation);
      const rejected = expect(waiting).rejects.toThrow('disconnected');
      let finishProducer!: () => void;
      const producerWork = new Promise<void>((resolve, reject) => {
        finishProducer =
          settlement === 'resolve'
            ? resolve
            : () => reject(Error('producer cancelled'));
      });
      const remote = producer();
      const renderStream = remote.provider.renderStream!;
      remote.provider.renderStream = (request) => {
        expect(request.work).toBe(work);
        request.work!.track(producerWork);
        return renderStream(request);
      };
      controller.context
        .reserve('rendering')
        .activate(() => remote.provider, { props: {} });
      await tick();
      abort.abort(new Error('disconnected'));
      await rejected;
      await tick();
      expect(pending.has(preparation)).toBe(true);
      expect(pending.has(producerWork)).toBe(true);
      finishPreparation();
      finishProducer();
      await tick();
      expect(pending.size).toBe(0);
    },
  );

  it('keeps the response open after Host EOF while a reserved loader becomes a Bridge', async () => {
    const controller = setup();
    const slot = controller.context.reserve('a');
    const live = collect(controller);
    let ended = false;
    void live.done.then(() => {
      ended = true;
    });
    live.input.end('<main><div id="a"></div></main>' + marker);
    await tick();
    expect(ended).toBe(false);
    const remote = producer();
    slot.activate(() => remote.provider, {
      basename: '/inventory',
      props: { title: 'Stock' },
    });
    remote.html('<p>actual remote content</p>');
    remote.end();
    await live.done;
    expect(live.html).toContain('actual remote content');
    expect(live.html.indexOf('<main>')).toBeLessThan(
      live.html.indexOf('.accept.apply'),
    );
    expect(remote.request).toMatchObject({
      basename: '/inventory',
      url: 'https://host.example/inventory/detail/42',
      headers: { cookie: 'session=a' },
      nonce: 'nonce-a',
      props: { title: 'Stock' },
    });
  });

  it('includes a new application after the Host shell and before EOF', async () => {
    const controller = setup();
    const live = collect(controller);
    live.input.write('<main>Host</main>' + marker);
    await tick();
    const remote = producer();
    controller.context
      .reserve('late')
      .activate(() => remote.provider, { props: {} });
    remote.html('<p>late remote</p>');
    remote.end();
    live.input.end('<div id="late"></div>');
    await live.done;
    expect(live.html).toContain('late remote');
  });

  it('releases ordinary components and CSR-only providers without a browser session', async () => {
    const controller = setup();
    const component = controller.context.reserve('component');
    const csr = controller.context.reserve('csr');
    component.skip();
    csr.activate(() => ({ render() {}, destroy() {} }), { props: {} });
    const live = collect(controller);
    live.input.end('<p>ordinary component HTML</p>' + marker);
    await live.done;
    expect(live.html).toContain('ordinary component HTML');
    expect(live.html).not.toContain('.accept.apply');
    expect(controller.getBootstrap()).not.toContain('"instanceIds"');
  });

  it('rejects a stalled preparation on its deadline so the Host can finish naturally', async () => {
    const controller = setup(20);
    const slot = controller.context.reserve('unknown');
    const live = collect(controller);
    live.input.write('<main>Host</main>' + marker);
    const preparing = slot.wait(new Promise<never>(() => {}));
    await expect(preparing).rejects.toThrow('timed out');
    live.input.end('<p>loader fallback</p>');
    await live.done;
    expect(live.html).toContain('loader fallback');
    expect(live.html).not.toContain('.accept.apply');
  });

  it('times out a selected stream without relying on the provider to close its reader', async () => {
    const controller = setup(20);
    const remote = producer();
    controller.context
      .reserve('a')
      .activate(() => remote.provider, { props: {} });
    const live = collect(controller);
    live.input.end('<div id="a"></div>' + marker);
    await live.done;
    expect(live.html).toContain('"type":"error"');
    expect(live.html).not.toContain('"type":"done"');
    expect(remote.aborts).toBeGreaterThan(0);
  });

  it('reports the original producer failure only to the server diagnostic callback', async () => {
    const error = Error('loader failed with private upstream details');
    const onError = rstest.fn(() => {
      throw Error('diagnostic destination unavailable');
    });
    const controller = setup(1000, undefined, onError);
    controller.context.reserve('failed-app').activate(
      () => ({
        render() {},
        destroy() {},
        async renderStream() {
          throw error;
        },
      }),
      { props: {} },
    );
    const live = collect(controller);
    live.input.end('<div id="failed-app"></div>' + marker);
    await live.done;
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(error, 'failed-app');
    expect(live.html).toContain('Bridge server rendering failed');
    expect(live.html).not.toContain(error.message);
    expect(live.html).not.toContain('diagnostic destination unavailable');
    expect(live.html).not.toContain('"type":"done"');
  });

  it('retains only HTTP status in the sanitized Host error frame', async () => {
    const error = Object.assign(Error('Service failure'), { status: 409 });
    error.message += ' Private upstream authentication details.';
    const onError = rstest.fn();
    const controller = setup(1000, undefined, onError);
    controller.context.reserve('service').activate(
      () => ({
        render() {},
        destroy() {},
        async renderStream() {
          throw error;
        },
      }),
      { props: {} },
    );
    const live = collect(controller);
    live.input.end('<div id="service"></div>' + marker);
    await live.done;
    expect(onError).toHaveBeenCalledWith(error, 'service');
    expect(live.html).toContain('"status":409');
    expect(live.html).not.toContain('Private upstream authentication');
    expect(live.html).not.toContain('"type":"done"');
  });

  it('aborts every selected renderer when the response closes', async () => {
    const controller = setup();
    const a = producer();
    const b = producer();
    controller.context.reserve('a').activate(() => a.provider, { props: {} });
    controller.context.reserve('b').activate(() => b.provider, { props: {} });
    const live = collect(controller);
    live.input.write('<div id="a"></div><div id="b"></div>' + marker);
    await tick();
    await live.reader.cancel(Error('Host response closed'));
    await live.done.catch(() => {});
    await tick();
    expect(a.aborts).toBeGreaterThan(0);
    expect(b.aborts).toBeGreaterThan(0);
    expect(live.input.cancelled).toBe(true);
  });

  it('closes the response and preparations when the request signal is cancelled', async () => {
    const request = new AbortController();
    const controller = setup(1000, request.signal);
    const pending = controller.context.reserve('pending');
    const waiting = pending.wait(new Promise<never>(() => {}));
    const live = collect(controller);
    live.input.write('<main>Host</main>' + marker);
    const reason = Error('navigation cancelled');
    request.abort(reason);
    await expect(live.done).rejects.toBe(reason);
    await expect(waiting).rejects.toBe(reason);
    expect(live.input.cancelled).toBe(true);
    expect(live.html).not.toContain('"type":"done"');
  });

  it('aborts a renderer result that resolves after its deadline', async () => {
    const controller = setup(20);
    let resolve!: (
      result: Awaited<
        ReturnType<NonNullable<BridgeProviderInstance['renderStream']>>
      >,
    ) => void;
    const rendered = new Promise<
      Awaited<ReturnType<NonNullable<BridgeProviderInstance['renderStream']>>>
    >((yes) => {
      resolve = yes;
    });
    let aborts = 0;
    controller.context.reserve('late').activate(
      () => ({
        render() {},
        destroy() {},
        renderStream: () => rendered,
      }),
      { props: {} },
    );
    const live = collect(controller);
    live.input.end('<div id="late"></div>' + marker);
    await live.done;
    resolve({
      stream: new ReadableStream<Uint8Array>(),
      snapshot: Promise.resolve({}),
      abort() {
        aborts++;
      },
    });
    await tick();
    expect(aborts).toBe(1);
    expect(live.html).toContain('"type":"error"');
    expect(live.html).not.toContain('"type":"done"');
  });

  it('composes Web ReadableStreams directly without node:stream via processReadableStream', async () => {
    const controller = createBridgeSSRController({
      request: new Request('https://host.example/edge/detail/7', {
        headers: { 'accept-language': 'zh-CN' },
      }),
      nonce: 'edge-nonce',
      shellEndMarker: marker,
      identifierPrefix: 'edge-host-',
      timeoutMs: 1000,
    });
    const remote = producer();
    controller.context.reserve('edge-slot').activate(() => remote.provider, {
      basename: '/edge',
      props: { city: 'Shanghai' },
    });

    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    const input = new ReadableStream<Uint8Array>({
      start(streamController) {
        streamController.enqueue(
          encoder.encode('<main><div id="edge-slot"></div></main>' + marker),
        );
        streamController.close();
      },
    });
    const output = controller.processReadableStream(input);
    remote.html('<p>Edge Worker HTML</p>');
    remote.end();

    const reader = output.getReader();
    let html = '';
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      html += decoder.decode(next.value, { stream: true });
    }
    html += decoder.decode();
    expect(html).toContain('<main><div id="edge-slot"></div></main>');
    expect(html).toContain('Edge Worker HTML');
    expect(html).toContain('"type":"done"');
    expect(remote.request).toMatchObject({
      basename: '/edge',
      url: 'https://host.example/edge/detail/7',
      nonce: 'edge-nonce',
      props: { city: 'Shanghai' },
    });
  });

  it('aborts upstream input and producers when processReadableStream reader cancels', async () => {
    const controller = createBridgeSSRController({
      request: new Request('https://host.example/edge/cancel'),
      shellEndMarker: marker,
      identifierPrefix: 'edge-host-',
      timeoutMs: 1000,
    });
    const remote = producer();
    controller.context
      .reserve('edge-slot')
      .activate(() => remote.provider, { props: {} });

    const encoder = new TextEncoder();
    let inputCancelled = false;
    const input = new ReadableStream<Uint8Array>({
      start(streamController) {
        streamController.enqueue(encoder.encode('<main>Host</main>' + marker));
      },
      cancel() {
        inputCancelled = true;
      },
    });
    const output = controller.processReadableStream(input);
    const reader = output.getReader();
    await reader.read();
    await reader.cancel(new Error('edge client disconnected'));
    await tick();
    expect(remote.aborts).toBeGreaterThan(0);
    expect(inputCancelled).toBe(true);
  });
});

describe('standard Bridge SSR TransformStream', () => {
  it.each([1, 2, 3, 512])(
    'holds the document tail across %i-byte slices',
    async (chunkSize) => {
      const controller = createBridgeSSRController({
        identifierPrefix: 'host-',
      });
      const remote = producer();
      controller.context.register('a', () => remote.provider, { props: {} });
      controller.context.registerStyles('a', ['/remote.css']);
      const bytes = new TextEncoder().encode(
        '<HTML><HEAD><script>const test = "</head></body>";</script></HEAD><BODY><div id="a">🌿</div></BODY></HTML>',
      );
      const stream = new ReadableStream<Uint8Array>({
        start(output) {
          for (let i = 0; i < bytes.length; i += chunkSize)
            output.enqueue(bytes.slice(i, i + chunkSize));
          output.close();
        },
      });
      const transform = controller.createTransformStream();
      expect(transform).toBeInstanceOf(TransformStream);
      const result = new Response(stream.pipeThrough(transform)).text();
      await tick();
      remote.html('<p>remote-frame</p>');
      remote.end();
      const html = await result;
      expect(html).toContain('const test = "</head></body>";');
      expect(html.indexOf('/remote.css')).toBeLessThan(html.indexOf('</HEAD>'));
      expect(html).toContain('<div id="a">🌿</div>');
      expect(html.indexOf('"type":"done"')).toBeLessThan(
        html.indexOf('</BODY>'),
      );
      expect(html).toMatch(/<\/BODY><\/HTML>$/);
    },
  );

  it('injects the bootstrap before frames when there is no head', async () => {
    const controller = createBridgeSSRController({
      identifierPrefix: 'host-',
    });
    const remote = producer();
    controller.context.register('a', () => remote.provider, { props: {} });
    remote.end();
    const html = await new Response(
      new Response('<html><body></body></html>').body!.pipeThrough(
        controller.createTransformStream(),
      ),
    ).text();
    expect(html).toContain(controller.getBootstrap());
    expect(html.indexOf(controller.getBootstrap())).toBeLessThan(
      html.indexOf('"type":"done"'),
    );
  });

  it('supports the external bootstrap in marker mode', async () => {
    const controller = createBridgeSSRController({
      identifierPrefix: 'host-',
      shellEndMarker: marker,
    });
    const remote = producer();
    controller.context.register('a', () => remote.provider, { props: {} });
    remote.end();
    const html = await new Response(
      new Response(`<main></main>${marker}`).body!.pipeThrough(
        controller.createTransformStream(),
      ),
    ).text();
    expect(html).toMatch(/^<main><\/main>/);
    expect(html).toContain(marker);
    expect(html).not.toContain(controller.getBootstrap());
    expect(html).toContain('"type":"done"');
  });

  it('propagates Request abort to every running provider and the host stream', async () => {
    const controller = new AbortController();
    const ssr = createBridgeSSRController({
      identifierPrefix: 'host-',
      request: new Request('https://host.test/', { signal: controller.signal }),
    });
    const remotes = [producer(), producer()];
    remotes.forEach((remote, index) =>
      ssr.context.register(String(index), () => remote.provider, { props: {} }),
    );
    const cancel = rstest.fn();
    const result = new Response(
      new ReadableStream<Uint8Array>({ cancel }).pipeThrough(
        ssr.createTransformStream(),
      ),
    ).text();
    const failure = expect(result).rejects.toThrow('gone');
    await tick();
    controller.abort(Error('gone'));
    await failure;
    await tick();
    for (const remote of remotes) {
      expect(remote.aborts).toBe(1);
      expect(remote.request?.signal.aborted).toBe(true);
    }
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it.each([1, 3, 4096])(
    'skips rawtext/RCDATA containers (iframe, textarea, title, style, xmp, noembed, noframes) and respects tag-name boundaries across %i-byte slices',
    async (chunkSize) => {
      const controller = createBridgeSSRController({
        identifierPrefix: 'host-',
      });
      const remote = producer();
      controller.context.register('a', () => remote.provider, { props: {} });
      const markup =
        '<html><head><TITLE>Fake </HEAD></BODY></TITLE><STYLE>/* </styled></body> */</STYLE></head>' +
        '<body><IFRAME src="https://embed.test">fallback </head></body></html></iframe-fake></IFRAME>' +
        '<textarea></body></html></textarea><xmp></body></xmp><noembed></body></noembed><noframes></body></noframes>' +
        '<styled><div id="a">host</div></styled></body></html>';
      const bytes = new TextEncoder().encode(markup);
      const stream = new ReadableStream<Uint8Array>({
        start(output) {
          for (let i = 0; i < bytes.length; i += chunkSize)
            output.enqueue(bytes.slice(i, i + chunkSize));
          output.close();
        },
      });
      const result = new Response(
        stream.pipeThrough(controller.createTransformStream()),
      ).text();
      await tick();
      remote.html('<p>iframe-safe-frame</p>');
      remote.end();
      const html = await result;
      expect(html).toContain(
        '<IFRAME src="https://embed.test">fallback </head></body></html></iframe-fake></IFRAME>',
      );
      expect(html.indexOf('</IFRAME>')).toBeLessThan(
        html.indexOf('iframe-safe-frame'),
      );
      expect(html.indexOf('</styled>')).toBeLessThan(
        html.indexOf('iframe-safe-frame'),
      );
      expect(html.indexOf('"type":"done"')).toBeLessThan(
        html.lastIndexOf('</body>'),
      );
      expect(html).toMatch(/<\/body><\/html>$/);
    },
  );

  it.each([1, 3, 4096])(
    'holds top-level </html> when </body> is omitted across %i-byte slices',
    async (chunkSize) => {
      const controller = createBridgeSSRController({
        identifierPrefix: 'host-',
      });
      const remote = producer();
      controller.context.register('a', () => remote.provider, { props: {} });
      const bytes = new TextEncoder().encode(
        '<html><main><div id="a">no-body</div></main></html>',
      );
      const stream = new ReadableStream<Uint8Array>({
        start(output) {
          for (let i = 0; i < bytes.length; i += chunkSize)
            output.enqueue(bytes.slice(i, i + chunkSize));
          output.close();
        },
      });
      const result = new Response(
        stream.pipeThrough(controller.createTransformStream()),
      ).text();
      await tick();
      remote.html('<p>html-tail-frame</p>');
      remote.end();
      const html = await result;
      const bootIdx = html.indexOf(controller.getBootstrap());
      const frameIdx = html.indexOf('html-tail-frame');
      const doneIdx = html.indexOf('"type":"done"');
      const htmlEndIdx = html.lastIndexOf('</html>');
      expect(bootIdx).toBeGreaterThan(-1);
      expect(bootIdx).toBeLessThan(frameIdx);
      expect(frameIdx).toBeLessThan(doneIdx);
      expect(doneIdx).toBeLessThan(htmlEndIdx);
      expect(html).toMatch(/<\/html>$/);
    },
  );

  it('streams a single-chunk closed >3 MiB inline script while rejecting an unclosed >3 MiB script', async () => {
    const controller = createBridgeSSRController({
      identifierPrefix: 'host-',
    });
    const remote = producer();
    controller.context.register('a', () => remote.provider, { props: {} });
    remote.end();
    const largePayload = 'a'.repeat(3 * 1024 * 1024 + 4096);
    const closedDoc = `<html><head></head><body><script>const big="${largePayload}";</script><div id="a"></div></body></html>`;
    const html = await new Response(
      new Response(closedDoc).body!.pipeThrough(
        controller.createTransformStream(),
      ),
    ).text();
    expect(html).toContain(largePayload.slice(0, 64));
    expect(html).toContain('"type":"done"');
    expect(html).toMatch(/<\/body><\/html>$/);

    const overflowController = createBridgeSSRController({
      identifierPrefix: 'host-',
    });
    const chunkA = new TextEncoder().encode(
      `<html><body><script>const x="${'b'.repeat(2 * 1024 * 1024)}`,
    );
    const chunkB = new TextEncoder().encode('c'.repeat(2 * 1024 * 1024));
    const chunkC = new TextEncoder().encode('";</script></body></html>');
    const overflowStream = new ReadableStream<Uint8Array>({
      start(output) {
        output.enqueue(chunkA);
        output.enqueue(chunkB);
        output.enqueue(chunkC);
        output.close();
      },
    });
    await expect(
      new Response(
        overflowStream.pipeThrough(overflowController.createTransformStream()),
      ).text(),
    ).rejects.toThrow('Bridge document buffer exceeds limit');
  });

  it.each([1, 2, 3, 7, 4096])(
    'handles self-closing rawtext tags inside <svg>/<math> foreign namespaces across %i-byte slices',
    async (chunkSize) => {
      const markup =
        '<html><head><title>Doc</title></head><body>' +
        '<svg-icon><svg viewBox="0 0 24 24" data-hint="a>b"><title/><style/><script/><path d="M0 0"/></svg></svg-icon>' +
        '<SVG viewBox="0 0 10 10"><TITLE>Icon </body></TITLE><g><svg><title id="nested"/></svg></g></SVG>' +
        '<math><style/><title/></math>' +
        '<svg viewBox="0 0 8 8" data-gt=">"/>' +
        '<title>Fake </head></body></title>' +
        '<div id="a">host</div></body></html>';
      const bytes = new TextEncoder().encode(markup);
      const makeStream = () =>
        new ReadableStream<Uint8Array>({
          start(output) {
            for (let i = 0; i < bytes.length; i += chunkSize)
              output.enqueue(bytes.slice(i, i + chunkSize));
            output.close();
          },
        });

      // 1. Without remote tasks
      const noRemoteCtrl = createBridgeSSRController({
        identifierPrefix: 'host-',
      });
      const noRemoteHtml = await new Response(
        makeStream().pipeThrough(noRemoteCtrl.createTransformStream()),
      ).text();
      expect(noRemoteHtml).toContain('<title/><style/><script/>');
      expect(noRemoteHtml).toContain('<TITLE>Icon </body></TITLE>');
      expect(noRemoteHtml).toContain('<math><style/><title/></math>');
      expect(noRemoteHtml).toContain('<title>Fake </head></body></title>');
      expect(noRemoteHtml).toMatch(/<\/body><\/html>$/);

      // 2. With an active remote task
      const withRemoteCtrl = createBridgeSSRController({
        identifierPrefix: 'host-',
      });
      const remote = producer();
      withRemoteCtrl.context.register('a', () => remote.provider, {
        props: {},
      });
      const result = new Response(
        makeStream().pipeThrough(withRemoteCtrl.createTransformStream()),
      ).text();
      await tick();
      remote.html('<p>svg-safe-remote</p>');
      remote.end();
      const withRemoteHtml = await result;
      expect(withRemoteHtml).toContain('<title/><style/><script/>');
      expect(withRemoteHtml.indexOf('svg-safe-remote')).toBeGreaterThan(
        withRemoteHtml.indexOf('<div id="a">host</div>'),
      );
      expect(withRemoteHtml.indexOf('"type":"done"')).toBeLessThan(
        withRemoteHtml.lastIndexOf('</body>'),
      );
      expect(withRemoteHtml).toMatch(/<\/body><\/html>$/);
    },
  );

  it('handles explicit cross-chunk splits inside <svg><title/></svg> and still rejects unclosed HTML <title/> outside foreign namespaces', async () => {
    const encoder = new TextEncoder();
    const parts = [
      '<html><head></head><body><sv',
      'g viewBox="0 0 16 16"><ti',
      'tle/',
      '></s',
      'vg><svg/><title>Real HTML Title</title><div id="a">ok</div></body></html>',
    ];
    const controller = createBridgeSSRController({
      identifierPrefix: 'host-',
    });
    const remote = producer();
    controller.context.register('a', () => remote.provider, { props: {} });
    remote.html('<span>split-ok</span>');
    remote.end();
    const stream = new ReadableStream<Uint8Array>({
      start(output) {
        for (const part of parts) output.enqueue(encoder.encode(part));
        output.close();
      },
    });
    const html = await new Response(
      stream.pipeThrough(controller.createTransformStream()),
    ).text();
    expect(html).toContain('<svg viewBox="0 0 16 16"><title/></svg>');
    expect(html).toContain('<svg/><title>Real HTML Title</title>');
    expect(html).toContain('split-ok');
    expect(html.indexOf('"type":"done"')).toBeLessThan(
      html.lastIndexOf('</body>'),
    );

    // After self-closing <svg/>, we are back in HTML namespace, so <title/> is NOT self-closing.
    const invalidCtrl = createBridgeSSRController({
      identifierPrefix: 'host-',
    });
    await expect(
      new Response(
        new Response(
          '<html><body><svg/><title/></body></html>',
        ).body!.pipeThrough(invalidCtrl.createTransformStream()),
      ).text(),
    ).rejects.toThrow('Incomplete raw text in Bridge document');
  });
});
