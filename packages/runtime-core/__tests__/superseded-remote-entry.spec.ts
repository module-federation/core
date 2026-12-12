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

it.each(['before resolution', 'after script execution'])(
  'keeps the active container when the old load is paused %s',
  async (pause) => {
    const name = 'retiredReuseRemote';
    const globalName = 'retiredReuseContainer';
    const baseUrl = 'http://mf-retired-reuse.invalid/';
    const fixtureDir = mkdtempSync(path.join(tmpdir(), 'mf-retired-reuse-'));
    const write = (file: string, value: string) =>
      writeFileSync(
        path.join(fixtureDir, file),
        `globalThis[${JSON.stringify(globalName)}] = {
        init() {},
        get() { return () => ${JSON.stringify(value)}; }
      };`,
      );
    write('old.js', 'old');
    write('other.js', 'other host ran its own script');
    const remote = (file: string) => ({
      name,
      entry: baseUrl + file,
      entryGlobalName: globalName,
    });
    const stopMock = mockScriptDomResponse({ baseDir: fixtureDir, baseUrl });
    const paused = deferred();
    const release = deferred();
    let replaced = false;
    const host = new ModuleFederation({
      name: 'retiredReuseHost',
      remotes: [remote('old.js')],
      plugins: [
        {
          name: 'hold-old-match',
          async afterMatchRemote({ remoteInfo }) {
            if (
              pause === 'before resolution' &&
              remoteInfo?.entry === baseUrl + 'old.js'
            ) {
              paused.resolve();
              await release.promise;
            }
          },
          async afterLoadEntry() {
            if (pause === 'after script execution' && !replaced) {
              paused.resolve();
              await release.promise;
            }
          },
        },
      ],
    });
    const original = host.loadRemote(`${name}/Card`);
    try {
      await Promise.race([paused.promise, original]);
      replaced = true;
      // Once the old script has executed, redeploy at the very same URL.
      const nextFile = pause === 'after script execution' ? 'old.js' : 'new.js';
      write(nextFile, 'new');
      host.registerRemotes([remote(nextFile)], { force: true });
      await expect(host.loadRemote(`${name}/Card`)).resolves.toBe('new');
      release.resolve();
      await expect(original).resolves.toBe('old');

      const otherHost = new ModuleFederation({
        name: 'retiredReuseOtherHost',
        remotes: [remote('other.js')],
      });
      await expect(otherHost.loadRemote(`${name}/Card`)).resolves.toBe('new');
    } finally {
      release.resolve();
      await Promise.allSettled([original]);
      Reflect.deleteProperty(CurrentGlobal, globalName);
      stopMock();
      removeScriptTags();
      rmSync(fixtureDir, { recursive: true, force: true });
    }
  },
);

it('shares a pending script element across separate registration loads', async () => {
  const remote = {
    name: 'sharedScriptRemote',
    entry: 'https://shared-script.invalid/entry.js',
    entryGlobalName: 'sharedScriptContainer',
  };
  const id = remote.name + '/Card';
  const requested = deferred();
  const replacementStarted = deferred();
  let requests = 0;
  let scripts = 0;
  const host = new ModuleFederation({
    name: 'sharedScriptHost',
    remotes: [remote],
    plugins: [
      {
        name: 'observe-shared-script',
        loadEntry() {
          if (++requests === 2) replacementStarted.resolve();
        },
        createScript() {
          scripts++;
          requested.resolve();
        },
      },
    ],
  });
  const original = host.loadRemote(id);
  let replacement: Promise<unknown> | undefined;
  try {
    await Promise.race([requested.promise, original]);
    host.registerRemotes([remote], { force: true });
    replacement = host.loadRemote(id);
    await Promise.race([replacementStarted.promise, replacement]);
    // Dispatch load after both request hooks have reached the DOM loader.
    await new Promise((resolve) => setTimeout(resolve, 0));
    const script = document.querySelector<HTMLScriptElement>(
      `script[src="${remote.entry}"]`,
    );
    Reflect.set(CurrentGlobal, remote.entryGlobalName, {
      init() {},
      get: () => () => 'shared',
    });
    script?.onload?.(new Event('load'));
    await expect(Promise.all([original, replacement])).resolves.toEqual([
      'shared',
      'shared',
    ]);
    expect(scripts).toBe(1);
    const observer = new ModuleFederation({
      name: 'sharedScriptObserver',
      remotes: [{ ...remote, entry: 'https://shared-script.invalid/other.js' }],
    });
    await expect(observer.loadRemote(id)).resolves.toBe('shared');
  } finally {
    Reflect.deleteProperty(CurrentGlobal, remote.entryGlobalName);
    removeScriptTags();
  }
});
