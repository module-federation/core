import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from '@rstest/core';
import type { Manifest } from '@module-federation/sdk';
import { ModuleFederation, type ModuleFederationRuntimePlugin } from '../src';
import { CurrentGlobal, resetFederationGlobalInfo } from '../src/global';
import { mockScriptDomResponse } from './mock/mock-script';
import { removeScriptTags } from './mock/utils';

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

  it.each([
    ['invalid JSON', { status: 200, body: 'invalid JSON' }],
    ['network disconnect', 'disconnect'],
  ] satisfies Array<[string, FirstResponse]>)(
    'allows errorLoadRemote to await a retry after %s',
    async (_failure, first) => {
      const remote = await serveManifest(first);
      let retried = false;
      let recovered: unknown;
      const host = createHost(remote.url, [
        {
          name: 'retry-error-observer',
          async errorLoadRemote({ lifecycle, id, origin }) {
            if (lifecycle === 'afterResolve' && id === remote.url && !retried) {
              retried = true;
              recovered = await origin.loadRemote(remoteId);
            }
          },
        },
      ]);

      await expect(host.loadRemote(remoteId)).rejects.toThrow();
      expect(recovered).toEqual(loaded);
      await expect(host.loadRemote(remoteId)).resolves.toEqual(loaded);
      expect(remote.requests()).toBe(2);
    },
    3000,
  );

  it('keeps a concurrent retry cached instead of a late error fallback', async () => {
    const remote = await serveManifest({ status: 200, body: 'invalid JSON' });
    const blocked = deferred();
    const release = deferred();
    const fallback = manifest();
    fallback.metaData.remoteEntry.name = 'fallback-entry.js';
    let fallbackLoads = 0;
    const host = createHost(remote.url, [
      {
        name: 'delayed-error-fallback',
        afterLoadEntry({ remoteInfo }) {
          if (remoteInfo.entry.endsWith('fallback-entry.js')) fallbackLoads++;
        },
        async errorLoadRemote({ lifecycle, id }) {
          if (lifecycle === 'afterResolve' && id === remote.url) {
            blocked.resolve();
            await release.promise;
            return fallback;
          }
        },
      },
    ]);
    const first = Promise.all([
      host.loadRemote(remoteId),
      host.loadRemote(remoteId),
    ]);
    try {
      await Promise.race([
        blocked.promise,
        first.then(() => {
          throw new Error('The first load settled before the error hook');
        }),
      ]);
      await expect(host.loadRemote(remoteId)).resolves.toEqual(loaded);
      release.resolve();
      const fallbackValue = { ...loaded, entry: '/fallback-entry.js' };
      await expect(first).resolves.toEqual([fallbackValue, fallbackValue]);
      expect(fallbackLoads).toBe(1);

      await expect(host.loadRemote(remoteId)).resolves.toEqual(loaded);
      const observer = createHost(remote.url, [], 'fallbackObserverRemote');
      await expect(
        observer.loadRemote('fallbackObserverRemote/Card'),
      ).resolves.toEqual(loaded);
      expect(remote.requests()).toBe(2);
    } finally {
      release.resolve();
    }
  }, 3000);

  it.each(['has loaded', 'is loading', 'has not started'] as const)(
    'caches the retry entry when a superseded error fallback %s its own entry',
    async (fallbackEntry) => {
      const remote = await serveManifest({ status: 200, body: 'invalid JSON' });
      const fixtureDir = mkdtempSync(path.join(tmpdir(), 'mf-manifest-retry-'));
      // Both entries install the same container global.
      const write = (file: string, value: string) =>
        writeFileSync(
          path.join(fixtureDir, file),
          `globalThis[${JSON.stringify(remoteName)}] = {
            init() {},
            get() { return () => ${JSON.stringify(value)}; }
          };`,
        );
      write('remote-entry.js', 'retry');
      write('fallback-entry.js', 'fallback');
      const stopMock = mockScriptDomResponse({
        baseDir: fixtureDir,
        baseUrl: new URL('.', remote.url).href,
      });
      const fallback = manifest();
      fallback.metaData.remoteEntry.name = 'fallback-entry.js';
      const fallbackManifest = deferred();
      const releaseFallbackManifest = deferred();
      const retryManifest = deferred();
      const releaseRetryManifest = deferred();
      const fallbackEntryLoaded = deferred();
      const releaseFallbackEntry = deferred();
      const host = new ModuleFederation({
        name: 'supersededFallbackHost',
        remotes: [{ name: remoteName, entry: remote.url }],
        plugins: [
          {
            name: 'fallback-finishes-first',
            async errorLoadRemote({ lifecycle, id }) {
              if (lifecycle === 'afterResolve' && id === remote.url) {
                fallbackManifest.resolve();
                await releaseFallbackManifest.promise;
                return fallback;
              }
            },
            async afterLoadManifest({ manifestJson }) {
              if (
                manifestJson?.metaData.remoteEntry.name === 'remote-entry.js'
              ) {
                retryManifest.resolve();
                await releaseRetryManifest.promise;
              }
            },
            async afterLoadEntry({ remoteInfo }) {
              if (
                fallbackEntry === 'is loading' &&
                remoteInfo.entry.endsWith('fallback-entry.js')
              ) {
                fallbackEntryLoaded.resolve();
                await releaseFallbackEntry.promise;
              }
            },
          },
        ],
      });
      const first = host.loadRemote(remoteId);
      let retry: Promise<unknown> | undefined;
      let timeout: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([fallbackManifest.promise, first]);
        retry = host.loadRemote(remoteId);
        await Promise.race([retryManifest.promise, retry]);
        if (fallbackEntry !== 'has not started') {
          releaseFallbackManifest.resolve();
          await Promise.race([fallbackEntryLoaded.promise, first]);
        }
        releaseRetryManifest.resolve();
        // A retry that joined the fallback's entry cannot settle before it.
        const retrySettled = await Promise.race([
          retry.then(() => true),
          new Promise<boolean>((resolve) => {
            timeout = setTimeout(() => resolve(false), 500);
          }),
        ]);
        releaseFallbackManifest.resolve();
        releaseFallbackEntry.resolve();
        expect({
          retrySettled,
          first: await first,
          retry: await retry,
          later: await host.loadRemote(remoteId),
          requests: remote.requests(),
        }).toEqual({
          retrySettled: true,
          first: 'fallback',
          retry: 'retry',
          later: 'retry',
          requests: 2,
        });
      } finally {
        clearTimeout(timeout);
        releaseFallbackManifest.resolve();
        releaseRetryManifest.resolve();
        releaseFallbackEntry.resolve();
        await Promise.allSettled([first, retry]);
        Reflect.deleteProperty(CurrentGlobal, remoteName);
        stopMock();
        removeScriptTags();
        rmSync(fixtureDir, { recursive: true, force: true });
      }
    },
    3000,
  );

  it('does not publish an error fallback after the remote is registered again', async () => {
    const remote = await serveManifest('disconnect');
    const blocked = deferred();
    const release = deferred();
    const fallback = manifest();
    fallback.metaData.remoteEntry.name = 'fallback-entry.js';
    let fallbacks = 0;
    const host = createHost(remote.url, [
      {
        name: 'delayed-error-fallback',
        async errorLoadRemote({ lifecycle, id }) {
          if (
            lifecycle === 'afterResolve' &&
            id === remote.url &&
            !fallbacks++
          ) {
            blocked.resolve();
            await release.promise;
            return fallback;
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
      release.resolve();
      await first;

      const observer = createHost(remote.url, [], 'reregisteredObserverRemote');
      await expect(
        observer.loadRemote('reregisteredObserverRemote/Card'),
      ).resolves.toEqual(loaded);
      expect(remote.requests()).toBe(2);
    } finally {
      release.resolve();
    }
  }, 3000);

  it.each(['settles', 'is still pending'] as const)(
    'initializes a remote once when another host registers its manifest again and the next load starts after the first %s',
    async (firstLoad) => {
      const remote = await serveManifest({
        status: 200,
        body: JSON.stringify(manifest()),
      });
      const blocked = deferred();
      const release = deferred();
      let manifests = 0;
      let containers = 0;
      const host = new ModuleFederation({
        name: 'sharedManifestHost',
        remotes: [{ name: remoteName, entry: remote.url }],
        plugins: [
          {
            name: 'stateful-container',
            async afterLoadManifest() {
              if (!manifests++) {
                blocked.resolve();
                await release.promise;
              }
            },
            loadEntry() {
              const container = ++containers;
              return { init() {}, get: () => () => ({ container }) };
            },
          },
        ],
      });
      const otherHost = createHost(remote.url, [], 'otherManifest');
      const first = host.loadRemote(remoteId);
      try {
        await Promise.race([blocked.promise, first]);
        otherHost.registerRemotes(
          [{ name: 'otherManifest', entry: remote.url }],
          { force: true },
        );
        let next: Promise<unknown> | undefined;
        if (firstLoad === 'is still pending') next = host.loadRemote(remoteId);
        release.resolve();
        const firstValue = await first;
        next ??= host.loadRemote(remoteId);
        expect([firstValue, await next]).toEqual([
          { container: 1 },
          { container: 1 },
        ]);
      } finally {
        release.resolve();
        await Promise.allSettled([first]);
      }
    },
    3000,
  );

  it('keeps a retry cached instead of a late error fallback after another host registers the manifest again', async () => {
    const remote = await serveManifest('disconnect');
    const blocked = deferred();
    const release = deferred();
    const retryBlocked = deferred();
    const releaseRetry = deferred();
    const fallback = manifest();
    fallback.metaData.remoteEntry.name = 'fallback-entry.js';
    const host = createHost(remote.url, [
      {
        name: 'delayed-error-fallback',
        async errorLoadRemote({ lifecycle, id }) {
          if (lifecycle === 'afterResolve' && id === remote.url) {
            blocked.resolve();
            await release.promise;
            return fallback;
          }
        },
        async afterLoadManifest({ manifestJson }) {
          if (manifestJson?.metaData.remoteEntry.name === 'remote-entry.js') {
            retryBlocked.resolve();
            await releaseRetry.promise;
          }
        },
      },
    ]);
    const otherHost = createHost(remote.url, [], 'otherManifest');
    const first = host.loadRemote(remoteId);
    let retry: Promise<unknown> | undefined;
    try {
      await Promise.race([blocked.promise, first]);
      otherHost.registerRemotes(
        [{ name: 'otherManifest', entry: remote.url }],
        { force: true },
      );
      retry = host.loadRemote(remoteId);
      await Promise.race([retryBlocked.promise, retry]);
      release.resolve();
      await expect(first).resolves.toEqual({
        ...loaded,
        entry: '/fallback-entry.js',
      });
      releaseRetry.resolve();
      await expect(retry).resolves.toEqual(loaded);
      await expect(host.loadRemote(remoteId)).resolves.toEqual(loaded);
    } finally {
      release.resolve();
      releaseRetry.resolve();
      await Promise.allSettled([first, retry]);
    }
  }, 3000);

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
});
