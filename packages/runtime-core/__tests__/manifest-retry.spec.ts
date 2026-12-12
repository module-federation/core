import { once } from 'node:events';
import { createServer } from 'node:http';
import { afterEach, beforeEach, describe, expect, it } from '@rstest/core';
import type { Manifest } from '@module-federation/sdk';
import { ModuleFederation, type ModuleFederationRuntimePlugin } from '../src';
import { resetFederationGlobalInfo } from '../src/global';

const remoteName = 'manifestRetryRemote';
const remoteId = `${remoteName}/Card`;
const loaded = { entry: '/remote-entry.js', expose: './Card' };
const servers: Array<() => Promise<void>> = [];
class TransientHookError extends Error {}
type FirstResponse = { status: number; body: string } | 'disconnect';
type ManifestEvent = Parameters<
  NonNullable<ModuleFederationRuntimePlugin['afterLoadManifest']>
>[0];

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

async function serveManifest(first: FirstResponse) {
  let requests = 0;
  const server = createServer((_request, response) => {
    requests++;
    if (requests === 1 && first === 'disconnect') {
      response.destroy();
      return;
    }
    const reply =
      requests === 1 && first !== 'disconnect'
        ? first
        : { status: 200, body: JSON.stringify(manifest()) };
    response.writeHead(reply.status, { 'Content-Type': 'application/json' });
    response.end(reply.body);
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
  name = remoteName,
) {
  return new ModuleFederation({
    name: `${name}Host`,
    remotes: [{ name, entry }],
    plugins: [
      {
        name: 'test-container',
        loadEntry: ({ remoteInfo }) => ({
          init() {},
          get: (expose: string) => async () => ({
            entry: new URL(remoteInfo.entry).pathname,
            expose,
          }),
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

const build = (request: number) => ({
  entry: `/build-${request}.js`,
  expose: './Card',
});

// Points remotes configured at `configuredUrl` to `overrideUrl`, and serves a
// new build on every fetch.
function overrideManifestUrl(configuredUrl: string, overrideUrl: string) {
  const fetched: string[] = [];
  const plugin: ModuleFederationRuntimePlugin = {
    name: 'override-manifest-url',
    loadSnapshot(args) {
      const { moduleInfo } = args;
      if (!('entry' in moduleInfo) || moduleInfo.entry !== configuredUrl) {
        return args;
      }
      return {
        ...args,
        remoteSnapshot: { remoteEntry: overrideUrl, version: overrideUrl },
      };
    },
    async fetch(url) {
      fetched.push(url);
      const next = manifest();
      next.metaData.remoteEntry.name = `build-${fetched.length}.js`;
      return new Response(JSON.stringify(next));
    },
  };
  return { plugin, fetched };
}

beforeEach(() => resetFederationGlobalInfo());
afterEach(async () => {
  await Promise.all(servers.splice(0).map((close) => close()));
});

describe('manifest loading retry', () => {
  const failures: Array<[string, FirstResponse]> = [
    ['network failure', 'disconnect'],
    ['invalid JSON', { status: 200, body: 'invalid JSON' }],
    ['missing required fields', { status: 200, body: '{}' }],
    [
      'invalid snapshot metadata',
      {
        status: 200,
        body: JSON.stringify({ metaData: {}, exposes: [], shared: [] }),
      },
    ],
  ];

  for (const [failure, first] of failures) {
    it(`coalesces concurrent loads and allows a later retry after ${failure}`, async () => {
      const remote = await serveManifest(first);
      const host = createHost(remote.url);
      const results = await Promise.allSettled([
        host.loadRemote(remoteId),
        host.loadRemote(remoteId),
      ]);
      expect(results.map((result) => result.status)).toEqual([
        'rejected',
        'rejected',
      ]);
      expect(remote.requests()).toBe(1);

      await expect(
        Promise.all([host.loadRemote(remoteId), host.loadRemote(remoteId)]),
      ).resolves.toEqual([loaded, loaded]);
      await expect(host.loadRemote(remoteId)).resolves.toEqual(loaded);
      expect(remote.requests()).toBe(2);
    });
  }

  for (const source of ['HTTP', 'fetch hook']) {
    it(`continues accepting a valid manifest from a non-2xx ${source} response`, async () => {
      const reply = { status: 503, body: JSON.stringify(manifest()) };
      const remote = await serveManifest(reply);
      let errors = 0;
      const statuses: Array<number | undefined> = [];
      const plugins: ModuleFederationRuntimePlugin[] = [
        {
          name: 'manifest-observer',
          errorLoadRemote() {
            errors++;
          },
          afterLoadManifest({ response }) {
            statuses.push(response?.status);
          },
        },
      ];
      if (source === 'fetch hook') {
        plugins.push({
          name: 'manifest-fetch',
          async fetch() {
            return new Response(reply.body, { status: reply.status });
          },
        });
      }
      const host = createHost(remote.url, plugins);

      await expect(
        Promise.all([host.loadRemote(remoteId), host.loadRemote(remoteId)]),
      ).resolves.toEqual([loaded, loaded]);
      await expect(host.loadRemote(remoteId)).resolves.toEqual(loaded);
      expect(errors).toBe(0);
      expect(statuses).toEqual([503]);
      expect(remote.requests()).toBe(source === 'HTTP' ? 1 : 0);
    });
  }

  for (const [hook, requests] of [
    ['beforeLoadManifest', 1],
    ['afterLoadManifest', 2],
    ['loadRemoteSnapshot', 1],
  ] as const) {
    it(`loads the remote on retry after ${hook} fails`, async () => {
      const remote = await serveManifest({
        status: 200,
        body: JSON.stringify(manifest()),
      });
      let attempts = 0;
      const failOnce = () => {
        if (++attempts === 1) throw new TransientHookError();
      };
      const plugin: ModuleFederationRuntimePlugin = { name: 'transient-hook' };
      if (hook === 'loadRemoteSnapshot') {
        plugin[hook] = (args) => {
          failOnce();
          return args;
        };
      } else {
        plugin[hook] = failOnce;
      }
      const host = createHost(remote.url, [plugin]);

      await expect(host.loadRemote(remoteId)).rejects.toThrow(
        TransientHookError,
      );
      await expect(host.loadRemote(remoteId)).resolves.toEqual(loaded);
      expect(attempts).toBe(2);
      expect(remote.requests()).toBe(requests);
    });
  }

  it('fetches the manifest again after a cached copy fails to produce a snapshot', async () => {
    const remote = await serveManifest({
      status: 200,
      body: JSON.stringify(manifest()),
    });
    let snapshotAttempts = 0;
    let corrupted = false;
    const host = createHost(remote.url, [
      {
        name: 'corrupt-cached-manifest',
        afterLoadManifest({ manifestJson, cached }) {
          if (cached && manifestJson && !corrupted) {
            corrupted = true;
            manifestJson.metaData = undefined as never;
          }
        },
        loadRemoteSnapshot(args) {
          if (++snapshotAttempts === 1) throw new TransientHookError();
          return args;
        },
      },
    ]);

    await expect(host.loadRemote(remoteId)).rejects.toThrow(TransientHookError);
    await expect(host.loadRemote(remoteId)).rejects.toThrow();
    expect(corrupted).toBe(true);
    expect(remote.requests()).toBe(1);

    await expect(host.loadRemote(remoteId)).resolves.toEqual(loaded);
    expect(remote.requests()).toBe(2);
  });

  it('keeps a successful plugin fallback cached and reports the recovered manifest', async () => {
    const remote = await serveManifest({ status: 503, body: 'invalid JSON' });
    let recoveries = 0;
    const events: ManifestEvent[] = [];
    const host = createHost(remote.url, [
      {
        name: 'manifest-fallback',
        errorLoadRemote(args) {
          if (args.lifecycle === 'afterResolve' && args.id === remote.url) {
            recoveries++;
            return manifest();
          }
        },
        afterLoadManifest(args) {
          events.push(args);
        },
      },
    ]);

    await expect(host.loadRemote(remoteId)).resolves.toEqual(loaded);
    await expect(host.loadRemote(remoteId)).resolves.toEqual(loaded);
    expect(remote.requests()).toBe(1);
    expect(recoveries).toBe(1);
    expect(events).toEqual([
      expect.objectContaining({
        error: expect.any(Error),
        recovered: true,
        response: expect.any(Response),
        manifestJson: manifest(),
      }),
    ]);
    expect(events[0].response?.status).toBe(503);
  });

  it.each(['invalid JSON', '{}'])(
    'allows a manifest error observer to await a retry after receiving %s',
    async (body) => {
      const remote = await serveManifest({ status: 200, body });
      let retried = false;
      let recovered: unknown;
      const host = createHost(remote.url, [
        {
          name: 'retry-observer',
          async afterLoadManifest({ error, origin }) {
            if (error && !retried) {
              retried = true;
              recovered = await origin.loadRemote(remoteId);
            }
          },
        },
      ]);

      await expect(host.loadRemote(remoteId)).rejects.toThrow();
      expect(recovered).toEqual(loaded);
      const observer = createHost(remote.url, [], 'retryObserverRemote');
      await expect(
        observer.loadRemote('retryObserverRemote/Card'),
      ).resolves.toEqual(loaded);
      expect(remote.requests()).toBe(2);
    },
    3000,
  );

  it.each(['success', 'failure'] as const)(
    'uses the replacement manifest after a late %s from the original request',
    async (outcome) => {
      const previous = manifest();
      previous.metaData.remoteEntry.name = 'previous-entry.js';
      const remote = await serveManifest({
        status: 200,
        body: JSON.stringify(previous),
      });
      const blocked = deferred();
      const release = deferred();
      let rejectSnapshots = outcome === 'failure';
      const host = createHost(remote.url, [
        {
          name: 'delay-original-manifest',
          async afterLoadManifest({ manifestJson }) {
            if (
              manifestJson?.metaData.remoteEntry.name === 'previous-entry.js'
            ) {
              blocked.resolve();
              await release.promise;
            }
          },
          loadRemoteSnapshot(args) {
            if (rejectSnapshots) throw new TransientHookError();
            return args;
          },
        },
      ]);
      const first = Promise.allSettled([host.loadRemote(remoteId)]);
      try {
        await Promise.race([
          blocked.promise,
          first.then(() => {
            throw new Error('The first load finished before the manifest hook');
          }),
        ]);
        host.registerRemotes([{ name: remoteName, entry: remote.url }], {
          force: true,
        });
        const replacement = host.loadRemote(remoteId);
        if (rejectSnapshots) {
          await expect(replacement).rejects.toThrow(TransientHookError);
        } else {
          await expect(replacement).resolves.toEqual(loaded);
        }
        release.resolve();
        expect((await first)[0].status).toBe(
          rejectSnapshots ? 'rejected' : 'fulfilled',
        );
        // Retry on the same host to exercise its parsed manifest cache.
        // After success, a fresh host reads the published global snapshot.
        const reader = rejectSnapshots ? host : createHost(remote.url);
        rejectSnapshots = false;
        await expect(reader.loadRemote(remoteId)).resolves.toEqual(loaded);
        expect(remote.requests()).toBe(2);
      } finally {
        release.resolve();
        await first;
      }
    },
  );

  for (const [failure, body] of [
    ['parse', 'invalid JSON'],
    ['validation', '{}'],
  ]) {
    it(`preserves a replacement when an older ${failure} failure settles`, async () => {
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
        await Promise.race([
          blocked.promise,
          first.then(() => {
            throw new Error('The first load settled before the error hook');
          }),
        ]);
        host.registerRemotes([{ name: remoteName, entry: remote.url }], {
          force: true,
        });
        await expect(host.loadRemote(remoteId)).resolves.toEqual(loaded);
        release.resolve();
        expect((await first)[0].status).toBe('rejected');

        // A new remote name forces this host to look up the manifest by URL.
        const observer = createHost(
          remote.url,
          [],
          'replacementObserverRemote',
        );
        await expect(
          observer.loadRemote('replacementObserverRemote/Card'),
        ).resolves.toEqual(loaded);
        expect(remote.requests()).toBe(2);
      } finally {
        release.resolve();
        await first;
      }
    });
  }

  it.each(['pending', 'released before replacement', 'settled'] as const)(
    'fetches an overridden manifest URL again when its remote is registered again with the first load %s',
    async (state) => {
      const configuredUrl = 'http://configured.invalid/mf-manifest.json';
      const overrideUrl = 'http://override.invalid/mf-manifest.json';
      const unrelatedUrl = 'http://unrelated.invalid/mf-manifest.json';
      const override = overrideManifestUrl(configuredUrl, overrideUrl);
      const blocked = deferred();
      const release = deferred();
      const host = createHost(configuredUrl, [
        override.plugin,
        {
          name: 'delay-first-manifest',
          async afterLoadManifest({ manifestJson }) {
            if (
              state !== 'settled' &&
              manifestJson?.metaData.remoteEntry.name === 'build-2.js'
            ) {
              blocked.resolve();
              await release.promise;
            }
          },
        },
      ]);
      host.registerRemotes([{ name: 'unrelatedRemote', entry: unrelatedUrl }]);
      await expect(host.loadRemote('unrelatedRemote/Card')).resolves.toEqual(
        build(1),
      );

      const first = Promise.allSettled([host.loadRemote(remoteId)]);
      try {
        if (state !== 'settled') {
          await Promise.race([
            blocked.promise,
            first.then(() => {
              throw new Error('The first load finished before the hook');
            }),
          ]);
        } else {
          expect((await first)[0]).toMatchObject({ value: build(2) });
        }
        const replacement = { name: remoteName, entry: configuredUrl };
        host.registerRemotes([replacement], { force: true });
        if (state === 'released before replacement') {
          release.resolve();
          expect((await first)[0]).toMatchObject({ value: build(2) });
        }
        await expect(host.loadRemote(remoteId)).resolves.toEqual(build(3));
        release.resolve();
        expect((await first)[0]).toMatchObject({ value: build(2) });

        // A host that configures a URL under a new remote name joins the load
        // that owns the URL, or fetches it when no load does.
        const observe = (url: string, name: string) =>
          createHost(url, [override.plugin], name).loadRemote(`${name}/Card`);
        await expect(observe(overrideUrl, 'overrideObserver')).resolves.toEqual(
          build(3),
        );

        host.registerRemotes([replacement], { force: true });
        await expect(host.loadRemote(remoteId)).resolves.toEqual(build(4));
        await expect(
          observe(unrelatedUrl, 'unrelatedObserver'),
        ).resolves.toEqual(build(1));
        expect(override.fetched).toEqual([
          unrelatedUrl,
          overrideUrl,
          overrideUrl,
          overrideUrl,
        ]);
      } finally {
        release.resolve();
        await first;
      }
    },
    3000,
  );

  it('fetches the manifest when a remote is registered at the URL it was overridden to', async () => {
    const configuredUrl = 'http://configured.invalid/mf-manifest.json';
    const overrideUrl = 'http://override.invalid/mf-manifest.json';
    const override = overrideManifestUrl(configuredUrl, overrideUrl);
    const host = createHost(configuredUrl, [override.plugin]);
    await expect(host.loadRemote(remoteId)).resolves.toEqual(build(1));

    host.registerRemotes([{ name: remoteName, entry: overrideUrl }], {
      force: true,
    });
    await expect(host.loadRemote(remoteId)).resolves.toEqual(build(2));
    expect(override.fetched).toEqual([overrideUrl, overrideUrl]);
  });
});
