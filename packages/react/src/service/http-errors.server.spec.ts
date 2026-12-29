import { describe, expect, it, rstest } from '@rstest/core';
import {
  createHandlerFetch,
  makeSSRRequest,
} from '../ssr-stream/__tests__/harness';
import { fetchBridgeService } from './fetch';
import { createBridgeServiceHandler } from './http.server';

const fetcher = (handler: (request: Request) => Promise<Response>) =>
  rstest.fn(createHandlerFetch(handler)) as unknown as typeof fetch;
const load = (fetch: typeof globalThis.fetch) =>
  fetchBridgeService(makeSSRRequest(), {
    url: 'https://service.test/render',
    fetch,
  });
const unexpectedRender = () =>
  rstest.fn(async () => {
    throw Error('Must not render');
  });

describe('Bridge Service HTTP errors', () => {
  it.each([401, 409, 503])(
    'reports HTTP %s without reading the response body or replaying the POST',
    async (status) => {
      const cancel = rstest.fn();
      const transport = rstest.fn(
        async () => new Response(new ReadableStream({ cancel }), { status }),
      );
      const failure = await load(transport).catch((error) => error);
      expect(failure).toMatchObject({
        status,
        message: `Bridge service returned HTTP ${status}.`,
      });
      expect(cancel).toHaveBeenCalledOnce();
      expect(transport).toHaveBeenCalledTimes(1);
    },
  );

  it.each(['authorize', 'validate'] as const)(
    'keeps %s conflicts ahead of deployment checks',
    async (stage) => {
      const buildVersion = rstest.fn(() => 'new');
      const render = unexpectedRender();
      const failure = await load(
        fetcher(
          createBridgeServiceHandler({
            buildVersion,
            render,
            [stage]: () => new Response('Business conflict', { status: 409 }),
          }),
        ),
      ).catch((error) => error);
      expect(failure).toMatchObject({ status: 409 });
      expect(buildVersion).not.toHaveBeenCalled();
      expect(render).not.toHaveBeenCalled();
    },
  );

  it('forwards upstream HTTP status through transparent ingresses without replay', async () => {
    const render = unexpectedRender();
    const producer = fetcher(
      createBridgeServiceHandler({
        buildVersion: 'new',
        render,
        authorize: () => new Response('Business conflict', { status: 409 }),
      }),
    );
    const ingress = (upstream: typeof fetch) =>
      fetcher(
        createBridgeServiceHandler({
          buildVersion: 'old',
          forwardHttpErrors: true,
          render: () => load(upstream),
        }),
      );
    const inner = ingress(producer);
    const outer = ingress(inner);
    expect(await load(outer).catch((error) => error)).toMatchObject({
      status: 409,
    });
    for (const transport of [producer, inner, outer])
      expect(transport).toHaveBeenCalledTimes(1);
    expect(render).not.toHaveBeenCalled();
  });

  it('keeps producer render failures as HTTP 500 by default', async () => {
    const render = rstest.fn(async () => {
      throw Object.assign(Error('business error'), { status: 409 });
    });
    expect(
      await load(
        fetcher(createBridgeServiceHandler({ buildVersion: 'old', render })),
      ).catch((error) => error),
    ).toMatchObject({ status: 500 });
    expect(render).toHaveBeenCalledOnce();
  });
});
