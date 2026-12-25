import {
  parseModuleInfoKey,
  isVersionedModuleKey,
  getLoadedGlobalModuleInfo,
  mergeGlobalModuleInfo,
  getResourceUrl,
  type FederationGlobalLike,
} from '../src';

function createVmokLikeGlobalModuleInfo(): Record<string, unknown> {
  return {
    extendInfos: {
      region: 'cn',
      overrides: {},
      grayscale: 3,
      dynamicModulesInfo: {
        '@goofy-deploy-vmok-explore/app1': {
          version: '1.0.66',
          alias: 'goofy-app1',
        },
        '@vmok-e2e/ssr-remote': {
          version: 'deploy_channel',
          alias: 'ssr-remote-demo',
        },
      },
    },
    'app:@vmok-e2e/edenx-demo-app1': {
      consumerList: [],
      buildVersion: '1.0.0.7344',
      version: '0.0.7005',
      globalName: '__VMOK_@vmok-e2e/edenx-demo-app1:1.0.0.7344__',
      remoteEntry: 'vmok-remote-entry.0494d678.js',
      remoteEntryType: 'global',
      publicPath: '//cdn.example.com/edenx-demo-app1/',
      netType: 'INTRANET',
      remotesInfo: {
        'app:@vmok-e2e/edenx-demo-app2': {
          moduleSource: 'static-module',
          matchedVersion: '0.0.6635',
        },
        'app:@goofy-deploy-vmok-explore/app2': {
          moduleSource: 'dynamic-module',
          name: '@goofy-deploy-vmok-explore/app2',
          matchedVersion: 'deploy_channel',
          alias: 'goofy-app2',
        },
        'app:@goofy-deploy-vmok-explore/app3': {
          moduleSource: 'dynamic-module',
          name: '@goofy-deploy-vmok-explore/app3',
          matchedVersion: 'deploy_channel',
          alias: 'goofy-app3',
        },
        'app:@goofy-deploy-vmok-explore/app1': {
          moduleSource: 'dynamic-module',
          name: '@goofy-deploy-vmok-explore/app1',
          matchedVersion: '1.0.66',
          alias: 'goofy-app1',
        },
        'app:@vmok-e2e/ssr-remote': {
          moduleSource: 'dynamic-module',
          name: '@vmok-e2e/ssr-remote',
          matchedVersion: 'deploy_channel',
          alias: 'ssr-remote-demo',
        },
      },
      shared: [{ sharedName: 'react', version: '18.3.1' }],
      modules: [{ moduleName: '.', modulePath: '.' }],
    },
    'app:@vmok-e2e/ssr-remote:deploy_channel': {
      buildVersion: '1.0.0.2255',
      version: 'deploy_channel',
      globalName: '__VMOK_@vmok-e2e/ssr-remote:1.0.0.2255__',
      remoteEntry: 'vmok-remote-entry.8269250c.js',
      ssrRemoteEntry: 'vmok-remote-entry.8c2af51d.js',
      remoteEntryType: 'global',
      publicPath: '//cdn.example.com/ssr-remote/',
      remotesInfo: {},
      shared: [{ sharedName: 'react', version: '18.3.1' }],
      modules: [{ moduleName: 'Image', modulePath: './Image' }],
      netType: 'INTRANET',
      projectId: 54275,
      realVersion: '0.0.3049',
    },
    'app:@goofy-deploy-vmok-explore/app3:deploy_channel': {
      buildVersion: '1.0.0.137',
      version: 'deploy_channel',
      globalName: '__VMOK_@goofy-deploy-vmok-explore/app3:1.0.0.137__',
      remoteEntry: 'vmok-remote-entry.98e36406.js',
      remoteEntryType: 'global',
      publicPath: '//cdn.example.com/app3/',
      remotesInfo: {
        'app:@goofy-deploy-vmok-explore/app2': {
          moduleSource: 'static-module',
          matchedVersion: '0.0.179',
        },
        'app:@goofy-deploy-vmok-explore/app1': {
          moduleSource: 'static-module',
          matchedVersion: '1.0.31',
        },
        'app:@vmok-e2e/edenx-demo-app2': {
          moduleSource: 'dynamic-module',
          name: '@vmok-e2e/edenx-demo-app2',
          matchedVersion: '0.0.7534',
          alias: 'edenx-demo-app2',
        },
      },
      shared: [],
      modules: [{ moduleName: 'card', modulePath: './card' }],
      projectId: 60573,
      realVersion: '0.1.3198',
    },
    'app:@goofy-deploy-vmok-explore/app2:deploy_channel': {
      buildVersion: '1.0.0.85',
      version: 'deploy_channel',
      remoteEntry: 'vmok-remote-entry.bd8c426c.js',
      remotesInfo: {},
      modules: [{ moduleName: 'button', modulePath: './button' }],
      realVersion: '0.4.178',
    },
    'app:@goofy-deploy-vmok-explore/app2:0.0.179': {
      buildVersion: '1.0.0.68',
      version: '0.0.179',
      remoteEntry: 'vmok-remote-entry.8f5a0780.js',
      remotesInfo: {},
      modules: [{ moduleName: 'button', modulePath: './button' }],
    },
    'app:@goofy-deploy-vmok-explore/app1:1.0.31': {
      buildVersion: '1.0.0.88',
      version: '1.0.31',
      remoteEntry: 'vmok-remote-entry.d25f0d1b.js',
      remotesInfo: {},
      modules: [{ moduleName: 'button', modulePath: './button' }],
    },
    'app:@goofy-deploy-vmok-explore/app1:1.0.66': {
      buildVersion: '1.0.0.121',
      version: '1.0.66',
      remoteEntry: 'vmok-remote-entry.2fdb4ca7.js',
      remotesInfo: {},
      modules: [{ moduleName: 'button', modulePath: './button' }],
    },
    'app:@goofy-deploy-vmok-explore/app1:https://vmok-app1.example.com/vmok-manifest.json':
      {
        remoteEntry: 'https://vmok-app1.example.com/vmok-manifest.json',
      },
    'app:@vmok-e2e/edenx-demo-app2:0.0.6635': {
      buildVersion: '1.0.0.7302',
      version: '0.0.6635',
      remoteEntry: 'vmok-remote-entry.624e1dd4.js',
      remotesInfo: {},
      modules: [{ moduleName: 'Button', modulePath: './Button' }],
    },
    'app:@vmok-e2e/edenx-demo-app2:0.0.7534': {
      buildVersion: '1.0.0.8437',
      version: '0.0.7534',
      remoteEntry: 'vmok-remote-entry.c6e31405.js',
      remotesInfo: {},
      modules: [{ moduleName: 'Button', modulePath: './Button' }],
    },
  };
}

describe('parseModuleInfoKey / isVersionedModuleKey', () => {
  it('identifies unversioned top-level consumer keys with or without type prefix', () => {
    expect(parseModuleInfoKey('app:@vmok-e2e/edenx-demo-app1')).toEqual({
      rawKey: 'app:@vmok-e2e/edenx-demo-app1',
      typePrefix: 'app',
      name: '@vmok-e2e/edenx-demo-app1',
      hasVersion: false,
    });
    expect(isVersionedModuleKey('app:@vmok-e2e/edenx-demo-app1')).toBe(false);

    expect(parseModuleInfoKey('@vmok-e2e/edenx-demo-app1')).toEqual({
      rawKey: '@vmok-e2e/edenx-demo-app1',
      name: '@vmok-e2e/edenx-demo-app1',
      hasVersion: false,
    });
    expect(isVersionedModuleKey('@vmok-e2e/edenx-demo-app1')).toBe(false);

    expect(parseModuleInfoKey('npm:@scope/shared-lib')).toEqual({
      rawKey: 'npm:@scope/shared-lib',
      typePrefix: 'npm',
      name: '@scope/shared-lib',
      hasVersion: false,
    });
    expect(isVersionedModuleKey('npm:@scope/shared-lib')).toBe(false);
  });

  it('parses versioned semver, channel, and manifest URL keys', () => {
    expect(
      parseModuleInfoKey('app:@goofy-deploy-vmok-explore/app1:1.0.66'),
    ).toEqual({
      rawKey: 'app:@goofy-deploy-vmok-explore/app1:1.0.66',
      typePrefix: 'app',
      name: '@goofy-deploy-vmok-explore/app1',
      version: '1.0.66',
      hasVersion: true,
    });
    expect(
      parseModuleInfoKey('app:@goofy-deploy-vmok-explore/app2:deploy_channel'),
    ).toEqual({
      rawKey: 'app:@goofy-deploy-vmok-explore/app2:deploy_channel',
      typePrefix: 'app',
      name: '@goofy-deploy-vmok-explore/app2',
      version: 'deploy_channel',
      hasVersion: true,
    });
    expect(
      parseModuleInfoKey(
        'app:@goofy-deploy-vmok-explore/app1:https://vmok-app1.example.com:8443/vmok-manifest.json',
      ),
    ).toEqual({
      rawKey:
        'app:@goofy-deploy-vmok-explore/app1:https://vmok-app1.example.com:8443/vmok-manifest.json',
      typePrefix: 'app',
      name: '@goofy-deploy-vmok-explore/app1',
      version: 'https://vmok-app1.example.com:8443/vmok-manifest.json',
      hasVersion: true,
    });
    expect(
      parseModuleInfoKey('@scope/app1:http://localhost:3001/mf-manifest.json'),
    ).toEqual({
      rawKey: '@scope/app1:http://localhost:3001/mf-manifest.json',
      name: '@scope/app1',
      version: 'http://localhost:3001/mf-manifest.json',
      hasVersion: true,
    });
    expect(
      isVersionedModuleKey(
        'app:@goofy-deploy-vmok-explore/app2:deploy_channel',
      ),
    ).toBe(true);
  });

  it('handles edge cases where the module itself is named "app" or uses custom typePrefixes', () => {
    expect(parseModuleInfoKey('app:1.0.0')).toEqual({
      rawKey: 'app:1.0.0',
      name: 'app',
      version: '1.0.0',
      hasVersion: true,
    });
    expect(
      parseModuleInfoKey('app:https://example.com/mf-manifest.json'),
    ).toEqual({
      rawKey: 'app:https://example.com/mf-manifest.json',
      name: 'app',
      version: 'https://example.com/mf-manifest.json',
      hasVersion: true,
    });
    expect(
      parseModuleInfoKey('widget:my-card', { typePrefixes: ['widget'] }),
    ).toEqual({
      rawKey: 'widget:my-card',
      typePrefix: 'widget',
      name: 'my-card',
      hasVersion: false,
    });
    expect(parseModuleInfoKey('npm:vue')).toEqual({
      rawKey: 'npm:vue',
      typePrefix: 'npm',
      name: 'vue',
      hasVersion: false,
    });
    expect(parseModuleInfoKey('app:vendor')).toEqual({
      rawKey: 'app:vendor',
      typePrefix: 'app',
      name: 'vendor',
      hasVersion: false,
    });
    expect(parseModuleInfoKey('app:v1.2.3')).toEqual({
      rawKey: 'app:v1.2.3',
      name: 'app',
      version: 'v1.2.3',
      hasVersion: true,
    });
  });
});

describe('getLoadedGlobalModuleInfo', () => {
  afterEach(() => {
    delete (globalThis as Record<string, unknown>)['__FEDERATION__'];
    delete (globalThis as Record<string, unknown>)['__VMOK__'];
  });

  it('extracts only the loaded remote and pruned consumer entry from __FEDERATION__.__INSTANCES__', () => {
    const fullModuleInfo = createVmokLikeGlobalModuleInfo();
    const fed: FederationGlobalLike = {
      moduleInfo: fullModuleInfo,
      __INSTANCES__: [
        {
          name: '@vmok-e2e/edenx-demo-app1',
          options: {
            name: '@vmok-e2e/edenx-demo-app1',
            remotes: [
              {
                name: '@vmok-e2e/ssr-remote',
                alias: 'ssr-remote-demo',
                version: 'deploy_channel',
              },
            ],
          },
          moduleCache: new Map([
            [
              '@vmok-e2e/ssr-remote',
              {
                remoteInfo: {
                  name: '@vmok-e2e/ssr-remote',
                  version: 'deploy_channel',
                },
              },
            ],
          ]),
        },
      ],
    };

    const extracted = getLoadedGlobalModuleInfo({ federationGlobal: fed });

    expect(Object.keys(extracted)).toEqual([
      'app:@vmok-e2e/edenx-demo-app1',
      'app:@vmok-e2e/ssr-remote:deploy_channel',
    ]);
    // Custom top-level keys like extendInfos are not force-included
    expect(extracted['extendInfos']).toBeUndefined();
    // Custom per-entry fields are preserved verbatim
    expect(extracted['app:@vmok-e2e/ssr-remote:deploy_channel']).toMatchObject({
      projectId: 54275,
      realVersion: '0.0.3049',
      netType: 'INTRANET',
    });
    // Consumer remotesInfo is pruned down to only the loaded remote
    const consumer = extracted['app:@vmok-e2e/edenx-demo-app1'] as Record<
      string,
      unknown
    >;
    expect(
      Object.keys(consumer['remotesInfo'] as Record<string, unknown>),
    ).toEqual(['app:@vmok-e2e/ssr-remote']);
  });

  it('disambiguates multi-version transitive dependencies accurately', () => {
    const fullModuleInfo = createVmokLikeGlobalModuleInfo();
    const fed: FederationGlobalLike = {
      moduleInfo: fullModuleInfo,
      __INSTANCES__: [
        {
          name: '@vmok-e2e/edenx-demo-app1',
          moduleCache: new Map([
            [
              '@goofy-deploy-vmok-explore/app3',
              {
                remoteInfo: {
                  name: '@goofy-deploy-vmok-explore/app3',
                  version: 'deploy_channel',
                },
              },
            ],
          ]),
        },
      ],
    };

    const extracted = getLoadedGlobalModuleInfo({ federationGlobal: fed });

    // Must select the exact versions referenced by app3:deploy_channel, NOT host's other versions
    expect(Object.keys(extracted)).toEqual([
      'app:@vmok-e2e/edenx-demo-app1',
      'app:@goofy-deploy-vmok-explore/app3:deploy_channel',
      'app:@goofy-deploy-vmok-explore/app2:0.0.179',
      'app:@goofy-deploy-vmok-explore/app1:1.0.31',
      'app:@vmok-e2e/edenx-demo-app2:0.0.7534',
    ]);
    expect(
      extracted['app:@goofy-deploy-vmok-explore/app2:deploy_channel'],
    ).toBeUndefined();
    expect(
      extracted['app:@goofy-deploy-vmok-explore/app1:1.0.66'],
    ).toBeUndefined();
    expect(extracted['app:@vmok-e2e/edenx-demo-app2:0.0.6635']).toBeUndefined();
  });

  it('supports includeTransitive: false and pruneConsumerRemotesInfo: false', () => {
    const fullModuleInfo = createVmokLikeGlobalModuleInfo();
    const fed: FederationGlobalLike = {
      moduleInfo: fullModuleInfo,
      __INSTANCES__: [
        {
          name: '@vmok-e2e/edenx-demo-app1',
          moduleCache: new Map([
            [
              '@goofy-deploy-vmok-explore/app3',
              {
                remoteInfo: {
                  name: '@goofy-deploy-vmok-explore/app3',
                  version: 'deploy_channel',
                },
              },
            ],
          ]),
        },
      ],
    };

    const extracted = getLoadedGlobalModuleInfo({
      federationGlobal: fed,
      includeTransitive: false,
      pruneConsumerRemotesInfo: false,
    });

    expect(Object.keys(extracted)).toEqual([
      'app:@vmok-e2e/edenx-demo-app1',
      'app:@goofy-deploy-vmok-explore/app3:deploy_channel',
    ]);
    const consumer = extracted['app:@vmok-e2e/edenx-demo-app1'] as Record<
      string,
      unknown
    >;
    expect(
      Object.keys(consumer['remotesInfo'] as Record<string, unknown>),
    ).toHaveLength(5);
  });

  it('supports request-scoped remoteNames (by name or alias) without leaking unrelated cached producer instances', () => {
    const fullModuleInfo = createVmokLikeGlobalModuleInfo();
    const fed: FederationGlobalLike = {
      moduleInfo: fullModuleInfo,
      __INSTANCES__: [
        {
          name: '@vmok-e2e/edenx-demo-app1',
          moduleCache: new Map([
            [
              '@vmok-e2e/ssr-remote',
              { remoteInfo: { name: '@vmok-e2e/ssr-remote' } },
            ],
            [
              '@goofy-deploy-vmok-explore/app2',
              { remoteInfo: { name: '@goofy-deploy-vmok-explore/app2' } },
            ],
          ]),
        },
        // Producer container instance cached from an earlier request
        {
          name: '@goofy-deploy-vmok-explore/app2',
          options: {
            name: '@goofy-deploy-vmok-explore/app2',
            id: '@goofy-deploy-vmok-explore/app2:1.0.0.85',
          },
          moduleCache: new Map(),
        },
      ],
    };

    const extractedByAlias = getLoadedGlobalModuleInfo({
      federationGlobal: fed,
      remoteNames: ['ssr-remote-demo'],
    });

    expect(Object.keys(extractedByAlias)).toEqual([
      'app:@vmok-e2e/edenx-demo-app1',
      'app:@vmok-e2e/ssr-remote:deploy_channel',
    ]);
  });

  it('follows nested remote container instances matched via buildVersion id', () => {
    const fullModuleInfo = createVmokLikeGlobalModuleInfo();
    const fed: FederationGlobalLike = {
      moduleInfo: fullModuleInfo,
      __INSTANCES__: [
        {
          name: '@vmok-e2e/edenx-demo-app1',
          moduleCache: new Map([
            [
              '@goofy-deploy-vmok-explore/app2',
              {
                remoteInfo: {
                  name: '@goofy-deploy-vmok-explore/app2',
                  version: 'deploy_channel',
                },
              },
            ],
          ]),
        },
        {
          name: '@goofy-deploy-vmok-explore/app2',
          options: {
            name: '@goofy-deploy-vmok-explore/app2',
            id: '@goofy-deploy-vmok-explore/app2:1.0.0.85',
          },
          // Dynamically loaded a manifest URL remote not listed in static remotesInfo
          moduleCache: new Map([
            [
              '@goofy-deploy-vmok-explore/app1',
              {
                remoteInfo: {
                  name: '@goofy-deploy-vmok-explore/app1',
                  entry: 'https://vmok-app1.example.com/vmok-manifest.json',
                },
              },
            ],
          ]),
        },
      ],
    };

    const extracted = getLoadedGlobalModuleInfo({
      federationGlobal: fed,
      instanceNames: ['@vmok-e2e/edenx-demo-app1'],
    });

    expect(Object.keys(extracted)).toEqual([
      'app:@vmok-e2e/edenx-demo-app1',
      'app:@goofy-deploy-vmok-explore/app2:deploy_channel',
      'app:@goofy-deploy-vmok-explore/app1:https://vmok-app1.example.com/vmok-manifest.json',
    ]);
  });

  it('reads globalThis.__FEDERATION__ by default and falls back to __VMOK__', () => {
    const globalObj = globalThis as Record<string, unknown>;
    globalObj['__VMOK__'] = {
      moduleInfo: {
        host: {
          remoteEntry: '',
          remotesInfo: { remoteA: { matchedVersion: '1.0.0' } },
        },
        'remoteA:1.0.0': {
          version: '1.0.0',
          remoteEntry: 'remoteA.js',
          remotesInfo: {},
        },
      },
      __INSTANCES__: [
        {
          name: 'host',
          moduleCache: new Map([
            ['remoteA', { remoteInfo: { name: 'remoteA', version: '1.0.0' } }],
          ]),
        },
      ],
    };

    expect(Object.keys(getLoadedGlobalModuleInfo())).toEqual([
      'host',
      'remoteA:1.0.0',
    ]);

    delete globalObj['__VMOK__'];
    expect(getLoadedGlobalModuleInfo()).toEqual({});
  });
});

describe('mergeGlobalModuleInfo', () => {
  it('keeps consumer non-remotesInfo fields from base and merges remotesInfo by priority', () => {
    const base = {
      'app:@vmok-e2e/edenx-demo-app1': {
        buildVersion: '1.0.0.100',
        remoteEntry: 'client-host-entry.js',
        publicPath: '//client-cdn/',
        shared: [{ sharedName: 'react', version: '18.3.1' }],
        remotesInfo: {
          'app:@vmok-e2e/ssr-remote': { matchedVersion: 'old_channel' },
          'app:@goofy-deploy-vmok-explore/app1': { matchedVersion: '1.0.66' },
        },
      },
    };
    const incoming = {
      'app:@vmok-e2e/edenx-demo-app1': {
        buildVersion: '1.0.0.999',
        remoteEntry: 'server-host-entry.js',
        publicPath: '//server-cdn/',
        remotesInfo: {
          'app:@vmok-e2e/ssr-remote': { matchedVersion: 'deploy_channel' },
          'app:@goofy-deploy-vmok-explore/app2': { matchedVersion: '0.4.178' },
        },
      },
    };

    const incomingWins = mergeGlobalModuleInfo(base, incoming, {
      priority: 'incoming',
    });
    expect(incomingWins['app:@vmok-e2e/edenx-demo-app1']).toEqual({
      buildVersion: '1.0.0.100',
      remoteEntry: 'client-host-entry.js',
      publicPath: '//client-cdn/',
      shared: [{ sharedName: 'react', version: '18.3.1' }],
      remotesInfo: {
        'app:@vmok-e2e/ssr-remote': { matchedVersion: 'deploy_channel' },
        'app:@goofy-deploy-vmok-explore/app1': { matchedVersion: '1.0.66' },
        'app:@goofy-deploy-vmok-explore/app2': { matchedVersion: '0.4.178' },
      },
    });

    const baseWins = mergeGlobalModuleInfo(base, incoming, {
      priority: 'base',
    });
    expect(baseWins['app:@vmok-e2e/edenx-demo-app1']).toEqual({
      buildVersion: '1.0.0.100',
      remoteEntry: 'client-host-entry.js',
      publicPath: '//client-cdn/',
      shared: [{ sharedName: 'react', version: '18.3.1' }],
      remotesInfo: {
        'app:@vmok-e2e/ssr-remote': { matchedVersion: 'old_channel' },
        'app:@goofy-deploy-vmok-explore/app1': { matchedVersion: '1.0.66' },
        'app:@goofy-deploy-vmok-explore/app2': { matchedVersion: '0.4.178' },
      },
    });

    // Inputs are not mutated
    expect(
      base['app:@vmok-e2e/edenx-demo-app1'].remotesInfo[
        'app:@vmok-e2e/ssr-remote'
      ].matchedVersion,
    ).toBe('old_channel');
    expect(
      (
        base['app:@vmok-e2e/edenx-demo-app1'].remotesInfo as Record<
          string,
          unknown
        >
      )['app:@goofy-deploy-vmok-explore/app2'],
    ).toBeUndefined();
  });

  it('atomically replaces versioned producer fields and merges remotesInfo when producer is also a consumer', () => {
    const base = {
      'app:@goofy-deploy-vmok-explore/app3:deploy_channel': {
        buildVersion: '1.0.0.100',
        remoteEntry: 'old-entry.js',
        modules: [{ moduleName: 'card', assets: { js: { sync: ['old.js'] } } }],
        remotesInfo: {
          'app:@goofy-deploy-vmok-explore/app1': { matchedVersion: '1.0.31' },
          'app:@goofy-deploy-vmok-explore/app2': { matchedVersion: '0.0.179' },
        },
      },
    };
    const incoming = {
      'app:@goofy-deploy-vmok-explore/app3:deploy_channel': {
        buildVersion: '1.0.0.200',
        remoteEntry: 'new-entry.js',
        modules: [{ moduleName: 'card', assets: { js: { sync: ['new.js'] } } }],
        remotesInfo: {
          'app:@goofy-deploy-vmok-explore/app2': { matchedVersion: '0.0.200' },
          'app:@vmok-e2e/edenx-demo-app2': { matchedVersion: '0.0.7534' },
        },
      },
    };

    const incomingWins = mergeGlobalModuleInfo(base, incoming, {
      priority: 'incoming',
    });
    expect(
      incomingWins['app:@goofy-deploy-vmok-explore/app3:deploy_channel'],
    ).toEqual({
      buildVersion: '1.0.0.200',
      remoteEntry: 'new-entry.js',
      modules: [{ moduleName: 'card', assets: { js: { sync: ['new.js'] } } }],
      remotesInfo: {
        'app:@goofy-deploy-vmok-explore/app1': { matchedVersion: '1.0.31' },
        'app:@goofy-deploy-vmok-explore/app2': { matchedVersion: '0.0.200' },
        'app:@vmok-e2e/edenx-demo-app2': { matchedVersion: '0.0.7534' },
      },
    });

    const baseWins = mergeGlobalModuleInfo(base, incoming, {
      priority: 'base',
    });
    expect(
      baseWins['app:@goofy-deploy-vmok-explore/app3:deploy_channel'],
    ).toEqual({
      buildVersion: '1.0.0.100',
      remoteEntry: 'old-entry.js',
      modules: [{ moduleName: 'card', assets: { js: { sync: ['old.js'] } } }],
      remotesInfo: {
        'app:@goofy-deploy-vmok-explore/app1': { matchedVersion: '1.0.31' },
        'app:@goofy-deploy-vmok-explore/app2': { matchedVersion: '0.0.179' },
        'app:@vmok-e2e/edenx-demo-app2': { matchedVersion: '0.0.7534' },
      },
    });
  });

  it('handles custom non-module entries via priority or optional mergeCustomEntry hook', () => {
    const base = {
      extendInfos: { region: 'cn', grayscale: 1 },
      'remoteA:1.0.0': { remoteEntry: 'a.js' },
    };
    const incoming = {
      extendInfos: { region: 'us', grayscale: 3 },
      'remoteB:1.0.0': { remoteEntry: 'b.js' },
    };

    const defaultMerged = mergeGlobalModuleInfo(base, incoming);
    expect(defaultMerged).toEqual({
      extendInfos: { region: 'us', grayscale: 3 },
      'remoteA:1.0.0': { remoteEntry: 'a.js' },
      'remoteB:1.0.0': { remoteEntry: 'b.js' },
    });

    const customMerged = mergeGlobalModuleInfo(base, incoming, {
      priority: 'incoming',
      mergeCustomEntry: (key, low, high) => ({
        ...(low as Record<string, unknown>),
        ...(high as Record<string, unknown>),
        mergedKey: key,
      }),
    });
    expect(customMerged['extendInfos']).toEqual({
      region: 'us',
      grayscale: 3,
      mergedKey: 'extendInfos',
    });
  });

  it('supports end-to-end SSR extraction and client merge without losing client metadata', () => {
    const clientModuleInfo = createVmokLikeGlobalModuleInfo();
    const serverModuleInfo = createVmokLikeGlobalModuleInfo();
    // Server refreshed ssr-remote:deploy_channel to a newer build
    serverModuleInfo['app:@vmok-e2e/ssr-remote:deploy_channel'] = {
      ...(serverModuleInfo['app:@vmok-e2e/ssr-remote:deploy_channel'] as Record<
        string,
        unknown
      >),
      buildVersion: '1.0.0.2299',
      remoteEntry: 'vmok-remote-entry.new99999.js',
      realVersion: '0.0.3100',
    };

    const serverPatch = getLoadedGlobalModuleInfo({
      federationGlobal: {
        moduleInfo: serverModuleInfo,
        __INSTANCES__: [
          {
            name: '@vmok-e2e/edenx-demo-app1',
            moduleCache: new Map([
              [
                '@vmok-e2e/ssr-remote',
                { remoteInfo: { name: '@vmok-e2e/ssr-remote' } },
              ],
            ]),
          },
        ],
      },
    });

    const merged = mergeGlobalModuleInfo(clientModuleInfo, serverPatch, {
      priority: 'incoming',
    });

    // Client custom extendInfos and unrelated entries stay intact
    expect(merged['extendInfos']).toEqual(clientModuleInfo['extendInfos']);
    expect(
      Object.keys(
        (merged['app:@vmok-e2e/edenx-demo-app1'] as Record<string, unknown>)[
          'remotesInfo'
        ] as Record<string, unknown>,
      ),
    ).toHaveLength(5);
    // Loaded SSR remote is atomically updated to server's exact build
    expect(merged['app:@vmok-e2e/ssr-remote:deploy_channel']).toMatchObject({
      buildVersion: '1.0.0.2299',
      remoteEntry: 'vmok-remote-entry.new99999.js',
      realVersion: '0.0.3100',
    });
  });

  it('replaces unversioned single-slot provider entries by priority when neither side carries remotesInfo', () => {
    const base = {
      '@ark/model-square': {
        name: '@ark/model-square',
        version: '4281',
        remoteEntry: 'https://cdn.example.com/model-square/4281.js',
      },
    };
    const incoming = {
      '@ark/model-square': {
        name: '@ark/model-square',
        version: '4280',
        remoteEntry: 'https://cdn.example.com/model-square/4280.js',
      },
    };

    expect(
      mergeGlobalModuleInfo(base, incoming, { priority: 'incoming' })[
        '@ark/model-square'
      ],
    ).toEqual(incoming['@ark/model-square']);

    expect(
      mergeGlobalModuleInfo(base, incoming, { priority: 'base' })[
        '@ark/model-square'
      ],
    ).toEqual(base['@ark/model-square']);
  });

  it('supports versioned consumer-only hosts and custom type prefixes such as bnpm in getLoadedGlobalModuleInfo', () => {
    const fed: FederationGlobalLike = {
      moduleInfo: {
        'app:host:1.0.0': {
          version: '1.0.0',
          remotesInfo: {
            'app:@ark/model-square': { matchedVersion: '4280' },
            'app:@ark/unused-billing': { matchedVersion: '9001' },
          },
        },
        'app:@ark/model-square:4280': {
          name: '@ark/model-square',
          version: '4280',
          remoteEntry: 'https://cdn.example.com/model-square/remoteEntry.js',
          remotesInfo: {
            'bnpm:@ark/shared-card': { matchedVersion: '2.1.0' },
          },
        },
        'bnpm:@ark/shared-card:2.1.0': {
          name: '@ark/shared-card',
          version: '2.1.0',
          remoteEntry: 'https://cdn.example.com/shared-card/remoteEntry.js',
        },
        'app:@ark/unused-billing:9001': {
          name: '@ark/unused-billing',
          version: '9001',
          remoteEntry: 'https://cdn.example.com/billing/remoteEntry.js',
        },
      },
      __INSTANCES__: [
        {
          name: 'host',
          options: { name: 'host', version: '1.0.0' },
          moduleCache: new Map([
            [
              '@ark/model-square',
              { remoteInfo: { name: '@ark/model-square', version: '4280' } },
            ],
            [
              '@ark/unused-billing',
              { remoteInfo: { name: '@ark/unused-billing', version: '9001' } },
            ],
          ]),
        },
      ],
    };

    const extracted = getLoadedGlobalModuleInfo({
      federationGlobal: fed,
      remoteNames: ['@ark/model-square'],
      typePrefixes: ['app', 'npm', 'bnpm'],
    });

    expect(Object.keys(extracted).sort()).toEqual([
      'app:@ark/model-square:4280',
      'app:host:1.0.0',
      'bnpm:@ark/shared-card:2.1.0',
    ]);
    expect(extracted['app:host:1.0.0']).toEqual({
      version: '1.0.0',
      remotesInfo: {
        'app:@ark/model-square': { matchedVersion: '4280' },
      },
    });
  });

  it('prefers the actual cached remote version over a drifted host matchedVersion in getLoadedGlobalModuleInfo', () => {
    const fed: FederationGlobalLike = {
      moduleInfo: {
        host: {
          remotesInfo: {
            shop: { matchedVersion: '2' },
          },
        },
        'shop:1': {
          name: 'shop',
          version: '1',
          remoteEntry: 'one.js',
          remotesInfo: {},
        },
        'shop:2': {
          name: 'shop',
          version: '2',
          remoteEntry: 'two.js',
          remotesInfo: {},
        },
      },
      __INSTANCES__: [
        {
          name: 'host',
          moduleCache: new Map([
            ['shop', { remoteInfo: { name: 'shop', version: '1' } }],
          ]),
        },
      ],
    };

    const extracted = getLoadedGlobalModuleInfo({
      federationGlobal: fed,
      instanceNames: ['host'],
      remoteNames: ['shop'],
    });

    expect(Object.keys(extracted).sort()).toEqual(['host', 'shop:1']);
    expect(extracted['shop:1']).toMatchObject({ remoteEntry: 'one.js' });
    expect(extracted['shop:2']).toBeUndefined();
    // Host pointer must also be rewritten from drifted '2' back to the loaded '1'
    expect(
      (extracted['host'] as Record<string, unknown>)['remotesInfo'],
    ).toEqual({
      shop: { matchedVersion: '1' },
    });

    // Merging back into client globalModuleInfo overrides client's drifted host pointer
    const clientMerged = mergeGlobalModuleInfo(
      {
        host: {
          remotesInfo: {
            shop: { matchedVersion: '2' },
            billing: { matchedVersion: '3' },
          },
        },
        'shop:2': {
          name: 'shop',
          version: '2',
          remoteEntry: 'two.js',
          remotesInfo: {},
        },
      },
      extracted,
      { priority: 'incoming' },
    );
    expect(
      (clientMerged['host'] as Record<string, unknown>)['remotesInfo'],
    ).toEqual({
      shop: { matchedVersion: '1' },
      billing: { matchedVersion: '3' },
    });
    expect(clientMerged['shop:1']).toMatchObject({ remoteEntry: 'one.js' });
  });

  it('corrects host matchedVersion for single-slot unversioned providers and multi-version coexistence', () => {
    const fed: FederationGlobalLike = {
      moduleInfo: {
        host: {
          remotesInfo: {
            shop: { matchedVersion: '2' },
            cart: { matchedVersion: '1' },
          },
        },
        'shop:1': {
          name: 'shop',
          version: '1',
          remoteEntry: 'one.js',
          remotesInfo: {},
        },
        'shop:2': {
          name: 'shop',
          version: '2',
          remoteEntry: 'two.js',
          remotesInfo: {},
        },
        'cart:1': {
          name: 'cart',
          version: '1',
          remoteEntry: 'cart.js',
          remotesInfo: {
            shop: { matchedVersion: '2' },
          },
        },
      },
      __INSTANCES__: [
        {
          name: 'host',
          moduleCache: new Map([
            ['shop', { remoteInfo: { name: 'shop', version: '1' } }],
            ['cart', { remoteInfo: { name: 'cart', version: '1' } }],
          ]),
        },
      ],
    };

    const extracted = getLoadedGlobalModuleInfo({
      federationGlobal: fed,
      instanceNames: ['host'],
      remoteNames: ['shop', 'cart'],
    });

    expect(Object.keys(extracted).sort()).toEqual([
      'cart:1',
      'host',
      'shop:1',
      'shop:2',
    ]);
    // Even though shop:2 is present via cart:1, host pointer must point to shop:1
    expect(
      (extracted['host'] as Record<string, unknown>)['remotesInfo'],
    ).toEqual({
      shop: { matchedVersion: '1' },
      cart: { matchedVersion: '1' },
    });

    // Unversioned single-slot provider with embedded version field
    const singleSlotExtracted = getLoadedGlobalModuleInfo({
      federationGlobal: {
        moduleInfo: {
          host: {
            remotesInfo: {
              shop: { matchedVersion: '2' },
            },
          },
          shop: {
            name: 'shop',
            version: '1',
            remoteEntry: 'one.js',
            remotesInfo: {},
          },
        },
        __INSTANCES__: [
          {
            name: 'host',
            moduleCache: new Map([
              ['shop', { remoteInfo: { name: 'shop', version: '1' } }],
            ]),
          },
        ],
      },
      instanceNames: ['host'],
      remoteNames: ['shop'],
    });
    expect(
      (singleSlotExtracted['host'] as Record<string, unknown>)['remotesInfo'],
    ).toEqual({
      shop: { matchedVersion: '1' },
    });
  });

  it('rejects incompatible versioned/URL entries when cacheEntry specifies an unindexed version or manifest URL', () => {
    const manifestUrlV1 = 'https://cdn.example.com/v1/mf-manifest.json';
    const manifestUrlV2 = 'https://cdn.example.com/v2/mf-manifest.json';
    const extracted = getLoadedGlobalModuleInfo({
      federationGlobal: {
        moduleInfo: {
          host: {
            remotesInfo: {
              shop: { matchedVersion: manifestUrlV2 },
              billing: { matchedVersion: '2' },
            },
          },
          [`shop:${manifestUrlV2}`]: {
            remoteEntry: 'https://cdn.example.com/v2/two.js',
            remotesInfo: {},
          },
          'billing:2': {
            remoteEntry: 'billing-two.js',
            remotesInfo: {},
          },
        },
        __INSTANCES__: [
          {
            name: 'host',
            moduleCache: new Map([
              ['shop', { remoteInfo: { name: 'shop', entry: manifestUrlV1 } }],
              ['billing', { remoteInfo: { name: 'billing', version: '1' } }],
            ]),
          },
        ],
      },
      instanceNames: ['host'],
      remoteNames: ['shop', 'billing'],
    });

    expect(extracted[`shop:${manifestUrlV2}`]).toBeUndefined();
    expect(extracted['billing:2']).toBeUndefined();
  });

  it('selects manifest URL remotes when runtime-core stores version=manifestUrl and entry=resolved JS/SSR URL', () => {
    const manifestUrl = 'https://cdn-b.example.com/shop/mf-manifest.json';
    const jsEntryUrl = 'https://cdn-b.example.com/shop/remoteEntry.js';
    const ssrEntryUrl = 'https://cdn-b.example.com/shop/server/remoteEntry.js';

    // 1) Normal browser manifest URL remote WITHOUT buildVersion
    const browserExtracted = getLoadedGlobalModuleInfo({
      federationGlobal: {
        moduleInfo: {
          host: {
            remotesInfo: {
              shop: { matchedVersion: manifestUrl },
            },
          },
          [`shop:${manifestUrl}`]: {
            version: manifestUrl,
            publicPath: 'https://cdn-b.example.com/shop/',
            remoteEntry: 'remoteEntry.js',
            remotesInfo: {},
          },
        },
        __INSTANCES__: [
          {
            name: 'host',
            moduleCache: new Map([
              [
                'shop',
                {
                  remoteInfo: {
                    name: 'shop',
                    version: manifestUrl,
                    entry: jsEntryUrl,
                  },
                },
              ],
            ]),
          },
        ],
      },
      instanceNames: ['host'],
      remoteNames: ['shop'],
    });

    expect(browserExtracted[`shop:${manifestUrl}`]).toMatchObject({
      publicPath: 'https://cdn-b.example.com/shop/',
      remoteEntry: 'remoteEntry.js',
    });
    expect(
      (browserExtracted['host'] as Record<string, unknown>)['remotesInfo'],
    ).toEqual({
      shop: { matchedVersion: manifestUrl },
    });

    // 2) Node SSR manifest URL remote where runtime-core resolved entry to ssrRemoteEntry
    const ssrExtracted = getLoadedGlobalModuleInfo({
      federationGlobal: {
        moduleInfo: {
          host: {
            remotesInfo: {
              shop: { matchedVersion: manifestUrl },
            },
          },
          [`shop:${manifestUrl}`]: {
            version: manifestUrl,
            publicPath: 'https://cdn-b.example.com/shop/',
            remoteEntry: 'remoteEntry.js',
            ssrPublicPath: 'https://cdn-b.example.com/shop/server/',
            ssrRemoteEntry: 'remoteEntry.js',
            remotesInfo: {},
          },
        },
        __INSTANCES__: [
          {
            name: 'host',
            moduleCache: new Map([
              [
                'shop',
                {
                  remoteInfo: {
                    name: 'shop',
                    version: manifestUrl,
                    entry: ssrEntryUrl,
                  },
                },
              ],
            ]),
          },
        ],
      },
      instanceNames: ['host'],
      remoteNames: ['shop'],
    });

    expect(ssrExtracted[`shop:${manifestUrl}`]).toBeDefined();

    // 3) Manifest URL remote with publicPath: 'auto'
    const autoPublicPathExtracted = getLoadedGlobalModuleInfo({
      federationGlobal: {
        moduleInfo: {
          host: {
            remotesInfo: {
              shop: { matchedVersion: manifestUrl },
            },
          },
          [`shop:${manifestUrl}`]: {
            version: manifestUrl,
            publicPath: 'auto',
            remoteEntry: 'remoteEntry.js',
            remotesInfo: {},
          },
        },
        __INSTANCES__: [
          {
            name: 'host',
            moduleCache: new Map([
              [
                'shop',
                {
                  remoteInfo: {
                    name: 'shop',
                    version: manifestUrl,
                    entry: jsEntryUrl,
                  },
                },
              ],
            ]),
          },
        ],
      },
      instanceNames: ['host'],
      remoteNames: ['shop'],
    });

    expect(autoPublicPathExtracted[`shop:${manifestUrl}`]).toBeDefined();
  });

  it('distinguishes two CDN deployments sharing the same buildVersion by manifest URL and resolved entry URL', () => {
    const cdnAManifest = 'https://cdn-a.example.com/shop/mf-manifest.json';
    const cdnBManifest = 'https://cdn-b.example.com/shop/mf-manifest.json';
    const cdnBEntry = 'https://cdn-b.example.com/shop/remoteEntry.js';

    const moduleInfo = {
      host: {
        remotesInfo: {
          shop: { matchedVersion: cdnAManifest },
        },
      },
      [`shop:${cdnAManifest}`]: {
        version: cdnAManifest,
        buildVersion: '1.0.0',
        publicPath: 'https://cdn-a.example.com/shop/',
        remoteEntry: 'remoteEntry.js',
        remotesInfo: {},
      },
      [`shop:${cdnBManifest}`]: {
        version: cdnBManifest,
        buildVersion: '1.0.0',
        publicPath: 'https://cdn-b.example.com/shop/',
        remoteEntry: 'remoteEntry.js',
        remotesInfo: {},
      },
    };

    // With manifest version + resolved JS entry + shared buildVersion -> must pick CDN B and rewrite host pointer
    const withVersion = getLoadedGlobalModuleInfo({
      federationGlobal: {
        moduleInfo,
        __INSTANCES__: [
          {
            name: 'host',
            moduleCache: new Map([
              [
                'shop',
                {
                  remoteInfo: {
                    name: 'shop',
                    version: cdnBManifest,
                    entry: cdnBEntry,
                    buildVersion: '1.0.0',
                  },
                },
              ],
            ]),
          },
        ],
      },
      instanceNames: ['host'],
      remoteNames: ['shop'],
    });

    expect(withVersion[`shop:${cdnBManifest}`]).toBeDefined();
    expect(withVersion[`shop:${cdnAManifest}`]).toBeUndefined();
    expect(
      (withVersion['host'] as Record<string, unknown>)['remotesInfo'],
    ).toEqual({
      shop: { matchedVersion: cdnBManifest },
    });

    // Even when version is omitted and buildVersion fallback runs, CDN A must be rejected and CDN B selected
    const byBuildVersionOnly = getLoadedGlobalModuleInfo({
      federationGlobal: {
        moduleInfo,
        __INSTANCES__: [
          {
            name: 'host',
            moduleCache: new Map([
              [
                'shop',
                {
                  remoteInfo: {
                    name: 'shop',
                    entry: cdnBEntry,
                    buildVersion: '1.0.0',
                  },
                },
              ],
            ]),
          },
        ],
      },
      instanceNames: ['host'],
      remoteNames: ['shop'],
    });

    expect(byBuildVersionOnly[`shop:${cdnBManifest}`]).toBeDefined();
    expect(byBuildVersionOnly[`shop:${cdnAManifest}`]).toBeUndefined();

    // If CDN B is missing from moduleInfo, buildVersion fallback must NOT substitute CDN A
    const cdnBMissing = getLoadedGlobalModuleInfo({
      federationGlobal: {
        moduleInfo: {
          host: moduleInfo.host,
          [`shop:${cdnAManifest}`]: moduleInfo[`shop:${cdnAManifest}`],
        },
        __INSTANCES__: [
          {
            name: 'host',
            moduleCache: new Map([
              [
                'shop',
                {
                  remoteInfo: {
                    name: 'shop',
                    version: cdnBManifest,
                    entry: cdnBEntry,
                    buildVersion: '1.0.0',
                  },
                },
              ],
            ]),
          },
        ],
      },
      instanceNames: ['host'],
      remoteNames: ['shop'],
    });

    expect(cdnBMissing[`shop:${cdnAManifest}`]).toBeUndefined();
  });

  it('matches snapshots that override ssrPublicPath without a dedicated ssrRemoteEntry', () => {
    const manifestUrl = 'https://cdn.example.com/shop/mf-manifest.json';
    const shopSnapshot = {
      name: 'shop',
      version: manifestUrl,
      remoteEntry: 'entry.js',
      publicPath: 'https://cdn.example.com/shop/',
      ssrPublicPath: 'https://internal.example.com/',
      remotesInfo: {},
    };
    // In Node SSR without `ssrRemoteEntry`, runtime-core calls `getResourceUrl(snapshot, snapshot.remoteEntry)`,
    // which resolves `remoteEntry` against `ssrPublicPath` -> `https://internal.example.com/entry.js`.
    const nodeEntryUrl = 'https://internal.example.com/entry.js';

    const extracted = getLoadedGlobalModuleInfo({
      federationGlobal: {
        moduleInfo: {
          host: {
            remotesInfo: {
              shop: { matchedVersion: manifestUrl },
            },
          },
          [`shop:${manifestUrl}`]: shopSnapshot,
        },
        __INSTANCES__: [
          {
            name: 'host',
            moduleCache: new Map([
              [
                'shop',
                {
                  remoteInfo: {
                    name: 'shop',
                    version: manifestUrl,
                    entry: nodeEntryUrl,
                  },
                },
              ],
            ]),
          },
        ],
      },
      instanceNames: ['host'],
      remoteNames: ['shop'],
    });

    expect(extracted[`shop:${manifestUrl}`]).toEqual(shopSnapshot);
    expect(
      (extracted['host'] as Record<string, unknown>)['remotesInfo'],
    ).toEqual({
      shop: { matchedVersion: manifestUrl },
    });

    // Distinguishes two deployments with the same buildVersion & remoteEntry but different ssrPublicPath
    const manifestA = 'https://cdn-a.example.com/mf-manifest.json';
    const manifestB = 'https://cdn-b.example.com/mf-manifest.json';
    const extractedB = getLoadedGlobalModuleInfo({
      federationGlobal: {
        moduleInfo: {
          host: {
            remotesInfo: {
              shop: { matchedVersion: manifestA },
            },
          },
          [`shop:${manifestA}`]: {
            name: 'shop',
            version: manifestA,
            buildVersion: '1.0.0',
            remoteEntry: 'entry.js',
            publicPath: 'https://cdn-a.example.com/',
            ssrPublicPath: 'https://internal-a.example.com/',
            remotesInfo: {},
          },
          [`shop:${manifestB}`]: {
            name: 'shop',
            version: manifestB,
            buildVersion: '1.0.0',
            remoteEntry: 'entry.js',
            publicPath: 'https://cdn-b.example.com/',
            ssrPublicPath: 'https://internal-b.example.com/',
            remotesInfo: {},
          },
        },
        __INSTANCES__: [
          {
            name: 'host',
            moduleCache: new Map([
              [
                'shop',
                {
                  remoteInfo: {
                    name: 'shop',
                    entry: 'https://internal-b.example.com/entry.js',
                    buildVersion: '1.0.0',
                  },
                },
              ],
            ]),
          },
        ],
      },
      instanceNames: ['host'],
      remoteNames: ['shop'],
    });

    expect(extractedB[`shop:${manifestB}`]).toBeDefined();
    expect(extractedB[`shop:${manifestA}`]).toBeUndefined();
    expect(
      (extractedB['host'] as Record<string, unknown>)['remotesInfo'],
    ).toEqual({
      shop: { matchedVersion: manifestB },
    });
  });

  it('matches relative remoteEntry paths like ./entry.js resolved via getResourceUrl', () => {
    const manifestUrl = 'https://cdn.example/mf-manifest.json';
    const shopSnapshot = {
      name: 'shop',
      version: manifestUrl,
      remoteEntry: './entry.js',
      publicPath: 'https://cdn.example/',
      remotesInfo: {},
    };
    const cachedEntryUrl = getResourceUrl(
      shopSnapshot,
      shopSnapshot.remoteEntry,
    );
    expect(cachedEntryUrl).toBe('https://cdn.example/./entry.js');

    const extracted = getLoadedGlobalModuleInfo({
      federationGlobal: {
        moduleInfo: {
          host: {
            remotesInfo: {
              shop: { matchedVersion: manifestUrl },
            },
          },
          [`shop:${manifestUrl}`]: shopSnapshot,
        },
        __INSTANCES__: [
          {
            name: 'host',
            moduleCache: new Map([
              [
                'shop',
                {
                  remoteInfo: {
                    name: 'shop',
                    version: manifestUrl,
                    entry: cachedEntryUrl,
                  },
                },
              ],
            ]),
          },
        ],
      },
      instanceNames: ['host'],
      remoteNames: ['shop'],
    });

    expect(extracted[`shop:${manifestUrl}`]).toEqual(shopSnapshot);
    expect(
      (extracted['host'] as Record<string, unknown>)['remotesInfo'],
    ).toEqual({
      shop: { matchedVersion: manifestUrl },
    });

    // Also covers leading-slash `getResourceUrl` output and protocol-relative `./entry.js`,
    // while still rejecting a different CDN origin.
    const slashManifest = 'https://cdn.example/slash/mf-manifest.json';
    const slashSnapshot = {
      name: 'shop',
      version: slashManifest,
      remoteEntry: '/entry.js',
      publicPath: 'https://cdn.example/',
      remotesInfo: {},
    };
    const slashUrl = getResourceUrl(slashSnapshot, slashSnapshot.remoteEntry);
    expect(slashUrl).toBe('https://cdn.example//entry.js');

    const extractedSlash = getLoadedGlobalModuleInfo({
      federationGlobal: {
        moduleInfo: {
          host: {
            remotesInfo: {
              shop: { matchedVersion: slashManifest },
            },
          },
          [`shop:${slashManifest}`]: slashSnapshot,
        },
        __INSTANCES__: [
          {
            name: 'host',
            moduleCache: new Map([
              [
                'shop',
                {
                  remoteInfo: {
                    name: 'shop',
                    version: slashManifest,
                    entry: slashUrl,
                  },
                },
              ],
            ]),
          },
        ],
      },
      instanceNames: ['host'],
      remoteNames: ['shop'],
    });
    expect(extractedSlash[`shop:${slashManifest}`]).toEqual(slashSnapshot);

    const wrongOrigin = getLoadedGlobalModuleInfo({
      federationGlobal: {
        moduleInfo: {
          host: {
            remotesInfo: {
              shop: { matchedVersion: manifestUrl },
            },
          },
          [`shop:${manifestUrl}`]: shopSnapshot,
        },
        __INSTANCES__: [
          {
            name: 'host',
            moduleCache: new Map([
              [
                'shop',
                {
                  remoteInfo: {
                    name: 'shop',
                    version: manifestUrl,
                    entry: 'https://other-cdn.example/./entry.js',
                  },
                },
              ],
            ]),
          },
        ],
      },
      instanceNames: ['host'],
      remoteNames: ['shop'],
    });
    expect(wrongOrigin[`shop:${manifestUrl}`]).toBeUndefined();
  });

  it('does not leak unrelated cached remotes from a versioned producer-host when remoteNames is set', () => {
    const fed: FederationGlobalLike = {
      moduleInfo: {
        'host:1.0.0': {
          version: '1.0.0',
          remoteEntry: 'host.js',
          remotesInfo: {
            billing: { matchedVersion: '1' },
            shop: { matchedVersion: '1' },
          },
        },
        'billing:1': {
          version: '1',
          remoteEntry: 'billing.js',
          remotesInfo: {},
        },
        'shop:1': {
          version: '1',
          remoteEntry: 'shop.js',
          remotesInfo: {
            other: { matchedVersion: '1' },
          },
        },
        'other:1': {
          version: '1',
          remoteEntry: 'other.js',
          remotesInfo: {},
        },
      },
      __INSTANCES__: [
        {
          name: 'host',
          options: { name: 'host', version: '1.0.0' },
          moduleCache: new Map([
            ['billing', { remoteInfo: { name: 'billing', version: '1' } }],
            ['shop', { remoteInfo: { name: 'shop', version: '1' } }],
          ]),
        },
      ],
    };

    const extracted = getLoadedGlobalModuleInfo({
      federationGlobal: fed,
      instanceNames: ['host'],
      remoteNames: ['billing'],
    });

    expect(Object.keys(extracted).sort()).toEqual(['billing:1', 'host:1.0.0']);
    expect(extracted['shop:1']).toBeUndefined();
    expect(extracted['other:1']).toBeUndefined();
    expect(
      (extracted['host:1.0.0'] as Record<string, unknown>)['remotesInfo'],
    ).toEqual({
      billing: { matchedVersion: '1' },
    });
  });

  it('replaces unversioned single-slot provider with empty remotesInfo: {} and supports explicit consumerKeys', () => {
    const base = {
      shop: {
        name: 'shop',
        version: '2',
        remoteEntry: 'two.js',
        remotesInfo: {},
      },
    };
    const incoming = {
      shop: {
        name: 'shop',
        version: '1',
        remoteEntry: 'one.js',
        remotesInfo: {},
      },
    };

    expect(
      mergeGlobalModuleInfo(base, incoming, { priority: 'incoming' })['shop'],
    ).toEqual(incoming['shop']);
    expect(
      mergeGlobalModuleInfo(base, incoming, { priority: 'base' })['shop'],
    ).toEqual(base['shop']);

    // When consumerKeys is explicitly provided, unversioned keys outside consumerKeys
    // are replaced even if they carry non-empty remotesInfo, while listed keys keep base own fields.
    const withDepsBase = {
      host: {
        remoteEntry: 'client-host.js',
        remotesInfo: { billing: { matchedVersion: '2' } },
      },
      shop: {
        remoteEntry: 'two.js',
        remotesInfo: { cart: { matchedVersion: '2' } },
      },
    };
    const withDepsIncoming = {
      host: {
        remoteEntry: 'server-host.js',
        remotesInfo: { shop: { matchedVersion: '1' } },
      },
      shop: {
        remoteEntry: 'one.js',
        remotesInfo: { cart: { matchedVersion: '1' } },
      },
    };
    const mergedWithRole = mergeGlobalModuleInfo(
      withDepsBase,
      withDepsIncoming,
      { priority: 'incoming', consumerKeys: ['host'] },
    );
    expect(mergedWithRole['host']).toEqual({
      remoteEntry: 'client-host.js',
      remotesInfo: {
        billing: { matchedVersion: '2' },
        shop: { matchedVersion: '1' },
      },
    });
    expect(mergedWithRole['shop']).toEqual({
      remoteEntry: 'one.js',
      remotesInfo: {
        cart: { matchedVersion: '1' },
      },
    });
  });

  it('preserves versioned producer-host artifacts when incoming only carries a remotesInfo pointer patch', () => {
    const base = {
      'host:1.0.0': {
        version: '1.0.0',
        remoteEntry: 'host.js',
        publicPath: 'https://cdn.example.com/host/',
        remotesInfo: {
          billing: { matchedVersion: '2' },
        },
      },
    };
    const incomingPointerPatch = {
      'host:1.0.0': {
        version: '1.0.0',
        remotesInfo: {
          shop: { matchedVersion: '1' },
        },
      },
    };

    const merged = mergeGlobalModuleInfo(base, incomingPointerPatch, {
      priority: 'incoming',
    });
    expect(merged['host:1.0.0']).toEqual({
      version: '1.0.0',
      remoteEntry: 'host.js',
      publicPath: 'https://cdn.example.com/host/',
      remotesInfo: {
        billing: { matchedVersion: '2' },
        shop: { matchedVersion: '1' },
      },
    });
  });
});
