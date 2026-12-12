import { once } from 'node:events';
import { createServer } from 'node:http';
import { expect, it } from '@rstest/core';
import type { Manifest } from '@module-federation/sdk';
import { ModuleFederation } from '../src';

const remoteName = 'supersededRemote';
const remoteId = `${remoteName}/Card`;

function manifest(entry: string): Manifest {
  return {
    id: remoteName,
    name: remoteName,
    metaData: {
      name: remoteName,
      type: 'app',
      buildInfo: { buildVersion: '1.0.0', buildName: remoteName, hash: '' },
      remoteEntry: { name: entry, path: '', type: 'global' },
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

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function holdLoad() {
  const blocked = deferred();
  const release = deferred();
  return {
    async hold() {
      blocked.resolve();
      await release.promise;
    },
    waitFor(load: Promise<unknown>) {
      return Promise.race([
        blocked.promise,
        load.then(() => {
          throw new Error('The remote loaded before reaching the held hook');
        }),
      ]);
    },
    release: release.resolve,
  };
}

it.each([
  ['fresh', 'original'],
  ['fresh', 'replacement'],
  ['reused', 'original'],
  ['reused', 'replacement'],
])(
  'isolates a %s remote object when the %s load finishes first',
  async (objectKind, first) => {
    let requests = 0;
    const server = createServer((_request, response) => {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(
        JSON.stringify(manifest(++requests === 1 ? 'old.js' : 'new.js')),
      );
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const { port } = server.address() as { port: number };
    const entry = `http://127.0.0.1:${port}/mf-manifest.json`;
    const oldManifest = holdLoad();
    const newManifest = holdLoad();
    const remote = { name: remoteName, entry };
    const host = new ModuleFederation({
      name: 'supersededRemoteHost',
      remotes: [remote],
      plugins: [
        {
          name: 'test-container',
          loadEntry: ({ remoteInfo }) => ({
            init() {},
            get: () => async () => new URL(remoteInfo.entry).pathname,
          }),
        },
        {
          name: 'hold-manifests',
          async afterLoadManifest({ manifestJson }) {
            const entryName = manifestJson?.metaData.remoteEntry.name;
            if (entryName === 'old.js') await oldManifest.hold();
            if (entryName === 'new.js') await newManifest.hold();
          },
        },
      ],
    });

    const original = host.loadRemote(remoteId);
    let replacement: Promise<unknown> | undefined;
    try {
      await oldManifest.waitFor(original);
      host.registerRemotes([objectKind === 'reused' ? remote : { ...remote }], {
        force: true,
      });
      replacement = host.loadRemote(remoteId);
      await newManifest.waitFor(replacement);

      if (first === 'original') {
        oldManifest.release();
        await original;
        newManifest.release();
      } else {
        newManifest.release();
        await replacement;
        oldManifest.release();
      }
      expect({
        original: await original,
        replacement: await replacement,
        cached: await host.loadRemote(remoteId),
      }).toEqual({
        original: '/old.js',
        replacement: '/new.js',
        cached: '/new.js',
      });
    } finally {
      oldManifest.release();
      newManifest.release();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await Promise.allSettled([original, replacement]);
    }
  },
);

it('initializes a superseded registration once for concurrent loads', async () => {
  const bothMatched = deferred();
  const release = deferred();
  let matched = 0;
  let entryCalls = 0;
  let initCalls = 0;
  const name = 'concurrentSupersededRemote';
  const oldEntry = 'https://remote.test/old.js';
  const host = new ModuleFederation({
    name: 'concurrentSupersededRemoteHost',
    remotes: [{ name, entry: oldEntry }],
    plugins: [
      {
        name: 'hold-resolutions',
        async afterResolve(args) {
          if (args.remoteInfo.entry === oldEntry) {
            if (++matched === 2) bothMatched.resolve();
            await release.promise;
          }
          return args;
        },
        loadEntry({ remoteInfo }) {
          entryCalls++;
          return {
            init() {
              initCalls++;
            },
            get: () => async () => remoteInfo.entry,
          };
        },
      },
    ],
  });

  const first = host.loadRemote(`${name}/First`);
  const second = host.loadRemote(`${name}/Second`);
  try {
    await Promise.race([
      bothMatched.promise,
      Promise.all([first, second]).then(() => {
        throw new Error('Loads completed before reaching afterResolve');
      }),
    ]);
    host.registerRemotes([{ name, entry: 'https://remote.test/new.js' }], {
      force: true,
    });
    release.resolve();
    await expect(Promise.all([first, second])).resolves.toEqual([
      oldEntry,
      oldEntry,
    ]);
    expect(entryCalls).toBe(1);
    expect(initCalls).toBe(1);
  } finally {
    release.resolve();
    await Promise.allSettled([first, second]);
  }
});

it('keeps a pending registration when a non-force duplicate is ignored', async () => {
  const pending = holdLoad();
  let initCalls = 0;
  const remote = {
    name: 'ignoredDuplicateRemote',
    entry: 'https://remote.test/original.js',
  };
  const id = `${remote.name}/Card`;
  const host = new ModuleFederation({
    name: 'ignoredDuplicateRemoteHost',
    remotes: [remote],
    plugins: [
      {
        name: 'hold-resolution',
        async afterResolve(args) {
          await pending.hold();
          return args;
        },
        loadEntry: ({ remoteInfo }) => ({
          init() {
            initCalls++;
          },
          get: () => async () => remoteInfo.entry,
        }),
      },
    ],
  });

  const original = host.loadRemote(id);
  try {
    await pending.waitFor(original);
    host.registerRemotes([{ ...remote, entry: 'https://remote.test/new.js' }]);
    host.registerRemotes([remote]);
    pending.release();
    await expect(original).resolves.toBe(remote.entry);
    await expect(host.loadRemote(id)).resolves.toBe(remote.entry);
    expect(initCalls).toBe(1);
  } finally {
    pending.release();
    await Promise.allSettled([original]);
  }
});

it('honors replacement and clearing of the active module cache', async () => {
  let originalInitCalls = 0;
  let replacementInitCalls = 0;
  const remote = {
    name: 'explicitCacheRemote',
    entry: 'https://remote.test/original.js',
  };
  const id = `${remote.name}/Card`;
  const host = new ModuleFederation({
    name: 'explicitCacheRemoteHost',
    remotes: [remote],
    plugins: [
      {
        name: 'original-container',
        loadEntry: () => ({
          init() {
            originalInitCalls++;
          },
          get: () => async () => 'original',
        }),
      },
    ],
  });

  await expect(host.loadRemote(id)).resolves.toBe('original');
  host.initRawContainer(remote.name, remote.entry, {
    init() {
      replacementInitCalls++;
    },
    get: () => async () => 'replacement',
  });
  await expect(host.loadRemote(id)).resolves.toBe('replacement');
  await expect(host.loadRemote(id)).resolves.toBe('replacement');
  expect(originalInitCalls).toBe(1);
  expect(replacementInitCalls).toBe(1);

  host.moduleCache.clear();
  await expect(host.loadRemote(id)).resolves.toBe('original');
  expect(originalInitCalls).toBe(2);
  expect(replacementInitCalls).toBe(1);
});
