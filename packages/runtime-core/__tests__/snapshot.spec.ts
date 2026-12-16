import { assert, describe, expect, it } from '@rstest/core';
import { ModuleFederation } from '../src';
import { getGlobalSnapshot, resetFederationGlobalInfo } from '../src/global';

function createValidManifest(name: string, publicPath: string) {
  return {
    id: name,
    name,
    metaData: {
      name,
      type: 'app',
      buildInfo: { buildVersion: '1.0.0', buildName: name },
      remoteEntry: {
        name: 'remoteEntry.js',
        path: '',
        type: 'global',
      },
      types: { path: '', name: '', zip: '', api: '' },
      globalName: name,
      pluginVersion: '0.0.0',
      publicPath,
    },
    shared: [],
    remotes: [],
    exposes: [
      {
        id: `${name}:say`,
        name: 'say',
        path: './say',
        assets: { js: { sync: [], async: [] }, css: { sync: [], async: [] } },
      },
    ],
  };
}

async function flushMicrotasks(turns = 10) {
  for (let i = 0; i < turns; i++) {
    await Promise.resolve();
  }
}

describe('snapshot', () => {
  beforeEach(() => {
    resetFederationGlobalInfo();
  });

  it('The host snapshot is automatically completed', async () => {
    const Remote1Entry =
      'http://localhost:1111/resources/snapshot/remote1/federation-manifest.json';
    const Remote2Entry =
      'http://localhost:1111/resources/snapshot/remote2/federation-manifest.json';
    const FM1 = new ModuleFederation({
      name: '@snapshot/host',
      version: '0.0.3',
      remotes: [
        {
          name: '@snapshot/remote1',
          entry: Remote1Entry,
        },
        {
          name: '@snapshot/remote2',
          entry: Remote2Entry,
        },
      ],
    });

    const module = await FM1.loadRemote<() => string>('@snapshot/remote1/say');
    assert(module);
    expect(module()).toBe('hello world "@snapshot/remote1"');

    const module2 = await FM1.loadRemote<() => string>('@snapshot/remote2/say');
    assert(module2);
    expect(module2()).toBe('hello world "@snapshot/remote2"');

    const globalSnapshot = getGlobalSnapshot();

    assert(globalSnapshot['@snapshot/host']);
    expect(globalSnapshot['@snapshot/host']).toMatchObject({
      version: '0.0.3',
      remotesInfo: {
        '@snapshot/remote1': { matchedVersion: Remote1Entry },
        '@snapshot/remote2': { matchedVersion: Remote2Entry },
      },
    });
  });

  it('clears manifestLoading after an invalid manifest (RUNTIME_013) so a later retry succeeds', async () => {
    const manifestUrl = 'https://cdn.test/invalid-then-valid/mf-manifest.json';
    const remoteName = '@snapshot/invalid-recovery';
    let attempt = 0;

    const host = new ModuleFederation({
      name: '@snapshot/invalid-recovery-host',
      remotes: [{ name: remoteName, entry: manifestUrl }],
      plugins: [
        {
          name: 'mock-manifest-fetch',
          async fetch(url) {
            if (url !== manifestUrl) return;
            attempt += 1;
            const body =
              attempt === 1
                ? { invalid: true }
                : createValidManifest(
                    remoteName,
                    'https://cdn.test/invalid-then-valid/',
                  );
            return new Response(JSON.stringify(body), {
              status: 200,
              headers: { 'content-type': 'application/json' },
            });
          },
        },
      ],
    });

    await expect(
      host.snapshotHandler.loadRemoteSnapshotInfo({
        moduleInfo: { name: remoteName, entry: manifestUrl },
      }),
    ).rejects.toThrow(/RUNTIME-013/);

    expect(host.snapshotHandler.manifestLoading[manifestUrl]).toBeUndefined();

    const { remoteSnapshot } =
      await host.snapshotHandler.loadRemoteSnapshotInfo({
        moduleInfo: { name: remoteName, entry: manifestUrl },
      });
    expect(attempt).toBe(2);
    expect(remoteSnapshot.publicPath).toBe(
      'https://cdn.test/invalid-then-valid/',
    );
  });

  it('clears manifestLoading after a beforeLoadManifest hook failure so a later retry succeeds', async () => {
    const manifestUrl = 'https://cdn.test/hook-fail/mf-manifest.json';
    const remoteName = '@snapshot/hook-recovery';
    let failHook = true;
    let fetches = 0;

    const host = new ModuleFederation({
      name: '@snapshot/hook-recovery-host',
      remotes: [{ name: remoteName, entry: manifestUrl }],
      plugins: [
        {
          name: 'mock-hook-fail',
          async beforeLoadManifest() {
            if (failHook) {
              failHook = false;
              throw new Error('transient beforeLoadManifest failure');
            }
          },
          async fetch(url) {
            if (url !== manifestUrl) return;
            fetches += 1;
            return new Response(
              JSON.stringify(
                createValidManifest(remoteName, 'https://cdn.test/hook-fail/'),
              ),
              {
                status: 200,
                headers: { 'content-type': 'application/json' },
              },
            );
          },
        },
      ],
    });

    await expect(
      host.snapshotHandler.loadRemoteSnapshotInfo({
        moduleInfo: { name: remoteName, entry: manifestUrl },
      }),
    ).rejects.toThrow('transient beforeLoadManifest failure');

    expect(host.snapshotHandler.manifestLoading[manifestUrl]).toBeUndefined();

    const { remoteSnapshot } =
      await host.snapshotHandler.loadRemoteSnapshotInfo({
        moduleInfo: { name: remoteName, entry: manifestUrl },
      });
    expect(fetches).toBe(1);
    expect(remoteSnapshot.publicPath).toBe('https://cdn.test/hook-fail/');
  });

  it('does not deadlock when an async afterLoadManifest hook retries the same manifest URL after a fetch failure', async () => {
    const manifestUrl =
      'https://cdn.test/reentrant-fetch-retry/mf-manifest.json';
    const remoteName = '@snapshot/reentrant-fetch-retry';
    let attempt = 0;
    let retried = false;
    let retryPublicPath: string | undefined;

    const host = new ModuleFederation({
      name: '@snapshot/reentrant-fetch-retry-host',
      remotes: [{ name: remoteName, entry: manifestUrl }],
      plugins: [
        {
          name: 'reentrant-after-load-manifest-fetch',
          async fetch(url) {
            if (url !== manifestUrl) return;
            attempt += 1;
            if (attempt === 1) {
              throw new Error('transient network failure');
            }
            return new Response(
              JSON.stringify(
                createValidManifest(
                  remoteName,
                  'https://cdn.test/reentrant-fetch-retry/',
                ),
              ),
              {
                status: 200,
                headers: { 'content-type': 'application/json' },
              },
            );
          },
          async afterLoadManifest(args) {
            if (args.error && !retried) {
              retried = true;
              const { remoteSnapshot } =
                await args.origin.snapshotHandler.loadRemoteSnapshotInfo({
                  moduleInfo: { name: remoteName, entry: manifestUrl },
                });
              retryPublicPath = remoteSnapshot.publicPath;
            }
          },
        },
      ],
    });

    await expect(
      host.snapshotHandler.loadRemoteSnapshotInfo({
        moduleInfo: { name: remoteName, entry: manifestUrl },
      }),
    ).rejects.toThrow(/RUNTIME-003/);

    expect(retried).toBe(true);
    expect(attempt).toBe(2);
    expect(retryPublicPath).toBe('https://cdn.test/reentrant-fetch-retry/');
    expect(host.snapshotHandler.manifestLoading[manifestUrl]).toBeDefined();

    // Subsequent call resolves from the successful retry without a 3rd fetch
    const { remoteSnapshot } =
      await host.snapshotHandler.loadRemoteSnapshotInfo({
        moduleInfo: { name: remoteName, entry: manifestUrl },
      });
    expect(attempt).toBe(2);
    expect(remoteSnapshot.publicPath).toBe(
      'https://cdn.test/reentrant-fetch-retry/',
    );
  }, 2000);

  it('does not deadlock when an async afterLoadManifest hook retries the same manifest URL after an invalid manifest', async () => {
    const manifestUrl =
      'https://cdn.test/reentrant-invalid-retry/mf-manifest.json';
    const remoteName = '@snapshot/reentrant-invalid-retry';
    let attempt = 0;
    let retried = false;
    let retryPublicPath: string | undefined;

    const host = new ModuleFederation({
      name: '@snapshot/reentrant-invalid-retry-host',
      remotes: [{ name: remoteName, entry: manifestUrl }],
      plugins: [
        {
          name: 'reentrant-after-load-manifest-invalid',
          async fetch(url) {
            if (url !== manifestUrl) return;
            attempt += 1;
            const body =
              attempt === 1
                ? { invalid: true }
                : createValidManifest(
                    remoteName,
                    'https://cdn.test/reentrant-invalid-retry/',
                  );
            return new Response(JSON.stringify(body), {
              status: 200,
              headers: { 'content-type': 'application/json' },
            });
          },
          async afterLoadManifest(args) {
            if (args.error && !retried) {
              retried = true;
              const { remoteSnapshot } =
                await args.origin.snapshotHandler.loadRemoteSnapshotInfo({
                  moduleInfo: { name: remoteName, entry: manifestUrl },
                });
              retryPublicPath = remoteSnapshot.publicPath;
            }
          },
        },
      ],
    });

    await expect(
      host.snapshotHandler.loadRemoteSnapshotInfo({
        moduleInfo: { name: remoteName, entry: manifestUrl },
      }),
    ).rejects.toThrow(/RUNTIME-013/);

    expect(retried).toBe(true);
    expect(attempt).toBe(2);
    expect(retryPublicPath).toBe('https://cdn.test/reentrant-invalid-retry/');
    expect(host.snapshotHandler.manifestLoading[manifestUrl]).toBeDefined();

    // Subsequent call resolves from the successful retry without a 3rd fetch
    const { remoteSnapshot } =
      await host.snapshotHandler.loadRemoteSnapshotInfo({
        moduleInfo: { name: remoteName, entry: manifestUrl },
      });
    expect(attempt).toBe(2);
    expect(remoteSnapshot.publicPath).toBe(
      'https://cdn.test/reentrant-invalid-retry/',
    );
  }, 2000);

  it('does not let an older failing manifest load delete a newer in-flight manifestLoading entry', async () => {
    const manifestUrl = 'https://cdn.test/stale-race/mf-manifest.json';
    const remoteName = '@snapshot/stale-race';
    const resolvers: Array<{
      resolve: (res: Response) => void;
      reject: (err: Error) => void;
    }> = [];
    const fetchArrived: Array<() => void> = [];
    const waitForFetch = () =>
      new Promise<void>((resolve) => {
        fetchArrived.push(resolve);
      });

    const host = new ModuleFederation({
      name: '@snapshot/stale-race-host',
      remotes: [{ name: remoteName, entry: manifestUrl }],
      plugins: [
        {
          name: 'deferred-manifest-fetch',
          fetch(url) {
            if (url !== manifestUrl) return;
            return new Promise<Response>((resolve, reject) => {
              resolvers.push({ resolve, reject });
              fetchArrived.shift()?.();
            });
          },
        },
      ],
    });

    const firstFetch = waitForFetch();
    const firstLoad = host.snapshotHandler.loadRemoteSnapshotInfo({
      moduleInfo: { name: remoteName, entry: manifestUrl },
    });
    firstLoad.catch(() => {});
    await firstFetch;
    expect(resolvers).toHaveLength(1);

    // Force re-register clears manifestLoading and allows a newer in-flight load
    host.registerRemotes([{ name: remoteName, entry: manifestUrl }], {
      force: true,
    });

    const secondFetch = waitForFetch();
    const secondLoad = host.snapshotHandler.loadRemoteSnapshotInfo({
      moduleInfo: { name: remoteName, entry: manifestUrl },
    });
    await secondFetch;
    expect(resolvers).toHaveLength(2);

    const newerEntry = host.snapshotHandler.manifestLoading[manifestUrl];
    expect(newerEntry).toBeDefined();

    // Reject the stale first request
    resolvers[0].reject(new Error('stale network failure'));
    await expect(firstLoad).rejects.toThrow(/RUNTIME-003/);

    // A 3rd caller while the 2nd fetch is still pending must coalesce onto the
    // 2nd fetch instead of issuing a 3rd network request.
    const thirdLoad = host.snapshotHandler.loadRemoteSnapshotInfo({
      moduleInfo: { name: remoteName, entry: manifestUrl },
    });
    await flushMicrotasks();
    expect(resolvers).toHaveLength(2);

    // Supplementary check: stale failure must not have deleted the newer entry
    expect(host.snapshotHandler.manifestLoading[manifestUrl]).toBe(newerEntry);

    // Resolve the newer request and confirm both 2nd and 3rd callers share it
    resolvers[1].resolve(
      new Response(
        JSON.stringify(
          createValidManifest(remoteName, 'https://cdn.test/stale-race/'),
        ),
        {
          status: 200,
          headers: { 'content-type': 'application/json' },
        },
      ),
    );
    const [secondResult, thirdResult] = await Promise.all([
      secondLoad,
      thirdLoad,
    ]);
    expect(resolvers).toHaveLength(2);
    expect(secondResult.remoteSnapshot.publicPath).toBe(
      'https://cdn.test/stale-race/',
    );
    expect(thirdResult.remoteSnapshot.publicPath).toBe(
      'https://cdn.test/stale-race/',
    );
  });
});
