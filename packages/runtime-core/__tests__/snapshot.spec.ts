import { assert, describe, it } from '@rstest/core';
import { generatePreloadAssets } from '../src/plugins/generate-preload-assets';
import { ModuleFederation } from '../src';
import { getGlobalSnapshot, resetFederationGlobalInfo } from '../src/global';

describe('snapshot', () => {
  beforeEach(() => {
    resetFederationGlobalInfo();
  });

  it.each([false, true])(
    'reads child snapshots only with depsRemote=%s',
    (depsRemote) => {
      const host = new ModuleFederation({ name: 'host', remotes: [] });
      const remote = {
        name: 'shop',
        entry: 'https://shop.test/mf-manifest.json',
      };
      const snapshot = {
        version: '1',
        buildVersion: '1',
        globalName: 'shop',
        publicPath: 'https://shop.test/',
        remoteEntry: 'entry.js',
        remoteEntryType: 'module' as const,
        remoteTypes: '',
        remoteTypesZip: '',
        shared: [],
        modules: [],
        remotesInfo: { cart: { matchedVersion: '1' } },
      };
      let visited = false;
      const { entryAssets } = generatePreloadAssets(
        host,
        {
          remote,
          preloadConfig: { nameOrAlias: remote.name, depsRemote },
        },
        remote,
        {
          get 'cart:1'() {
            visited = true;
            return {
              ...snapshot,
              publicPath: 'https://cart.test/',
              remotesInfo: {},
            };
          },
        },
        snapshot,
      );
      expect(visited).toBe(depsRemote);
      expect(entryAssets.map((asset) => asset.url)).toEqual(
        depsRemote
          ? ['https://shop.test/entry.js', 'https://cart.test/entry.js']
          : ['https://shop.test/entry.js'],
      );
    },
  );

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
