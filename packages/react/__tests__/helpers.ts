import React from 'react';
import { PassThrough, Readable, Writable } from 'node:stream';
import { JSDOM } from 'jsdom';
import { prettyDOM } from '@testing-library/react';
import { renderToPipeableStream } from 'react-dom/server.node';
import { ModuleFederation, helpers } from '@module-federation/enhanced/runtime';
import type { ModuleInfo } from '@module-federation/sdk';
import { BridgeSSRContext, createBridgeSSRController } from '../src/ssr';
import { installBridgeProvenance } from '../src/remote/provenance';

export const tick = () =>
  new Promise<void>((resolve) => setTimeout(resolve, 0));

export function createContainer() {
  const container = document.createElement('div');
  container.setAttribute('id', 'container');
  document.body.appendChild(container);
  return {
    clean: () => {
      container.remove();
    },
    container,
  };
}

export function getWindowImpl(initialUrl: string, isHash = false): Window {
  const dom = new JSDOM('<!DOCTYPE html>', { url: 'http://localhost/' });
  dom.window.history.replaceState(null, '', (isHash ? '#' : '') + initialUrl);
  return dom.window as unknown as Window;
}

export function getHtml(container: HTMLElement) {
  return prettyDOM(container, undefined, { highlight: false });
}

export function renderHtmlStream(element: React.ReactElement): Promise<string> {
  return new Promise((resolve, reject) => {
    let result = '';
    const output = new Writable({
      write(chunk, _encoding, callback) {
        result += chunk;
        callback();
      },
    });
    output.on('finish', () => resolve(result));
    const stream = renderToPipeableStream(element, {
      onAllReady() {
        stream.pipe(output);
      },
      onError: reject,
    });
  });
}

export function streamHost(
  element: React.ReactElement,
  timeoutMs = 1000,
  shellEndMarker = '<span id="shell-end"></span>',
) {
  const controller = createBridgeSSRController({
    request: new Request('https://host.test/inventory/detail/42'),
    shellEndMarker,
    identifierPrefix: 'host-',
    timeoutMs,
  });
  const input = new PassThrough();
  let shellReady!: () => void;
  const shell = new Promise<void>((resolve) => {
    shellReady = resolve;
  });
  const result = (async () => {
    const output = (
      Readable.toWeb(input) as ReadableStream<Uint8Array>
    ).pipeThrough(controller.createTransformStream());
    const decoder = new TextDecoder();
    const reader = output.getReader();
    let response = '';
    try {
      while (true) {
        const next = await reader.read();
        if (next.done) break;
        response += decoder.decode(next.value, { stream: true });
      }
      response += decoder.decode();
    } finally {
      reader.releaseLock();
    }
    return response;
  })();
  const react = renderToPipeableStream(
    React.createElement(
      BridgeSSRContext.Provider,
      { value: controller.context },
      element,
      React.createElement('span', { id: 'shell-end' }),
    ),
    {
      identifierPrefix: 'host-',
      onShellReady() {
        react.pipe(input);
        shellReady();
      },
      onError() {},
    },
  );
  return { result, controller, react, shell };
}

export function remoteRuntime(
  module: Record<string, unknown>,
  render?: 'component' | 'bridge',
  isService = false,
) {
  const metadata = {
    moduleName: 'Card',
    modulePath: './Card',
    assets: { js: { sync: [], async: [] }, css: { sync: [], async: [] } },
    ...(render && { render }),
    ...(isService && { servicePath: 'render' }),
  };
  const snapshot = {
    modules: [metadata],
    serviceBaseUrl: 'https://service.test/',
    publicPath: '',
    remoteEntry: '',
    version: '1',
  };
  const moduleCache = new Map();
  const idToRemoteMap: Record<string, { name: string; expose: string }> = {};
  const loadRemote = jest.fn(async (id: string) => {
    idToRemoteMap[id] = { name: 'shop', expose: './Card' };
    moduleCache.set('shop', {
      remoteInfo: {
        name: 'shop',
        alias: 'alias',
        entryGlobalName: 'shop',
        entry: 'https://example.test/entry.js',
      },
    });
    return module;
  });
  const snapshotHandler = {
    loadRemoteSnapshotInfo: jest.fn(async () => ({ remoteSnapshot: snapshot })),
    getGlobalRemoteInfo: jest.fn(() => ({ remoteSnapshot: snapshot })),
  };
  const errorLoadRemote = jest.fn();
  const getRemoteModuleAndOptions = jest.fn(async ({ id }: { id: string }) => ({
    remoteMatchInfo: {
      id,
      expose: './Card',
      remoteSnapshot: (await snapshotHandler.loadRemoteSnapshotInfo())
        .remoteSnapshot,
    },
  }));
  const sources = new WeakMap<object, object>();
  const consume = async (id: string) => {
    try {
      const { remoteMatchInfo } = await getRemoteModuleAndOptions({ id });
      const value = await loadRemote(id);
      sources.set(value, {
        id,
        remoteMatchInfo,
        recovered: false,
        isModule: true,
      });
      return value;
    } catch (error) {
      const recovered = await errorLoadRemote({
        id,
        error,
        lifecycle: 'onLoad',
      });
      if (!recovered) throw error;
      sources.set(recovered, { id, recovered: true, isModule: true });
      return recovered;
    }
  };
  const instance = {
    name: 'host',
    options: {
      name: 'host',
      version: '1',
      remotes: [
        {
          name: 'shop',
          alias: 'alias',
          entry: 'https://example.test/mf-manifest.json',
        },
      ],
    },
    registerPlugins: jest.fn(),
    loadRemote: consume,
    moduleCache,
    remoteHandler: {
      idToRemoteMap,
      getRemoteModuleAndOptions,
      getLoadedRemoteInfo: (value: object) => sources.get(value),
      hooks: { lifecycle: { errorLoadRemote: { emit: errorLoadRemote } } },
    },
    snapshotHandler,
  } as unknown as ModuleFederation;
  return {
    instance,
    loadRemote,
    remote: () => consume('shop/Card'),
    metadata,
    snapshotHandler,
    errorLoadRemote,
    getRemoteModuleAndOptions,
  };
}

let sequence = 0;
export function snapshotRuntime({
  module,
  render,
  servicePath,
  pureEntry = false,
  globalSnapshot = false,
  dataFetch,
}: {
  module: Record<string, unknown>;
  render?: 'component' | 'bridge';
  servicePath?: string;
  pureEntry?: boolean;
  globalSnapshot?: boolean;
  dataFetch?: (...args: any[]) => unknown;
}) {
  const name = `react_remote_${++sequence}`;
  const snapshot = {
    version: 'selected',
    buildVersion: 'build-1',
    serviceBaseUrl: 'https://service.test/',
    globalName: name,
    remoteEntry: 'entry.js',
    publicPath: `https://${name}.test/`,
    remoteEntryType: 'global',
    modules: [
      {
        moduleName: 'Card',
        modulePath: './Card',
        ...(render && { render }),
        ...(servicePath !== undefined && { servicePath }),
        assets: { js: { sync: [], async: [] }, css: { sync: [], async: [] } },
      },
    ],
    shared: [],
    remotesInfo: {},
  } satisfies ModuleInfo;
  if (dataFetch) {
    snapshot.modules.push({
      moduleName: 'Card.data',
      modulePath: './Card.data',
      assets: { js: { sync: [], async: [] }, css: { sync: [], async: [] } },
    });
  }
  const events: string[] = [];
  const factory = jest.fn(() => {
    events.push('factory');
    return module;
  });
  const get = jest.fn((expose: string) =>
    expose === './Card.data' ? () => ({ fetchData: dataFetch }) : factory,
  );
  const loadEntry = jest.fn(() => ({ init() {}, get }));
  const beforeRequest = jest.fn((args) => args);
  const loadSnapshot = jest.fn((args) => ({
    ...args,
    remoteSnapshot: globalSnapshot ? args.remoteSnapshot : snapshot,
  }));
  const afterResolve = jest.fn((args) => {
    events.push('afterResolve');
    return args;
  });
  const onLoad = jest.fn();
  const afterLoadRemote = jest.fn();
  const instance = new ModuleFederation({
    name: `${name}_host`,
    inBrowser: false,
    remotes: [
      pureEntry
        ? { name, alias: 'alias', entry: `${snapshot.publicPath}entry.js` }
        : { name, alias: 'alias', version: 'tag:current' },
    ],
    plugins: [
      {
        name: 'deployment-snapshot',
        beforeRequest,
        loadSnapshot,
        afterResolve,
        loadEntry,
        onLoad,
        afterLoadRemote,
      },
    ],
  });
  installBridgeProvenance(instance);
  if (globalSnapshot) {
    helpers.global.addGlobalSnapshot({
      [instance.name]: {
        version: '',
        remoteEntry: '',
        remotesInfo: { [name]: { matchedVersion: 'selected' } },
      },
      [`${name}:stale`]: {
        ...snapshot,
        version: 'stale',
        modules: snapshot.modules.map((item) => ({
          ...item,
          render: 'component',
        })),
      },
      [`${name}:selected`]: snapshot,
    });
  }
  return {
    instance,
    name,
    snapshot,
    factory,
    get,
    loadEntry,
    beforeRequest,
    loadSnapshot,
    afterResolve,
    onLoad,
    afterLoadRemote,
    events,
  };
}
