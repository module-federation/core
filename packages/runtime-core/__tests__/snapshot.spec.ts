import { assignRemoteInfo } from '../src/plugins/snapshot';
import { assert, describe, it, rs } from '@rstest/core';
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
});

it('preserves the producer name and consumer alias when resolving a container global', () => {
  const remote = { name: 'provider', alias: 'dynamic' } as any;
  assignRemoteInfo(remote, {
    remoteEntry: 'entry.js',
    remoteEntryType: 'global',
    globalName: '__FEDERATION_custom:custom__',
    publicPath: 'https://example.com/',
    version: '1',
    buildVersion: 'build',
  } as any);
  expect(remote.name).toBe('provider');
  expect(remote.alias).toBe('dynamic');
  expect(remote.entryGlobalName).toBe('__FEDERATION_custom:custom__');
});

it('retains a shared manifest load for an ordinary caller without a signal', async () => {
  const remote = {
    name: 'retained-remote',
    entry: 'https://example.test/retained-manifest.json',
  };
  let release!: (response: Response) => void;
  const response = new Promise<Response>((resolve) => {
    release = resolve;
  });
  let enter!: (init: RequestInit | undefined) => void;
  const entered = new Promise<RequestInit | undefined>((resolve) => {
    enter = resolve;
  });
  const fallback = rs
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async (_url, init) => {
      enter(init);
      return response;
    });
  const beforeLoad = rs.fn((_url: string, init?: RequestInit) => {
    if (init) init.headers = { 'x-test-manifest': 'retained' };
    return undefined;
  });
  const first = new ModuleFederation({
    name: 'first-host',
    plugins: [{ name: 'decline-manifest', fetch: beforeLoad }],
  });
  const second = new ModuleFederation({ name: 'second-host' });
  try {
    const controller = new AbortController();
    const cancelled = first.snapshotHandler.loadRemoteSnapshotInfo({
      moduleInfo: remote,
      signal: controller.signal,
    });
    const init = await entered;
    expect(init).toBe(beforeLoad.mock.calls[0][1]);
    expect(init?.headers).toEqual({ 'x-test-manifest': 'retained' });
    expect(init?.signal).toBeDefined();
    expect(init?.signal).not.toBe(controller.signal);

    const ordinary = second.snapshotHandler.loadRemoteSnapshotInfo({
      moduleInfo: remote,
      initiator: 'preloadRemote',
    });
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    controller.abort(new Error('cancelled subscriber'));
    await expect(cancelled).rejects.toThrow('cancelled subscriber');
    expect(init?.signal?.aborted).toBe(false);
    release(
      new Response(
        JSON.stringify({
          metaData: {
            name: remote.name,
            globalName: remote.name,
            publicPath: 'https://example.test/',
            remoteEntry: { name: 'entry.js', path: '', type: 'global' },
            buildInfo: { buildVersion: 'retained-v1' },
          },
          exposes: [],
          shared: [],
          remotes: [],
        }),
      ),
    );
    await expect(ordinary).resolves.toMatchObject({
      remoteSnapshot: { buildVersion: 'retained-v1' },
    });
    expect(fallback).toHaveBeenCalledTimes(1);
  } finally {
    fallback.mockRestore();
  }
});

it('handles AbortSignal polyfills without throwIfAborted when loading manifests', async () => {
  const remote = {
    name: 'polyfill-signal-remote',
    entry: 'https://example.test/polyfill-signal-manifest.json',
  };
  const fetchSpy = rs.spyOn(globalThis, 'fetch').mockResolvedValue(
    new Response(
      JSON.stringify({
        metaData: {
          name: remote.name,
          globalName: remote.name,
          publicPath: 'https://example.test/',
          remoteEntry: { name: 'entry.js', path: '', type: 'global' },
          buildInfo: { buildVersion: 'polyfill-v1' },
        },
        exposes: [],
        shared: [],
        remotes: [],
      }),
    ),
  );
  const host = new ModuleFederation({ name: 'polyfill-signal-host' });
  try {
    const nonAbortedPolyfill = {
      aborted: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    } as unknown as AbortSignal;
    await expect(
      host.snapshotHandler.loadRemoteSnapshotInfo({
        moduleInfo: remote,
        signal: nonAbortedPolyfill,
      }),
    ).resolves.toMatchObject({
      remoteSnapshot: { buildVersion: 'polyfill-v1' },
    });

    const abortedNoReason = {
      aborted: true,
      addEventListener: () => {},
      removeEventListener: () => {},
    } as unknown as AbortSignal;
    await expect(
      host.snapshotHandler.loadRemoteSnapshotInfo({
        moduleInfo: remote,
        signal: abortedNoReason,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });

    const customReason = new Error('polyfill abort reason');
    const abortedWithReason = {
      aborted: true,
      reason: customReason,
      addEventListener: () => {},
      removeEventListener: () => {},
    } as unknown as AbortSignal;
    await expect(
      host.snapshotHandler.loadRemoteSnapshotInfo({
        moduleInfo: remote,
        signal: abortedWithReason,
      }),
    ).rejects.toBe(customReason);
  } finally {
    fetchSpy.mockRestore();
  }
});
