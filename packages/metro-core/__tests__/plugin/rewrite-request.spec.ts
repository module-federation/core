import { describe, expect, it, rs } from '@rstest/core';
import type { ConfigT } from 'metro-config';
import { createRewriteRequest } from '../../src/plugin/rewrite-request';

function createWithOriginalRewrite(rewriteRequestUrl: (url: string) => string) {
  return createRewriteRequest({
    config: {
      projectRoot: '/repo/app',
      server: { rewriteRequestUrl },
    } as unknown as ConfigT,
    originalEntryFilename: 'index.js',
    remoteEntryFilename: 'host.bundle',
    manifestPath: '/repo/app/node_modules/.mf-metro/mf-manifest.json',
    tmpDirPath: '/repo/app/node_modules/.mf-metro',
    getDtsAssetNames: () => ({
      zipName: '@mf-types.zip',
      apiFileName: '@mf-types.d.ts',
    }),
  });
}

describe('createRewriteRequest', () => {
  it('normalizes manifest rewrite paths to posix separators', () => {
    const rewriteRequest = createRewriteRequest({
      config: {
        projectRoot: 'C:\\repo\\app',
        server: {},
      } as any,
      originalEntryFilename: 'index.js',
      remoteEntryFilename: 'mini.bundle',
      manifestPath: 'C:\\repo\\app\\node_modules\\.mf\\mf-manifest.json',
      tmpDirPath: 'C:\\repo\\app\\node_modules\\.mf',
    });

    expect(rewriteRequest('/mf-manifest.json')).toBe(
      '/[metro-project]/node_modules/.mf/mf-manifest.json',
    );
  });

  it('rewrites the path of an entry URL and leaves its origin alone', () => {
    const rewriteRequest = createRewriteRequest({
      // only the fields the rewrite reads
      config: {
        projectRoot: '/repo/app',
        server: {},
      } as unknown as ConfigT,
      originalEntryFilename: 'index.js',
      remoteEntryFilename: 'host.bundle',
      manifestPath: '/repo/app/node_modules/.mf-metro/mf-manifest.json',
      tmpDirPath: '/repo/app/node_modules/.mf-metro',
    });

    // bundle requests are paths
    expect(rewriteRequest('/host.bundle?platform=ios')).toBe(
      '/node_modules/.mf-metro/host.bundle?platform=ios',
    );
    // HMR entry points are full URLs, and the entry name is part of `localhost`
    expect(
      rewriteRequest('http://localhost:8082/host.bundle?platform=ios'),
    ).toBe(
      'http://localhost:8082/node_modules/.mf-metro/host.bundle?platform=ios',
    );
    expect(rewriteRequest('http://host:8082/host.bundle?platform=ios')).toBe(
      'http://host:8082/node_modules/.mf-metro/host.bundle?platform=ios',
    );
  });

  it('routes the workspace-relative Expo entry without matching a sibling app', () => {
    const rewrite = createRewriteRequest({
      config: {
        projectRoot: '/repo/apps/host',
        server: {
          unstable_serverRoot: '/repo',
          rewriteRequestUrl: (url: string) =>
            url.replace('/.expo/.virtual-metro-entry', '/apps/host/index'),
        },
      } as unknown as ConfigT,
      originalEntryFilename: 'index.js',
      remoteEntryFilename: 'mini.bundle',
      tmpDirPath: '/repo/apps/host/node_modules/.mf-metro',
      manifestPath: '/repo/apps/host/node_modules/.mf-metro/mf-manifest.json',
    });
    expect(
      rewrite(
        'http://localhost:8081/.expo/.virtual-metro-entry.bundle?platform=ios#frame',
      ),
    ).toBe(
      'http://localhost:8081/apps/host/node_modules/.mf-metro/index.bundle?platform=ios#frame',
    );
    expect(rewrite('/apps/other/index.bundle')).toBe(
      '/apps/other/index.bundle',
    );
  });

  it('leaves files whose names only start with the manifest name to the configured hook', () => {
    const rewrite = createWithOriginalRewrite(() => '/other.json');
    expect(rewrite('/mf-manifest.json.map')).toBe('/other.json');
  });

  // Input/output pairs recorded from @expo/metro-config 58.0.24
  // getRewriteRequestUrl() for a project whose package.json "main" is index.js.
  const expoQuery =
    'dev=true&minify=false&modulesOnly=false&runModule=true&app=com.example';
  const expoTransformQuery =
    'transform.routerRoot=app&transform.engine=hermes&transform.bytecode=1&unstable_transformProfile=hermes-stable';
  it.each([
    ['', 'ios'],
    ['http://localhost:8081', 'android'],
  ])(
    'routes the Expo native entry for origin %j (%s) to the generated host entry',
    (origin, platform) => {
      const query = `platform=${platform}&${expoQuery}`;
      const request = `${origin}/.expo/.virtual-metro-entry.bundle?${query}`;
      const expoRewrite = `${origin}/index.bundle?${query}&${expoTransformQuery}`;
      const originalRewrite = rs.fn((url: string) =>
        url === request ? expoRewrite : url,
      );
      const rewriteRequest = createWithOriginalRewrite(originalRewrite);

      expect(rewriteRequest(request)).toBe(
        `${origin}/node_modules/.mf-metro/index.bundle?${query}&${expoTransformQuery}`,
      );
      expect(originalRewrite).toHaveBeenCalledTimes(1);
    },
  );

  it.each([
    ['host.bundle', '/node_modules/.mf-metro/host.bundle'],
    [
      'mf-manifest.json',
      '/[metro-project]/node_modules/.mf-metro/mf-manifest.json',
    ],
    ['@mf-types.zip', '/node_modules/.mf-metro/@mf-types.zip'],
    ['@mf-types.d.ts', '/node_modules/.mf-metro/@mf-types.d.ts'],
  ])('maps a configured alias to the Federation %s route', (route, target) => {
    const originalRewrite = rs.fn(
      () => `http://host:8082/${route}?key=value#frame`,
    );
    const rewriteRequest = createWithOriginalRewrite(originalRewrite);

    expect(rewriteRequest('/custom-alias')).toBe(
      `http://host:8082${target}?key=value#frame`,
    );
    expect(originalRewrite).toHaveBeenCalledTimes(1);
    expect(originalRewrite).toHaveBeenCalledWith('/custom-alias');
  });

  it.each([
    ['index.bundle', '/node_modules/.mf-metro/index.bundle'],
    ['index.js.bundle', '/node_modules/.mf-metro/index.js.bundle'],
    ['host.bundle', '/node_modules/.mf-metro/host.bundle'],
    [
      'mf-manifest.json',
      '/[metro-project]/node_modules/.mf-metro/mf-manifest.json',
    ],
    ['@mf-types.zip', '/node_modules/.mf-metro/@mf-types.zip'],
    ['@mf-types.d.ts', '/node_modules/.mf-metro/@mf-types.d.ts'],
  ])(
    'keeps direct Federation %s routing ahead of the configured hook',
    (route, target) => {
      const originalRewrite = rs.fn(() => '/different-entry.bundle');
      const rewriteRequest = createWithOriginalRewrite(originalRewrite);

      expect(rewriteRequest(`http://host:8082/${route}?key=value#frame`)).toBe(
        `http://host:8082${target}?key=value#frame`,
      );
      expect(originalRewrite).not.toHaveBeenCalled();
    },
  );

  it('keeps a non-Federation rewrite result without calling the hook again', () => {
    const output = 'https://cdn.example/src/screen.bundle?platform=ios#frame';
    const originalRewrite = rs.fn(() => output);
    const rewriteRequest = createWithOriginalRewrite(originalRewrite);

    expect(rewriteRequest('/custom-screen')).toBe(output);
    expect(originalRewrite).toHaveBeenCalledTimes(1);
  });

  it('preserves the configured rewrite method receiver', () => {
    const server = {
      entry: '/index.bundle?platform=ios',
      rewriteRequestUrl() {
        return this.entry;
      },
    };
    const rewriteRequest = createRewriteRequest({
      config: { projectRoot: '/repo/app', server } as unknown as ConfigT,
      originalEntryFilename: 'index.js',
      remoteEntryFilename: 'host.bundle',
      manifestPath: '/repo/app/node_modules/.mf-metro/mf-manifest.json',
      tmpDirPath: '/repo/app/node_modules/.mf-metro',
    });

    expect(rewriteRequest('/custom-entry')).toBe(
      '/node_modules/.mf-metro/index.bundle?platform=ios',
    );
  });

  it('does not add another generated-entry prefix to an already rewritten URL', () => {
    const originalRewrite = rs.fn((url: string) => url);
    const rewriteRequest = createWithOriginalRewrite(originalRewrite);
    const url = '/node_modules/.mf-metro/index.bundle?platform=ios';

    expect(rewriteRequest(url)).toBe(url);
    expect(originalRewrite).toHaveBeenCalledTimes(1);
  });
});
