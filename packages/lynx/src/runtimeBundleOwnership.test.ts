import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it, rs } from '@rstest/core';
import type { ModuleFederationRuntimePlugin } from '@module-federation/runtime-core/types';

import lynxRuntimePlugin, {
  LYNX_BUNDLE_REGISTRY,
  patchLynxChunkLoading,
} from './runtimePlugin';
import {
  createMainThreadEntryPreparer,
  PREPARE_REMOTE_ENTRY_MTS,
} from './runtimeEntryLoader';
import type { LynxGlobal } from './runtimeCore';
import { createWebpackRequire } from './runtimeChunkLoading.testUtils';

type LoadEntryArgs = Parameters<
  NonNullable<ModuleFederationRuntimePlugin['loadEntry']>
>[0];
type PreparationRequest = Record<string, string | boolean>;

const globalObject = globalThis as LynxGlobal;
const adapterRequire = createRequire(import.meta.url);
const runNode = promisify(execFile);
const createContainer = () => ({ get: rs.fn(), init: rs.fn() });
const loadEntry = (
  plugin: ModuleFederationRuntimePlugin,
  entryGlobalName: string,
  entry: string,
) =>
  plugin.loadEntry!({
    remoteInfo: {
      name: entryGlobalName,
      entryGlobalName,
      entry,
      type: 'lynx',
      shareScope: 'default',
    },
  } as LoadEntryArgs);

const createNativePreparationTransport = (
  loadScript: NonNullable<LynxGlobal['lynx']>['loadScript'],
  dropFirstReply = false,
  deliverReply?: (
    request: PreparationRequest,
    result: boolean | { pending: string },
    reply: () => void,
  ) => void,
) => {
  const mainThread: LynxGlobal = {
    lynx: { loadScript },
    [LYNX_BUNDLE_REGISTRY]: new Map([
      ['catalog', 'lynx-cache://main-previous'],
    ]),
  };
  const prepare = createMainThreadEntryPreparer(mainThread.lynx!, mainThread);
  const requests: PreparationRequest[] = [];
  globalObject.lynx = {
    fetchBundle: async () => ({ code: 0, url: 'lynx-cache://catalog' }),
    loadScript: createContainer,
    getNativeApp: () => ({
      callLepusMethod(
        method: string,
        payload: PreparationRequest,
        callback: (result: unknown) => void,
      ) {
        expect(method).toBe(PREPARE_REMOTE_ENTRY_MTS);
        const request = JSON.parse(JSON.stringify(payload));
        requests.push(request);
        const result = prepare(request);
        // Native forwards a cloned return value; it does not await Promises.
        expect(typeof (result as { then?: unknown }).then).not.toBe('function');
        if (dropFirstReply && request.action === undefined) {
          dropFirstReply = false;
          return;
        }
        const reply = () => callback(JSON.parse(JSON.stringify(result)));
        if (deliverReply) deliverReply(request, result, reply);
        else reply();
      },
    }),
  };
  return { mainThread, prepare, requests };
};

afterEach(() => {
  delete globalObject.lynx;
  delete globalObject.globDynamicComponentEntry;
  delete globalObject[PREPARE_REMOTE_ENTRY_MTS];
  delete globalObject[LYNX_BUNDLE_REGISTRY];
  rs.restoreAllMocks();
});

describe('Lynx bundle ownership', () => {
  it('preserves the owners of compiled paired and named containers with async startup', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'lynx-compiled-owners-'));
    try {
      await writeFile(
        join(directory, 'value.cjs'),
        'module.exports = __webpack_layer__;',
      );
      await writeFile(
        join(directory, 'trace.cjs'),
        `module.exports = () => ({
          name: 'trace-entry-evaluation',
          beforeInit(args) {
            globalThis.evaluations.push({
              name: args.options.name,
              entry: globalThis[Symbol.for('module-federation:lynx:entry-evaluation')]?.entry,
              insideLoadScript: globalThis.insideLoadScript,
            });
            return args;
          },
        });`,
      );
      await runNode(
        process.execPath,
        [
          '-e',
          `
            const assert = require('node:assert/strict');
            const { join } = require('node:path');
            const [rspackPath, adapterRoot, directory] = process.argv.slice(1);
            const { rspack } = require(rspackPath);
            const { createCompilerModuleFederationPlugin } = require(join(adapterRoot, 'dist/compilerFederation.js'));
            const runtimePath = join(adapterRoot, 'dist/runtimePlugin.js');
            const { default: lynxRuntimePlugin } = require(runtimePath);
            const a = { name: 'compiledCatalog', entryGlobalName: 'compiledExport', entry: 'https://a.example/catalog.lynx.bundle', bundleName: 'lynx-cache://A' };
            const b = { name: 'compiledCatalog__main_thread', entryGlobalName: 'compiledCatalog__main_thread', entry: 'https://b.example/catalog.lynx.bundle', bundleName: 'lynx-cache://B' };
            (async () => {
              for (const remote of [a, b]) {
                const compiler = rspack({
                  context: directory, mode: 'development', devtool: false, target: 'node', entry: {},
                  experiments: { layers: true },
                  output: { path: join(directory, remote.name), publicPath: '', chunkLoading: 'require', chunkFormat: 'commonjs', chunkFilename: 'chunks/[name].js' },
                  plugins: [createCompilerModuleFederationPlugin({
                    name: remote.name, filename: 'remoteEntry.js',
                    library: { type: 'commonjs-module', ...(remote === a ? { name: remote.entryGlobalName } : {}) },
                    experiments: { asyncStartup: true },
                    runtimePlugins: [runtimePath, join(directory, 'trace.cjs')],
                    exposes: { './value__main_thread': { import: './value.cjs', layer: remote.name, name: remote.name + '_value' } },
                  })],
                });
                try {
                  const stats = await new Promise((resolve, reject) => compiler.run((error, stats) => error ? reject(error) : resolve(stats)));
                  assert.deepEqual(stats.toJson({ all: false, errors: true }).errors, []);
                } finally {
                  await new Promise((resolve, reject) => compiler.close(error => error ? reject(error) : resolve()));
                }
              }
              globalThis.evaluations = [];
              const chunkOwners = [];
              globalThis.lynx = {
                fetchBundle: async entry => ({ code: 0, url: entry === a.entry ? a.bundleName : b.bundleName }),
                loadScript(section, { bundleName }) {
                  const remote = bundleName === a.bundleName ? a : b;
                  const isEntry = section === 'custom-paired-section' || section.endsWith('__main-thread');
                  if (!isEntry) chunkOwners.push(bundleName);
                  const previous = globalThis.insideLoadScript;
                  globalThis.insideLoadScript = true;
                  try {
                    return require(join(directory, remote.name, isEntry ? 'remoteEntry.js' : section + '.js'));
                  } finally {
                    globalThis.insideLoadScript = previous;
                  }
                },
              };
              const plugin = lynxRuntimePlugin();
              const load = remote => plugin.loadEntry({ remoteInfo: { ...remote, type: 'lynx', shareScope: 'default' } });
              const containerB = await load(b);
              assert.equal(globalThis.rModuleFederationPrepareRemoteEntryMTS({ ...a, sectionPath: 'custom-paired-section' }), true);
              const containerA = await load(a);
              await containerA.init({}, []);
              await containerB.init({}, []);
              assert.equal((await containerA.get('./value'))(), a.name);
              assert.equal((await containerB.get('./value'))(), b.name);
              assert.deepEqual(chunkOwners, [a.bundleName, b.bundleName]);
              assert.deepEqual(globalThis.evaluations, [b, a].map(remote => ({ name: remote.name, entry: remote.entry, insideLoadScript: true })));
              assert.equal(globalThis[Symbol.for('module-federation:lynx:entry-evaluation')], undefined);
            })().catch(error => { console.error(error); process.exitCode = 1; });
          `,
          adapterRequire.resolve('@rspack/core'),
          dirname(
            adapterRequire.resolve('@module-federation/lynx/package.json'),
          ),
          directory,
        ],
        { env: { ...process.env, NODE_PATH: '' } },
      );
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }, 30_000);

  it.each(['catalog__main_thread', 'catalog:remote-origin'])(
    'keeps a paired entry separate from the literal remote name %s',
    async (otherName) => {
      const pairedEntry = 'https://a.example/remotes/catalog.lynx.bundle';
      const otherEntry = 'https://b.example/remotes/other.lynx.bundle';
      const pairedRuntime = createWebpackRequire();
      const otherRuntime = createWebpackRequire();
      for (const runtime of [pairedRuntime, otherRuntime]) {
        runtime.lynx_aci = { feature: 'lazy/Feature.bundle' };
        runtime.lynx_public_path_auto = true;
      }
      const loadLazyBundle = rs.fn(async () => ({
        ids: ['feature'],
        modules: {},
      }));
      globalObject.lynx = {
        fetchBundle: async (entry) => ({ code: 0, url: entry }),
        loadLazyBundle,
        loadScript(sectionPath) {
          const isPairedEntry = sectionPath === 'custom-paired-section';
          patchLynxChunkLoading(
            isPairedEntry ? pairedRuntime : otherRuntime,
            isPairedEntry ? 'catalog' : otherName,
            globalObject,
          );
          return createContainer();
        },
      };
      const plugin = lynxRuntimePlugin();
      await loadEntry(plugin, otherName, otherEntry);
      const otherRegistration =
        globalObject[LYNX_BUNDLE_REGISTRY]?.get(otherName);
      const prepare = globalObject[PREPARE_REMOTE_ENTRY_MTS] as (
        payload: Record<string, string>,
      ) => boolean;

      expect(
        prepare({
          entryGlobalName: 'catalog',
          bundleName: pairedEntry,
          entry: pairedEntry,
          sectionPath: 'custom-paired-section',
        }),
      ).toBe(true);
      expect(globalObject[LYNX_BUNDLE_REGISTRY]?.get(otherName)).toBe(
        otherRegistration,
      );
      for (const runtime of [pairedRuntime, otherRuntime]) {
        const promises: PromiseLike<unknown>[] = [];
        runtime.f.j!('feature', promises);
        await Promise.all(promises);
      }
      expect(loadLazyBundle.mock.calls).toEqual([
        [
          'https://a.example/remotes/lazy/Feature.bundle',
          undefined,
          pairedEntry,
        ],
        [
          'https://b.example/remotes/lazy/Feature.bundle',
          undefined,
          otherEntry,
        ],
      ]);
    },
  );

  it('captures the evaluated entry when its compiler and library names differ', async () => {
    const entry = 'https://cdn.example/remote.lynx.bundle';
    const webpackRequire = createWebpackRequire('feature.js');
    const loadScript = rs.fn((sectionPath: string) => {
      if (sectionPath === 'libraryName__main-thread') {
        expect(
          patchLynxChunkLoading(webpackRequire, 'compilerName', globalObject),
        ).toBe(true);
        return createContainer();
      }
      return { ids: ['feature'], modules: {} };
    });
    globalObject.lynx = {
      fetchBundle: async () => ({ code: 0, url: 'lynx-cache://remote' }),
      loadScript,
    };

    await loadEntry(lynxRuntimePlugin(), 'libraryName', entry);
    const promises: PromiseLike<unknown>[] = [];
    webpackRequire.f.j!('feature', promises);
    await Promise.all(promises);

    expect(loadScript).toHaveBeenLastCalledWith('feature', {
      bundleName: 'lynx-cache://remote',
    });
    expect(globalObject.globDynamicComponentEntry).toBeUndefined();
    expect(
      patchLynxChunkLoading(createWebpackRequire(), 'unrelated', globalObject),
    ).toBe(false);
  });

  it('does not roll back a newer entry with the same native cache identifier', async () => {
    const firstEntry = 'https://first.example/remote.lynx.bundle';
    const secondEntry = 'https://second.example/remote.lynx.bundle';
    let rejectFirst!: (error: unknown) => void;
    let startFirst!: () => void;
    const firstStarted = new Promise<void>((resolve) => {
      startFirst = resolve;
    });
    const loadScript = rs
      .fn()
      .mockImplementationOnce(() => {
        startFirst();
        return new Promise((_resolve, reject) => {
          rejectFirst = reject;
        });
      })
      .mockImplementationOnce(createContainer);
    globalObject.lynx = {
      fetchBundle: async () => ({ code: 0, url: 'lynx-cache://shared-id' }),
      loadScript,
    };
    const plugin = lynxRuntimePlugin();
    const first = loadEntry(plugin, 'remote', firstEntry);
    const rejection = expect(first).rejects.toThrow('first entry failed');
    await firstStarted;
    await loadEntry(plugin, 'remote', secondEntry);
    const secondRegistration =
      globalObject[LYNX_BUNDLE_REGISTRY]?.get('remote');

    rejectFirst(new Error('first entry failed'));
    await rejection;

    expect(globalObject[LYNX_BUNDLE_REGISTRY]?.get('remote')).toBe(
      secondRegistration,
    );
  });

  it.each(['legacy', 'record'])(
    'skips failed predecessors when overlapping loads roll back to a %s registration',
    async (previousKind) => {
      const previous =
        previousKind === 'legacy'
          ? 'lynx-cache://previous'
          : {
              bundleName: 'lynx-cache://previous',
              entry: 'https://previous.example/remote.lynx.bundle',
            };
      const registry = new Map([['remote', previous]]);
      globalObject[LYNX_BUNDLE_REGISTRY] = registry;
      const starts: Array<() => void> = [];
      const started = [0, 1].map(
        () =>
          new Promise<void>((resolve) => {
            starts.push(resolve);
          }),
      );
      const failures: Array<(error: Error) => void> = [];
      globalObject.lynx = {
        fetchBundle: async (entry) => ({ code: 0, url: entry }),
        loadScript: () =>
          new Promise((_resolve, reject) => {
            starts[failures.length]();
            failures.push(reject);
          }),
      };
      const plugin = lynxRuntimePlugin();
      const first = loadEntry(
        plugin,
        'remote',
        'https://first.example/remote.lynx.bundle',
      );
      const firstRejection = expect(first).rejects.toThrow('first failed');
      await started[0];
      const second = loadEntry(
        plugin,
        'remote',
        'https://second.example/remote.lynx.bundle',
      );
      const secondRejection = expect(second).rejects.toThrow('second failed');
      await started[1];
      const current = registry.get('remote');

      failures[0](new Error('first failed'));
      await firstRejection;
      expect(registry.get('remote')).toBe(current);
      failures[1](new Error('second failed'));
      await secondRejection;

      expect(registry.get('remote')).toBe(previous);
    },
  );

  it.each([false, true])(
    'loads the exact named container after asynchronous startup (outer promise: %s)',
    async (outerPromise) => {
      const container = createContainer();
      const library = {
        unrelated: createContainer(),
        named: Promise.resolve(container),
      };
      globalObject.lynx = {
        fetchBundle: async () => ({ code: 0, url: 'lynx-cache://named' }),
        loadScript: () => (outerPromise ? Promise.resolve(library) : library),
      };

      const loaded = await loadEntry(
        lynxRuntimePlugin(),
        'named',
        'https://cdn.example/named.lynx.bundle',
      );
      await loaded.get('./value');
      expect(container.get).toHaveBeenCalledWith('./value__main_thread');
      expect(library.unrelated.get).not.toHaveBeenCalled();
    },
  );

  it('does not discover containers under undeclared export names', async () => {
    globalObject.lynx = {
      fetchBundle: async () => ({ code: 0, url: 'lynx-cache://named' }),
      loadScript: () => ({ unrelated: createContainer() }),
    };

    await expect(
      loadEntry(
        lynxRuntimePlugin(),
        'named',
        'https://cdn.example/named.lynx.bundle',
      ),
    ).rejects.toThrow('did not export a Module Federation container');
  });

  it.each([
    { named: false, succeeds: false },
    { named: false, succeeds: true },
    { named: true, succeeds: false },
    { named: true, succeeds: true },
  ])(
    'acknowledges deferred paired startup only after completion: %s',
    async ({ named, succeeds }) => {
      const previous = 'lynx-cache://previous';
      const registry = new Map([['catalog', previous]]);
      globalObject[LYNX_BUNDLE_REGISTRY] = registry;
      let resolve!: (value: unknown) => void;
      let reject!: (error: Error) => void;
      const startup = new Promise((onResolve, onReject) => {
        resolve = onResolve;
        reject = onReject;
      });
      globalObject.lynx = {
        loadScript: () => (named ? { catalog: startup } : startup),
      };
      lynxRuntimePlugin();
      const prepare = globalObject[PREPARE_REMOTE_ENTRY_MTS] as ReturnType<
        typeof createMainThreadEntryPreparer
      >;
      const requestId = `deferred:${named}:${succeeds}`;

      const result = prepare({
        requestId,
        entryGlobalName: 'catalog',
        entry: 'https://a.example/catalog.lynx.bundle',
        bundleName: 'lynx-cache://pending',
        sectionPath: 'custom-paired-section',
      });
      expect(result).toEqual({ pending: requestId });
      expect(prepare({ action: 'status', requestId })).toEqual({
        pending: requestId,
      });

      if (succeeds) resolve(createContainer());
      else reject(new Error('paired startup failed'));
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(prepare({ action: 'status', requestId })).toBe(succeeds);
      expect(prepare({ action: 'status', requestId })).toBe(false);
      expect(registry.get('catalog')).toEqual(
        succeeds
          ? {
              bundleName: 'lynx-cache://pending',
              entry: 'https://a.example/catalog.lynx.bundle',
            }
          : previous,
      );
    },
  );

  it.each([undefined, {}])(
    'does not accept an unconfirmed paired completion from the transport: %s',
    async (result) => {
      globalObject.lynx = {
        fetchBundle: async () => ({ code: 0, url: 'lynx-cache://catalog' }),
        loadScript: createContainer,
        getNativeApp: () => ({
          callLepusMethod(_name, _payload, callback) {
            callback(result);
          },
        }),
      };

      await expect(
        loadEntry(
          lynxRuntimePlugin(),
          'catalog',
          'https://a.example/catalog.lynx.bundle',
        ),
      ).rejects.toThrow('did not confirm completed main-thread preparation');
      expect(globalObject[LYNX_BUNDLE_REGISTRY]?.has('catalog')).toBe(false);
    },
  );

  it('restores a paired entry registration after evaluation throws', () => {
    const registry = new Map([
      ['catalog', 'lynx-cache://previous'],
      ['catalog__main_thread', 'lynx-cache://unrelated'],
    ]);
    globalObject[LYNX_BUNDLE_REGISTRY] = registry;
    globalObject.globDynamicComponentEntry = '__Card__';
    globalObject.lynx = {
      loadScript: () => {
        throw new Error('entry evaluation failed');
      },
    };
    lynxRuntimePlugin();
    const prepare = globalObject[PREPARE_REMOTE_ENTRY_MTS] as (
      payload: Record<string, string>,
    ) => boolean;

    expect(
      prepare({
        entryGlobalName: 'catalog',
        entry: 'https://a.example/catalog.lynx.bundle',
        bundleName: 'lynx-cache://failed',
        sectionPath: 'custom-paired-section',
      }),
    ).toBe(false);
    expect(Array.from(registry)).toEqual([
      ['catalog', 'lynx-cache://previous'],
      ['catalog__main_thread', 'lynx-cache://unrelated'],
    ]);
    expect(globalObject.globDynamicComponentEntry).toBe('__Card__');
    expect(
      patchLynxChunkLoading(createWebpackRequire(), 'unrelated', globalObject),
    ).toBe(false);
  });

  it.each([false, true])(
    'waits for delayed paired startup through a native-like transport (success: %s)',
    async (succeeds) => {
      let resolve!: (value: unknown) => void;
      let reject!: (error: Error) => void;
      const startup = new Promise((onResolve, onReject) => {
        resolve = onResolve;
        reject = onReject;
      });
      let start!: () => void;
      const started = new Promise<void>((resolve) => {
        start = resolve;
      });
      const loadScript = rs.fn(() => {
        start();
        return startup;
      });
      const { mainThread, prepare, requests } =
        createNativePreparationTransport(loadScript);
      let completed = false;
      const loading = Promise.resolve(
        loadEntry(
          lynxRuntimePlugin({ timeout: 1000 }),
          'catalog',
          'https://a.example/catalog.lynx.bundle',
        ),
      ).then(
        (container) => {
          completed = true;
          return { container, error: undefined };
        },
        (error: Error) => {
          completed = true;
          return { container: undefined, error };
        },
      );
      await started;
      expect(completed).toBe(false);

      if (succeeds) resolve(createContainer());
      else reject(new Error('paired startup failed'));
      const result = await loading;

      if (succeeds) {
        expect(result.container?.get).toBeTypeOf('function');
      } else {
        expect(result.error?.message).toContain(
          'did not expose its paired main-thread entry',
        );
        expect(mainThread[LYNX_BUNDLE_REGISTRY]?.get('catalog')).toBe(
          'lynx-cache://main-previous',
        );
        expect(globalObject[LYNX_BUNDLE_REGISTRY]?.has('catalog')).toBe(false);
      }
      expect(loadScript).toHaveBeenCalledTimes(1);
      expect(requests.some(({ action }) => action === 'status')).toBe(true);
      expect(
        prepare({ action: 'status', requestId: requests[0].requestId }),
      ).toBe(false);
    },
  );

  it.each([
    { dropFirstReply: false, lateFailure: true },
    { dropFirstReply: true, lateFailure: false },
  ])(
    'cleans up timed-out preparation and isolates its retry: %s',
    async ({ dropFirstReply, lateFailure }) => {
      let resolve!: (value: unknown) => void;
      let reject!: (error: Error) => void;
      const startup = new Promise((onResolve, onReject) => {
        resolve = onResolve;
        reject = onReject;
      });
      const loadScript = rs
        .fn()
        .mockReturnValueOnce(startup)
        .mockImplementationOnce(createContainer);
      const { mainThread, prepare, requests } =
        createNativePreparationTransport(loadScript, dropFirstReply);
      const plugin = lynxRuntimePlugin({ timeout: 20 });
      const entry = 'https://a.example/catalog.lynx.bundle';

      await expect(loadEntry(plugin, 'catalog', entry)).rejects.toThrow(
        'Timed out loading Lynx remote bundle',
      );
      const firstId = requests[0].requestId;
      expect(requests).toContainEqual({ action: 'cancel', requestId: firstId });
      expect(prepare({ action: 'status', requestId: firstId })).toBe(false);
      expect(mainThread[LYNX_BUNDLE_REGISTRY]?.get('catalog')).toBe(
        'lynx-cache://main-previous',
      );
      const requestCount = requests.length;
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(requests).toHaveLength(requestCount);

      await expect(loadEntry(plugin, 'catalog', entry)).resolves.toMatchObject({
        get: expect.any(Function),
      });
      const retry = requests.filter(({ action }) => action === undefined)[1];
      expect(retry.requestId).not.toBe(firstId);
      const retryRegistration =
        mainThread[LYNX_BUNDLE_REGISTRY]?.get('catalog');
      if (lateFailure) reject(new Error('late startup failure'));
      else resolve(createContainer());
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(mainThread[LYNX_BUNDLE_REGISTRY]?.get('catalog')).toBe(
        retryRegistration,
      );
      expect(prepare({ action: 'status', requestId: firstId })).toBe(false);
      expect(loadScript).toHaveBeenCalledTimes(2);
    },
  );

  it.each([false, true])(
    'rolls back completed preparation when its success reply arrives after timeout (async startup: %s)',
    async (asyncStartup) => {
      rs.useFakeTimers();
      try {
        let delayedReply: (() => void) | undefined;
        let delayedRequest: PreparationRequest | undefined;
        const loadScript = rs
          .fn()
          .mockImplementationOnce(() =>
            asyncStartup
              ? Promise.resolve(createContainer())
              : createContainer(),
          )
          .mockImplementationOnce(() => {
            throw new Error('retry startup failed');
          });
        const { mainThread, prepare, requests } =
          createNativePreparationTransport(
            loadScript,
            false,
            (request, result, reply) => {
              if (
                result === true &&
                (request.action === undefined || request.action === 'status')
              ) {
                delayedRequest = request;
                delayedReply = reply;
              } else {
                reply();
              }
            },
          );
        const plugin = lynxRuntimePlugin({ timeout: 100 });
        const entry = 'https://a.example/catalog.lynx.bundle';
        const rejection = expect(
          loadEntry(plugin, 'catalog', entry),
        ).rejects.toThrow('Timed out loading Lynx remote bundle');

        await rs.advanceTimersByTimeAsync(100);
        await rejection;
        expect(delayedReply).toBeTypeOf('function');
        expect(delayedRequest?.action).toBe(
          asyncStartup ? 'status' : undefined,
        );
        const requestId = requests[0].requestId;
        expect(requests).toContainEqual({ action: 'cancel', requestId });
        expect(prepare({ action: 'status', requestId })).toBe(false);
        expect(mainThread[LYNX_BUNDLE_REGISTRY]?.get('catalog')).toBe(
          'lynx-cache://main-previous',
        );
        expect(globalObject[LYNX_BUNDLE_REGISTRY]?.has('catalog')).toBe(false);

        delayedReply!();
        await Promise.resolve();
        expect(requests).not.toContainEqual({ action: 'commit', requestId });
        await expect(loadEntry(plugin, 'catalog', entry)).rejects.toThrow(
          'did not expose its paired main-thread entry',
        );
        expect(mainThread[LYNX_BUNDLE_REGISTRY]?.get('catalog')).toBe(
          'lynx-cache://main-previous',
        );
        expect(loadScript).toHaveBeenCalledTimes(2);
        expect(rs.getTimerCount()).toBe(0);
      } finally {
        rs.useRealTimers();
      }
    },
  );

  it.each([false, true])(
    'commits successful preparation without waiting for the receipt callback (async startup: %s)',
    async (asyncStartup) => {
      rs.useFakeTimers();
      try {
        const loadScript = rs.fn(() =>
          asyncStartup ? Promise.resolve(createContainer()) : createContainer(),
        );
        const { mainThread, prepare, requests } =
          createNativePreparationTransport(
            loadScript,
            false,
            (request, _result, reply) => {
              if (request.action !== 'commit') reply();
            },
          );
        const loading = loadEntry(
          lynxRuntimePlugin({ timeout: 100 }),
          'catalog',
          'https://a.example/catalog.lynx.bundle',
        );
        await rs.advanceTimersByTimeAsync(1);
        await expect(loading).resolves.toMatchObject({
          get: expect.any(Function),
        });

        const requestId = requests[0].requestId;
        expect(requests[0].receiptRequired).toBe(true);
        expect(requests).toContainEqual({ action: 'commit', requestId });
        expect(prepare({ action: 'status', requestId })).toBe(false);
        const registration = mainThread[LYNX_BUNDLE_REGISTRY]?.get('catalog');
        expect(prepare({ action: 'cancel', requestId })).toBe(true);
        expect(mainThread[LYNX_BUNDLE_REGISTRY]?.get('catalog')).toBe(
          registration,
        );
        expect(loadScript).toHaveBeenCalledTimes(1);
        expect(rs.getTimerCount()).toBe(0);
      } finally {
        rs.useRealTimers();
      }
    },
  );

  it('rejects early, failed, and malformed completion receipts', async () => {
    let rejectStartup!: (error: Error) => void;
    const startup = new Promise((_resolve, reject) => {
      rejectStartup = reject;
    });
    const { mainThread, prepare } = createNativePreparationTransport(
      () => startup,
    );
    const requestId = 'pending-receipt';
    expect(
      prepare({
        requestId,
        receiptRequired: true,
        entryGlobalName: 'catalog',
        entry: 'https://a.example/catalog.lynx.bundle',
        bundleName: 'lynx-cache://pending',
        sectionPath: 'catalog__main-thread',
      }),
    ).toEqual({ pending: requestId });
    for (const invalidId of [undefined, '', 1, 'unknown-request']) {
      expect(prepare({ action: 'commit', requestId: invalidId })).toBe(false);
    }
    expect(prepare({ action: 'commit', requestId })).toBe(false);
    expect(prepare({ action: 'status', requestId })).toEqual({
      pending: requestId,
    });

    rejectStartup(new Error('startup failed'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(prepare({ action: 'commit', requestId })).toBe(false);
    expect(prepare({ action: 'status', requestId })).toBe(false);
    expect(mainThread[LYNX_BUNDLE_REGISTRY]?.get('catalog')).toBe(
      'lynx-cache://main-previous',
    );
  });

  it.each([false, true])(
    'preserves completion cleanup for legacy requesters without receipts (async startup: %s)',
    async (asyncStartup) => {
      const { mainThread, prepare } = createNativePreparationTransport(() =>
        asyncStartup ? Promise.resolve(createContainer()) : createContainer(),
      );
      const requestId = 'legacy-request';
      expect(
        prepare({
          requestId,
          entryGlobalName: 'catalog',
          entry: 'https://a.example/catalog.lynx.bundle',
          bundleName: 'lynx-cache://legacy',
          sectionPath: 'catalog__main-thread',
        }),
      ).toEqual(asyncStartup ? { pending: requestId } : true);
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (asyncStartup) {
        expect(prepare({ action: 'status', requestId })).toBe(true);
      }
      expect(prepare({ action: 'status', requestId })).toBe(false);
      expect(prepare({ action: 'commit', requestId })).toBe(false);
      const registration = mainThread[LYNX_BUNDLE_REGISTRY]?.get('catalog');
      expect(prepare({ action: 'cancel', requestId })).toBe(true);
      expect(mainThread[LYNX_BUNDLE_REGISTRY]?.get('catalog')).toBe(
        registration,
      );
    },
  );

  it.each(['commit', 'cancel'])(
    'keeps overlapping preparation ownership when an older request receives %s',
    (action) => {
      const { mainThread, prepare } =
        createNativePreparationTransport(createContainer);
      const request = {
        receiptRequired: true,
        entryGlobalName: 'catalog',
        bundleName: 'lynx-cache://same-cache-id',
        sectionPath: 'catalog__main-thread',
      };
      expect(
        prepare({
          ...request,
          requestId: 'first',
          entry: 'https://first.example/catalog.lynx.bundle',
        }),
      ).toBe(true);
      const first = mainThread[LYNX_BUNDLE_REGISTRY]?.get('catalog');
      expect(
        prepare({
          ...request,
          requestId: 'second',
          entry: 'https://second.example/catalog.lynx.bundle',
        }),
      ).toBe(true);
      const second = mainThread[LYNX_BUNDLE_REGISTRY]?.get('catalog');

      expect(prepare({ action, requestId: 'first' })).toBe(true);
      expect(mainThread[LYNX_BUNDLE_REGISTRY]?.get('catalog')).toBe(second);
      expect(prepare({ action: 'cancel', requestId: 'second' })).toBe(true);
      expect(mainThread[LYNX_BUNDLE_REGISTRY]?.get('catalog')).toBe(
        action === 'commit' ? first : 'lynx-cache://main-previous',
      );
    },
  );

  it.each([false, true])(
    'accepts legacy completion handlers that return false for receipts (async startup: %s)',
    async (asyncStartup) => {
      const callLepusMethod = rs.fn(
        (
          _method: string,
          payload: PreparationRequest,
          callback: (result: unknown) => void,
        ) => {
          if (payload.action === undefined) {
            callback(asyncStartup ? { pending: payload.requestId } : true);
          } else {
            callback(payload.action === 'status');
          }
        },
      );
      globalObject.lynx = {
        fetchBundle: async () => ({ code: 0, url: 'lynx-cache://catalog' }),
        loadScript: createContainer,
        getNativeApp: () => ({ callLepusMethod }),
      };

      await expect(
        loadEntry(
          lynxRuntimePlugin(),
          'catalog',
          'https://a.example/catalog.lynx.bundle',
        ),
      ).resolves.toMatchObject({ get: expect.any(Function) });
      const requestId = callLepusMethod.mock.calls[0][1].requestId;
      expect(callLepusMethod).toHaveBeenLastCalledWith(
        PREPARE_REMOTE_ENTRY_MTS,
        { action: 'commit', requestId },
        expect.any(Function),
      );
    },
  );

  it.each([false, true])(
    'cancels completed preparation when receipt dispatch throws before delivery (async startup: %s)',
    async (asyncStartup) => {
      const { mainThread, prepare, requests } =
        createNativePreparationTransport(() =>
          asyncStartup ? Promise.resolve(createContainer()) : createContainer(),
        );
      const nativeApp = globalObject.lynx!.getNativeApp!() as {
        callLepusMethod(
          method: string,
          payload: PreparationRequest,
          callback: (result: unknown) => void,
        ): void;
      };
      globalObject.lynx!.getNativeApp = () => ({
        callLepusMethod(
          method: string,
          payload: PreparationRequest,
          callback: (result: unknown) => void,
        ) {
          if (payload.action === 'commit') {
            throw new Error('receipt dispatch failed');
          }
          nativeApp.callLepusMethod(method, payload, callback);
        },
      });

      await expect(
        loadEntry(
          lynxRuntimePlugin(),
          'catalog',
          'https://a.example/catalog.lynx.bundle',
        ),
      ).rejects.toThrow('receipt dispatch failed');
      const requestId = requests[0].requestId;
      expect(requests).toContainEqual({ action: 'cancel', requestId });
      expect(prepare({ action: 'status', requestId })).toBe(false);
      expect(mainThread[LYNX_BUNDLE_REGISTRY]?.get('catalog')).toBe(
        'lynx-cache://main-previous',
      );
      expect(globalObject[LYNX_BUNDLE_REGISTRY]?.has('catalog')).toBe(false);
    },
  );
});
