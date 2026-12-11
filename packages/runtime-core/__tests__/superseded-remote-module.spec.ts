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

function holdManifest() {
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
          throw new Error(
            'The remote loaded before reaching afterLoadManifest',
          );
        }),
      ]);
    },
    release: release.resolve,
  };
}

it('loads the replacement entry after the superseded load completes', async () => {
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
  const oldManifest = holdManifest();
  const newManifest = holdManifest();
  const host = new ModuleFederation({
    name: 'supersededRemoteHost',
    remotes: [{ name: remoteName, entry }],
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
    host.registerRemotes([{ name: remoteName, entry }], { force: true });
    replacement = host.loadRemote(remoteId);
    await newManifest.waitFor(replacement);

    oldManifest.release();
    await expect(original).resolves.toBe('/old.js');
    newManifest.release();
    await expect(replacement).resolves.toBe('/new.js');
  } finally {
    oldManifest.release();
    newManifest.release();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await Promise.allSettled([original, replacement]);
  }
});
