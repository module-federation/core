import { once } from 'node:events';
import { createServer } from 'node:http';
import { afterEach, beforeEach, describe, expect, it } from '@rstest/core';
import type { Manifest } from '@module-federation/sdk';
import { ModuleFederation, type ModuleFederationRuntimePlugin } from '../src';
import { resetFederationGlobalInfo } from '../src/global';

const remoteName = 'manifestRetryRemote';
const remoteId = `${remoteName}/Card`;
const servers: Array<() => Promise<void>> = [];

function manifest(): Manifest {
  return {
    id: remoteName,
    name: remoteName,
    metaData: {
      name: remoteName,
      type: 'app',
      buildInfo: { buildVersion: '1.0.0', buildName: remoteName, hash: '' },
      remoteEntry: { name: 'remote-entry.js', path: '', type: 'global' },
      types: { path: '', name: '', api: '', zip: '' },
      globalName: remoteName,
      pluginVersion: '',
      publicPath: 'auto',
    },
    exposes: [
      {
        id: `${remoteName}:Card`,
        name: 'Card',
        path: './Card',
        assets: { js: { sync: [], async: [] }, css: { sync: [], async: [] } },
      },
    ],
    remotes: [],
    shared: [],
  };
}

async function serveManifest(first: { status: number; body: string }) {
  let requests = 0;
  const server = createServer((_request, response) => {
    requests++;
    response.writeHead(requests === 1 ? first.status : 200, {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
    });
    response.end(requests === 1 ? first.body : JSON.stringify(manifest()));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  servers.push(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const { port } = server.address() as { port: number };
  return {
    url: `http://127.0.0.1:${port}/mf-manifest.json`,
    requests: () => requests,
  };
}

function createHost(
  entry: string,
  plugins: ModuleFederationRuntimePlugin[] = [],
) {
  return new ModuleFederation({
    name: 'manifestRetryHost',
    remotes: [{ name: remoteName, entry }],
    plugins: [
      {
        name: 'test-container',
        loadEntry: () => ({
          init() {},
          get: () => async () => ({ value: 'remote loaded' }),
        }),
      },
      ...plugins,
    ],
  });
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

beforeEach(() => resetFederationGlobalInfo());
afterEach(async () => {
  await Promise.all(servers.splice(0).map((close) => close()));
});

describe('manifest loading retry', () => {
  for (const body of [
    JSON.stringify({ error: 'temporarily unavailable' }),
    JSON.stringify(manifest()),
  ]) {
    it(`rejects an HTTP 503 JSON response and retries it (${body.includes('metaData') ? 'manifest' : 'error'} body)`, async () => {
      const remote = await serveManifest({ status: 503, body });
      const host = createHost(remote.url);
      const failures = await Promise.allSettled([
        host.loadRemote(remoteId),
        host.loadRemote(remoteId),
      ]);
      for (const failure of failures) {
        expect(failure.status).toBe('rejected');
        expect(
          failure.status === 'rejected' && String(failure.reason),
        ).toContain('HTTP 503');
      }
      expect(remote.requests()).toBe(1);

      await expect(
        Promise.all([host.loadRemote(remoteId), host.loadRemote(remoteId)]),
      ).resolves.toEqual([
        { value: 'remote loaded' },
        { value: 'remote loaded' },
      ]);
      await host.loadRemote(remoteId);
      expect(remote.requests()).toBe(2);
    });
  }

  it('retries after a parsed manifest fails required-field validation', async () => {
    const remote = await serveManifest({ status: 200, body: '{}' });
    const host = createHost(remote.url);
    await expect(host.loadRemote(remoteId)).rejects.toThrow('RUNTIME-013');
    await expect(host.loadRemote(remoteId)).resolves.toEqual({
      value: 'remote loaded',
    });
    expect(remote.requests()).toBe(2);
  });

  it('refetches a parsed manifest that cannot generate a snapshot', async () => {
    const remote = await serveManifest({
      status: 200,
      body: JSON.stringify({ metaData: {}, exposes: [], shared: [] }),
    });
    const host = createHost(remote.url);
    await expect(host.loadRemote(remoteId)).rejects.toThrow();
    await expect(host.loadRemote(remoteId)).resolves.toEqual({
      value: 'remote loaded',
    });
    expect(remote.requests()).toBe(2);
  });

  it('retains a successfully parsed manifest when a snapshot hook fails once', async () => {
    const remote = await serveManifest({
      status: 200,
      body: JSON.stringify(manifest()),
    });
    let attempts = 0;
    const host = createHost(remote.url, [
      {
        name: 'transient-snapshot-hook',
        loadRemoteSnapshot(args) {
          if (++attempts === 1) throw new Error('snapshot hook unavailable');
          return args;
        },
      },
    ]);
    await expect(host.loadRemote(remoteId)).rejects.toThrow(
      'snapshot hook unavailable',
    );
    await expect(host.loadRemote(remoteId)).resolves.toEqual({
      value: 'remote loaded',
    });
    expect(attempts).toBe(2);
    expect(remote.requests()).toBe(1);
  });

  for (const first of [
    { status: 200, body: 'invalid JSON', failure: 'parse' },
    {
      status: 503,
      body: JSON.stringify({ error: 'temporarily unavailable' }),
      failure: 'HTTP',
    },
  ]) {
    it(`preserves a valid errorLoadRemote manifest fallback and its successful cache (${first.failure} failure)`, async () => {
      const remote = await serveManifest(first);
      let recoveries = 0;
      let recoveredError: unknown;
      const events: Array<{
        recovered?: boolean;
        error?: unknown;
        response?: Response;
        manifestJson?: Manifest;
      }> = [];
      const host = createHost(remote.url, [
        {
          name: 'manifest-fallback',
          errorLoadRemote(args) {
            if (args.lifecycle === 'afterResolve' && args.id === remote.url) {
              recoveries++;
              recoveredError = args.error;
              return manifest();
            }
            return undefined;
          },
          afterLoadManifest(args) {
            events.push(args);
          },
        },
      ]);
      await expect(host.loadRemote(remoteId)).resolves.toEqual({
        value: 'remote loaded',
      });
      await host.loadRemote(remoteId);
      expect(remote.requests()).toBe(1);
      expect(recoveries).toBe(1);
      expect(events).toHaveLength(1);
      expect(events[0].recovered).toBe(true);
      expect(events[0].error).toBeInstanceOf(Error);
      expect(events[0].error).toBe(recoveredError);
      expect(events[0].response).toBeInstanceOf(Response);
      expect(events[0].response?.status).toBe(first.status);
      expect(events[0].response?.ok).toBe(first.status === 200);
      expect(events[0].response?.url).toBe(remote.url);
      expect(events[0].manifestJson).toEqual(manifest());
      if (first.status === 503) {
        expect(String(events[0].error)).toContain('HTTP 503');
      }
    });
  }

  for (const body of ['invalid JSON', '{}']) {
    it(`does not delete a replacement attempt when an older ${body === '{}' ? 'validation' : 'parse'} failure settles`, async () => {
      const remote = await serveManifest({ status: 200, body });
      const blocked = deferred();
      const release = deferred();
      let firstFailure = true;
      const host = createHost(remote.url, [
        {
          name: 'hold-first-manifest-error',
          async errorLoadRemote(args) {
            if (
              firstFailure &&
              args.lifecycle === 'afterResolve' &&
              args.id === remote.url
            ) {
              firstFailure = false;
              blocked.resolve();
              await release.promise;
            }
          },
        },
      ]);
      const first = Promise.allSettled([host.loadRemote(remoteId)]);
      try {
        await blocked.promise;
        // Simulate cache invalidation while an older request's error hook is
        // pending, then let a real replacement HTTP request finish first.
        delete host.snapshotHandler.manifestLoading[remote.url];
        await expect(host.loadRemote(remoteId)).resolves.toEqual({
          value: 'remote loaded',
        });
        const replacement = host.snapshotHandler.manifestLoading[remote.url];
        expect(replacement).toBeDefined();
        release.resolve();
        expect((await first)[0].status).toBe('rejected');
        expect(host.snapshotHandler.manifestLoading[remote.url]).toBe(
          replacement,
        );
        await host.loadRemote(remoteId);
        expect(remote.requests()).toBe(2);
      } finally {
        release.resolve();
        await first;
      }
    });
  }
});
