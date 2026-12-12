import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it } from '@rstest/core';
import type { Manifest } from '@module-federation/sdk';
import { ModuleFederation } from '../src';
import { CurrentGlobal } from '../src/global';
import { mockScriptDomResponse } from './mock/mock-script';
import { removeScriptTags } from './mock/utils';

const remoteName = 'supersededEntryRemote';
const entryGlobalName = 'supersededEntryContainer';
const remoteId = `${remoteName}/Card`;

function manifest(entry: string, version: string): Manifest {
  return {
    id: remoteName,
    name: remoteName,
    metaData: {
      name: remoteName,
      type: 'app',
      buildInfo: { buildVersion: version, buildName: remoteName, hash: '' },
      remoteEntry: { name: entry, path: '', type: 'global' },
      types: { path: '', name: '', api: '', zip: '' },
      globalName: entryGlobalName,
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

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

it.each(
  (['manifest', 'entry'] as const).flatMap((blockedAt) =>
    (['unchanged', 'changed'] as const).flatMap((entryUrl) =>
      (['once', 'twice'] as const).flatMap((registrations) =>
        (['default', 'disabled'] as const).map(
          (preload) => [blockedAt, entryUrl, registrations, preload] as const,
        ),
      ),
    ),
  ),
)(
  'refreshes after superseding the %s load (%s entry URL, registered %s, preload %s)',
  async (blockedAt, entryUrl, registrations, preload) => {
    const fixtureDir = mkdtempSync(path.join(tmpdir(), 'mf-superseded-entry-'));
    let deployment = 'old';
    const entryLoads: string[] = [];
    let preloaded = false;
    const entryName = () =>
      entryUrl === 'changed' ? `${deployment}.js` : 'remoteEntry.js';
    const containerScript = () =>
      `globalThis[${JSON.stringify(entryGlobalName)}] = {
        init() {},
        get() { return () => ${JSON.stringify(deployment)}; }
      };`;
    const writeContainer = () => {
      writeFileSync(path.join(fixtureDir, entryName()), containerScript());
    };
    writeContainer();

    const server = createServer((request, response) => {
      const isManifest = request.url?.endsWith('.json');
      response.writeHead(200, {
        'Content-Type': isManifest
          ? 'application/json'
          : 'application/javascript',
      });
      response.end(
        isManifest
          ? JSON.stringify(manifest(entryName(), deployment))
          : containerScript(),
      );
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const { port } = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${port}/`;
    const entry = `${baseUrl}mf-manifest.json`;
    // Serve the script fixture through the existing DOM transport shim while
    // keeping the runtime's global-container lookup and entry cache intact.
    const stopMock = mockScriptDomResponse({ baseDir: fixtureDir, baseUrl });
    const oldLoadBlocked = deferred();
    const releaseOldLoad = deferred();
    const host = new ModuleFederation({
      name: 'supersededEntryHost',
      remotes: [{ name: remoteName, entry }],
      plugins: [
        {
          name: 'hold-old-load',
          beforePreloadRemote({ preloadOps }) {
            if (preload === 'disabled') preloadOps.length = 0;
          },
          async afterLoadManifest({ manifestJson }) {
            if (
              blockedAt === 'manifest' &&
              manifestJson?.metaData.buildInfo.buildVersion === 'old'
            ) {
              oldLoadBlocked.resolve();
              await releaseOldLoad.promise;
            }
          },
          afterResolve(args) {
            if (deployment === 'old') preloaded = entryLoads.length > 0;
            return args;
          },
          async loadEntry() {
            entryLoads.push(deployment);
            if (blockedAt === 'entry' && deployment === 'old') {
              oldLoadBlocked.resolve();
              await releaseOldLoad.promise;
            }
          },
        },
      ],
    });
    const original = host.loadRemote(remoteId);
    let replacement: Promise<unknown> | undefined;
    try {
      await Promise.race([
        oldLoadBlocked.promise,
        original.then(() => {
          throw new Error(
            `The remote loaded before reaching the ${blockedAt} barrier`,
          );
        }),
      ]);
      host.registerRemotes([{ name: remoteName, entry }], { force: true });
      releaseOldLoad.resolve();
      await expect(original).resolves.toBe('old');
      expect(preloaded).toBe(preload === 'default');

      deployment = 'new';
      writeContainer();
      if (registrations === 'twice') {
        host.registerRemotes([{ name: remoteName, entry }], { force: true });
      }
      replacement = host.loadRemote(remoteId);
      await expect(replacement).resolves.toBe('new');
      await expect(host.loadRemote(remoteId)).resolves.toBe('new');
      expect(entryLoads).toEqual(['old', 'new']);
    } finally {
      releaseOldLoad.resolve();
      await Promise.allSettled([original, replacement]);
      Reflect.deleteProperty(CurrentGlobal, entryGlobalName);
      stopMock();
      removeScriptTags();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      rmSync(fixtureDir, { recursive: true, force: true });
    }
  },
);

function entryFixture(name: string) {
  const globalName = `${name}Container`;
  // Script URLs come back with a lowercase host.
  const baseUrl = `http://${name.toLowerCase()}.invalid/`;
  const fixtureDir = mkdtempSync(path.join(tmpdir(), `mf-${name}-`));
  const stopMock = mockScriptDomResponse({ baseDir: fixtureDir, baseUrl });
  return {
    id: `${name}/Card`,
    url: (file: string) => baseUrl + file,
    remote: (file: string) => ({
      name,
      entry: baseUrl + file,
      entryGlobalName: globalName,
    }),
    write(file: string, value: string) {
      writeFileSync(
        path.join(fixtureDir, file),
        `globalThis[${JSON.stringify(globalName)}] = {
          init() {},
          get() { return () => ${JSON.stringify(value)}; }
        };`,
      );
    },
    cleanup() {
      Reflect.deleteProperty(CurrentGlobal, globalName);
      stopMock();
      removeScriptTags();
      rmSync(fixtureDir, { recursive: true, force: true });
    },
  };
}

it.each(['loads', 'recovers through loadEntryError'] as const)(
  'keeps the active container when a retired load for another entry URL %s',
  async (retiredLoad) => {
    const fixture = entryFixture('retiredOtherUrlRemote');
    if (retiredLoad === 'loads') fixture.write('old.js', 'old');
    fixture.write('new.js', 'new');
    fixture.write('other.js', 'other host ran its own script');
    const matched = deferred();
    const release = deferred();
    const host = new ModuleFederation({
      name: 'retiredOtherUrlHost',
      remotes: [fixture.remote('old.js')],
      plugins: [
        {
          name: 'hold-old-match',
          async afterMatchRemote({ remoteInfo }) {
            if (remoteInfo?.entry === fixture.url('old.js')) {
              matched.resolve();
              await release.promise;
            }
          },
          async loadEntryError(args) {
            // The first request for old.js found no file.
            fixture.write('old.js', 'old');
            delete args.globalLoading[args.uniqueKey];
            return args.getRemoteEntry({
              origin: args.origin,
              remoteInfo: args.remoteInfo,
              remoteEntryExports: args.remoteEntryExports,
            });
          },
        },
      ],
    });
    const original = host.loadRemote(fixture.id);
    try {
      await Promise.race([matched.promise, original]);
      host.registerRemotes([fixture.remote('new.js')], { force: true });
      await expect(host.loadRemote(fixture.id)).resolves.toBe('new');
      release.resolve();
      await expect(original).resolves.toBe('old');

      await expect(host.loadRemote(fixture.id)).resolves.toBe('new');
      const otherHost = new ModuleFederation({
        name: 'retiredOtherUrlOtherHost',
        remotes: [fixture.remote('other.js')],
      });
      await expect(otherHost.loadRemote(fixture.id)).resolves.toBe('new');
    } finally {
      release.resolve();
      await Promise.allSettled([original]);
      fixture.cleanup();
    }
  },
);

it.each(['before', 'during'] as const)(
  'gives the replacement its own entry while a load retired %s its entry request is pending at the same URL',
  async (retiredAt) => {
    const fixture = entryFixture('retiredSameUrlRemote');
    fixture.write('same.js', 'old');
    fixture.write('other.js', 'other host ran its own script');
    const beforeEntry = deferred();
    const releaseBeforeEntry = deferred();
    const afterEntry = deferred();
    const releaseAfterEntry = deferred();
    let isOriginalLoad = true;
    const holdOriginalBeforeEntry = async () => {
      if (isOriginalLoad) {
        beforeEntry.resolve();
        await releaseBeforeEntry.promise;
      }
    };
    const host = new ModuleFederation({
      name: 'retiredSameUrlHost',
      remotes: [fixture.remote('same.js')],
      plugins: [
        {
          name: 'hold-original-entry',
          async afterMatchRemote() {
            if (retiredAt === 'before') await holdOriginalBeforeEntry();
          },
          async loadEntry() {
            if (retiredAt === 'during') await holdOriginalBeforeEntry();
          },
          async afterLoadEntry() {
            if (isOriginalLoad) {
              isOriginalLoad = false;
              afterEntry.resolve();
              await releaseAfterEntry.promise;
            }
          },
        },
      ],
    });
    const original = host.loadRemote(fixture.id);
    let replacement: Promise<unknown> | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([beforeEntry.promise, original]);
      host.registerRemotes([fixture.remote('same.js')], { force: true });
      releaseBeforeEntry.resolve();
      // The original load now holds the container that its script installed.
      await Promise.race([afterEntry.promise, original]);

      fixture.write('same.js', 'new');
      replacement = host.loadRemote(fixture.id);
      // A replacement that joined the original load cannot settle before it.
      const settledFirst = await Promise.race([
        replacement.then(() => 'replacement'),
        new Promise<string>((resolve) => {
          timeout = setTimeout(() => resolve('neither'), 500);
        }),
      ]);
      releaseAfterEntry.resolve();
      expect({
        settledFirst,
        original: await original,
        replacement: await replacement,
      }).toEqual({
        settledFirst: 'replacement',
        original: 'old',
        replacement: 'new',
      });

      const otherHost = new ModuleFederation({
        name: 'retiredSameUrlOtherHost',
        remotes: [fixture.remote('other.js')],
      });
      await expect(otherHost.loadRemote(fixture.id)).resolves.toBe('new');
    } finally {
      clearTimeout(timeout);
      releaseBeforeEntry.resolve();
      releaseAfterEntry.resolve();
      await Promise.allSettled([original, replacement]);
      fixture.cleanup();
    }
  },
);

// Completes a script that no fixture serves, as its `load` event would.
function completePendingScript(
  entry: string,
  globalName: string,
  value: string,
) {
  Reflect.set(CurrentGlobal, globalName, {
    init() {},
    get: () => () => value,
  });
  document
    .querySelector<HTMLScriptElement>(`script[src="${entry}"]`)
    ?.onload?.(new Event('load'));
}

it.each([
  'its replacement',
  'a registration that removed the active container',
])(
  'lets a retired load share one pending script with %s',
  async (sharedWith) => {
    const fixture = entryFixture('retiredSharedScriptRemote');
    fixture.write('new.js', 'new');
    // No fixture serves this URL, so its script stays pending.
    const pendingEntry = 'http://retiredsharedscriptpending.invalid/entry.js';
    const pendingRemote = () => ({
      ...fixture.remote(''),
      entry: pendingEntry,
    });
    const globalName = pendingRemote().entryGlobalName;
    const matched = deferred();
    const releaseMatch = deferred();
    const requested = deferred();
    const latestLoading = deferred();
    let isOriginalMatch = true;
    let scripts = 0;
    let entryLoads = 0;
    const host = new ModuleFederation({
      name: 'retiredSharedScriptHost',
      remotes: [pendingRemote()],
      plugins: [
        {
          name: 'observe-pending-entry',
          async afterMatchRemote() {
            if (isOriginalMatch) {
              isOriginalMatch = false;
              matched.resolve();
              await releaseMatch.promise;
            }
          },
          loadEntry({ remoteInfo }) {
            if (remoteInfo.entry === pendingEntry && ++entryLoads === 2) {
              latestLoading.resolve();
            }
          },
          createScript({ url }) {
            if (url === pendingEntry) {
              scripts++;
              requested.resolve();
            }
          },
        },
      ],
    });
    const original = host.loadRemote(fixture.id);
    let latest: Promise<unknown> | undefined;
    try {
      await Promise.race([matched.promise, original]);
      if (sharedWith !== 'its replacement') {
        // The original load starts its script while this container is active.
        host.registerRemotes([fixture.remote('new.js')], { force: true });
        await expect(host.loadRemote(fixture.id)).resolves.toBe('new');
      }
      releaseMatch.resolve();
      await Promise.race([requested.promise, original]);

      host.registerRemotes([pendingRemote()], { force: true });
      latest = host.loadRemote(fixture.id);
      await Promise.race([latestLoading.promise, latest]);
      // Let the latest load reach the script element that is already pending.
      await new Promise((resolve) => setTimeout(resolve));
      completePendingScript(pendingEntry, globalName, 'shared');

      expect({
        scripts,
        original: await original,
        latest: await latest,
      }).toEqual({ scripts: 1, original: 'shared', latest: 'shared' });
      const observer = new ModuleFederation({
        name: 'sharedScriptObserver',
        remotes: [fixture.remote('other.js')],
      });
      await expect(observer.loadRemote(fixture.id)).resolves.toBe('shared');
    } finally {
      releaseMatch.resolve();
      completePendingScript(pendingEntry, globalName, 'cleanup');
      await Promise.allSettled([original, latest]);
      fixture.cleanup();
    }
  },
);
