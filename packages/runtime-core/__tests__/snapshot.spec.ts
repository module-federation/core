import { assert, describe, it } from '@rstest/core';
import type { Manifest } from '@module-federation/sdk';
import { ModuleFederation } from '../src';
import { getGlobalSnapshot, resetFederationGlobalInfo } from '../src/global';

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

  it('infers an auto public path from the fetched manifest URL', async () => {
    const manifestUrl = '/remote-web/mf-manifest.json';
    const resolvedManifestUrl =
      'https://example.test/remote-web/mf-manifest.json';
    const response = new Response(
      JSON.stringify({
        id: 'catalog',
        name: 'catalog',
        metaData: {
          name: 'catalog',
          publicPath: 'auto',
          type: 'app',
          buildInfo: { buildVersion: '1.0.0' },
          remoteEntry: {
            name: 'catalog.web.lynx.bundle',
            path: '',
            type: 'global',
          },
          types: { name: '', path: '' },
          globalName: 'catalog',
        },
        remotes: [],
        shared: [],
        exposes: [],
      }),
      { headers: { 'Content-Type': 'application/json' } },
    );
    Object.defineProperty(response, 'url', { value: resolvedManifestUrl });

    const instance = new ModuleFederation({
      name: 'host',
      remotes: [{ name: 'catalog', entry: manifestUrl }],
      plugins: [
        {
          name: 'resolved-manifest-fetch',
          fetch: async () => response,
        },
      ],
    });

    const { remoteSnapshot } =
      await instance.snapshotHandler.loadRemoteSnapshotInfo({
        moduleInfo: { name: 'catalog', entry: manifestUrl },
      });

    expect(remoteSnapshot).toMatchObject({
      version: manifestUrl,
      publicPath: 'https://example.test/remote-web/',
      remoteEntry: 'catalog.web.lynx.bundle',
    });
  });

  it('preserves manifest cache values and associates redirect URLs with their manifest', async () => {
    const manifestUrl = 'https://requested.example/catalog/mf-manifest.json';
    const manifest: Manifest = {
      id: 'catalog',
      name: 'catalog',
      metaData: {
        name: 'catalog',
        globalName: 'catalog',
        publicPath: 'auto',
        type: 'app',
        buildInfo: { buildVersion: '1.0.0', buildName: 'catalog' },
        remoteEntry: {
          name: 'catalog.web.lynx.bundle',
          path: '',
          type: 'global',
        },
      },
      remotes: [],
      shared: [],
      exposes: [],
    };
    const fetchManifest = rs.fn(async () => {
      const response = new Response(JSON.stringify(manifest));
      Object.defineProperty(response, 'url', {
        value: 'https://cdn.example/releases/v1/mf-manifest.json',
      });
      return response;
    });
    const instance = new ModuleFederation({
      name: 'host',
      remotes: [{ name: 'catalog', entry: manifestUrl }],
      plugins: [{ name: 'manifest-fetch', fetch: fetchManifest }],
    });
    const handler = instance.snapshotHandler;
    const loadSnapshot = () =>
      handler.loadRemoteSnapshotInfo({
        moduleInfo: { name: 'catalog', entry: manifestUrl },
      });
    const clearSnapshot = () => {
      delete getGlobalSnapshot()[`catalog:${manifestUrl}`];
      delete handler.manifestLoading[manifestUrl];
    };

    await expect(loadSnapshot()).resolves.toMatchObject({
      remoteSnapshot: { publicPath: 'https://cdn.example/releases/v1/' },
    });
    expect(handler.manifestCache.get(manifestUrl)).toEqual(manifest);

    clearSnapshot();
    await expect(loadSnapshot()).resolves.toMatchObject({
      remoteSnapshot: { publicPath: 'https://cdn.example/releases/v1/' },
    });

    const seededUrl = 'https://seeded.example/catalog/mf-manifest.json';
    handler.manifestCache.set(
      seededUrl,
      handler.manifestCache.get(manifestUrl)!,
    );
    await expect(
      handler.loadRemoteSnapshotInfo({
        moduleInfo: { name: 'seeded-catalog', entry: seededUrl },
      }),
    ).resolves.toMatchObject({
      remoteSnapshot: { publicPath: 'https://seeded.example/catalog/' },
    });

    const replacement: Manifest = {
      ...manifest,
      metaData: { ...manifest.metaData, globalName: 'catalog-replacement' },
    };
    handler.manifestCache.set(manifestUrl, replacement);
    clearSnapshot();
    await expect(loadSnapshot()).resolves.toMatchObject({
      remoteSnapshot: {
        globalName: 'catalog-replacement',
        publicPath: 'https://requested.example/catalog/',
      },
    });
    expect(handler.manifestCache.get(manifestUrl)).toBe(replacement);
    expect(fetchManifest).toHaveBeenCalledTimes(1);
  });

  it('uses the requested manifest URL after parse recovery', async () => {
    const manifestUrl = 'https://requested.example/mf-manifest.json';
    const resolvedManifestUrl =
      'https://redirected.example/v2/mf-manifest.json';
    const recoveredManifest = {
      id: 'catalog',
      name: 'catalog',
      metaData: {
        name: 'catalog',
        publicPath: 'auto',
        type: 'app',
        buildInfo: { buildVersion: '1.0.0' },
        remoteEntry: {
          name: 'catalog.web.lynx.bundle',
          path: 'https://requested.example/',
          type: 'global',
        },
        types: { name: '', path: '' },
        globalName: 'catalog',
      },
      remotes: [],
      shared: [],
      exposes: [],
    };
    const response = new Response('invalid manifest');
    Object.defineProperty(response, 'url', { value: resolvedManifestUrl });
    Object.defineProperty(response, 'json', {
      value: async () => {
        throw new Error('invalid manifest');
      },
    });

    const instance = new ModuleFederation({
      name: 'host',
      remotes: [{ name: 'catalog', entry: manifestUrl }],
      plugins: [
        {
          name: 'failed-manifest-fetch',
          fetch: async () => response,
        },
        {
          name: 'manifest-recovery',
          errorLoadRemote: () => recoveredManifest,
        },
      ],
    });

    const { remoteSnapshot } =
      await instance.snapshotHandler.loadRemoteSnapshotInfo({
        moduleInfo: { name: 'catalog', entry: manifestUrl },
      });

    expect(remoteSnapshot).toMatchObject({
      publicPath: 'https://requested.example/',
    });
    expect(remoteSnapshot?.remoteEntry).toContain('requested.example');
  });

  it('retries a manifest after a failed load', async () => {
    const manifestUrl = 'https://retry.example/mf-manifest.json';
    const manifest = {
      id: 'catalog',
      name: 'catalog',
      metaData: {
        name: 'catalog',
        publicPath: 'https://retry.example/',
        type: 'app',
        buildInfo: { buildVersion: '1.0.0' },
        remoteEntry: {
          name: 'catalog.web.lynx.bundle',
          path: '',
          type: 'global',
        },
        types: { name: '', path: '' },
        globalName: 'catalog',
      },
      remotes: [],
      shared: [],
      exposes: [],
    };
    let fetchCount = 0;
    const instance = new ModuleFederation({
      name: 'host',
      remotes: [{ name: 'catalog', entry: manifestUrl }],
      plugins: [
        {
          name: 'manifest-fetch',
          fetch: async () => {
            fetchCount += 1;
            if (fetchCount === 1) {
              throw new Error('temporary failure');
            }
            return new Response(JSON.stringify(manifest), {
              headers: { 'Content-Type': 'application/json' },
            });
          },
        },
      ],
    });

    await expect(
      instance.snapshotHandler.loadRemoteSnapshotInfo({
        moduleInfo: { name: 'catalog', entry: manifestUrl },
      }),
    ).rejects.toThrow('temporary failure');
    expect(
      instance.snapshotHandler.manifestLoading[manifestUrl],
    ).toBeUndefined();

    await expect(
      instance.snapshotHandler.loadRemoteSnapshotInfo({
        moduleInfo: { name: 'catalog', entry: manifestUrl },
      }),
    ).resolves.toMatchObject({
      remoteSnapshot: { globalName: 'catalog' },
    });
    expect(fetchCount).toBe(2);
  });

  it.each(['failure', 'success'] as const)(
    "does not let an older host request replace another host's manifest after late %s",
    async (completion) => {
      const manifestUrl = 'https://concurrent.example/mf-manifest.json';
      const moduleInfo = { name: 'catalog', entry: manifestUrl };
      const createDeferred = <T>() => {
        let resolve!: (value: T) => void;
        let reject!: (reason: unknown) => void;
        const promise = new Promise<T>((resolvePromise, rejectPromise) => {
          resolve = resolvePromise;
          reject = rejectPromise;
        });
        return { promise, resolve, reject };
      };
      const createResponse = (publicPath: string) =>
        new Response(
          JSON.stringify({
            id: 'catalog',
            name: 'catalog',
            metaData: {
              name: 'catalog',
              globalName: 'catalog',
              publicPath,
              type: 'app',
              buildInfo: { buildVersion: '1.0.0' },
              remoteEntry: { name: 'remoteEntry.js', path: '', type: 'global' },
            },
            remotes: [],
            shared: [],
            exposes: [],
          }),
        );
      const oldFetch = createDeferred<Response>();
      const oldStarted = createDeferred<void>();
      const newFetch = createDeferred<Response>();
      const newStarted = createDeferred<void>();
      const createHost = (
        name: string,
        fetchResult: ReturnType<typeof createDeferred<Response>>,
        started: ReturnType<typeof createDeferred<void>>,
      ) =>
        new ModuleFederation({
          name,
          remotes: [moduleInfo],
          plugins: [
            {
              name: `${name}-fetch`,
              fetch: () => {
                started.resolve();
                return fetchResult.promise;
              },
            },
          ],
        });
      const oldHost = createHost('old-host', oldFetch, oldStarted);
      const newHost = createHost('new-host', newFetch, newStarted);
      const olderLoad = oldHost.snapshotHandler
        .loadRemoteSnapshotInfo({ moduleInfo })
        .catch((error: unknown) => error);
      await oldStarted.promise;

      newHost.snapshotHandler.clearManifestCache(manifestUrl);
      const newerLoad = newHost.snapshotHandler.loadRemoteSnapshotInfo({
        moduleInfo,
      });
      await newStarted.promise;
      const currentLoading =
        newHost.snapshotHandler.manifestLoading[manifestUrl];

      if (completion === 'success') {
        newFetch.resolve(createResponse('https://new.example/'));
        await newerLoad;
        oldFetch.resolve(createResponse('https://old.example/'));
      } else {
        oldFetch.reject(new Error('older request failed'));
      }
      const olderResult = await olderLoad;
      const retainedCurrentLoading =
        newHost.snapshotHandler.manifestLoading[manifestUrl] === currentLoading;
      if (completion === 'failure') {
        newFetch.resolve(createResponse('https://new.example/'));
      }
      await newerLoad;

      if (completion === 'success') {
        expect(olderResult).toMatchObject({
          remoteSnapshot: { publicPath: 'https://old.example/' },
        });
      } else {
        expect(olderResult).toBeInstanceOf(Error);
        expect((olderResult as Error).message).toContain(
          'older request failed',
        );
      }
      expect(retainedCurrentLoading).toBe(true);
      expect(getGlobalSnapshot()[`catalog:${manifestUrl}`]).toMatchObject({
        publicPath: 'https://new.example/',
      });
      expect(oldHost.snapshotHandler.manifestCache.has(manifestUrl)).toBe(
        false,
      );
      expect(
        newHost.snapshotHandler.manifestCache.get(manifestUrl),
      ).toMatchObject({ metaData: { publicPath: 'https://new.example/' } });
    },
  );
});
