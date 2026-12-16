import { beforeEach, describe, expect, it, rs } from '@rstest/core';
import { FederationKernel } from '../src/kernel';
import { remote } from '../src/remote/capability';
import { web } from '../src/platform/web';
import { node } from '../src/platform/node';
import {
  CurrentGlobal,
  globalLoading,
  resetFederationGlobalInfo,
} from '../src/global';
import { getRemoteEntry, getRemoteEntryUniqueKey } from '../src/utils/load';
import type { ModuleFederationRuntimePlugin, Platform } from '../src/type';

const remoteInfo = {
  name: 'catalog',
  entry: 'https://example.test/remoteEntry.js',
  type: 'global' as const,
  entryGlobalName: 'catalog',
  shareScope: 'default',
};

function container(value: string) {
  return { init: rs.fn(), get: async () => () => ({ value }) };
}

function platform(value: string): Platform {
  return {
    isBrowser: () => false,
    loadScript: async () => undefined,
    loadEntry: rs.fn(async () => container(value)),
  };
}

function host(
  name: string,
  evaluator: Platform,
  plugins: ModuleFederationRuntimePlugin[] = [],
) {
  return new FederationKernel(
    { name, remotes: [remoteInfo], plugins },
    { remote, platform: evaluator },
  );
}

describe('evaluated entry cache identity', () => {
  beforeEach(resetFederationGlobalInfo);

  it('runs incompatible evaluators independently and reuses each result', async () => {
    const a = host('host-a', platform('A'));
    const b = host('host-b', platform('B'));
    const [aResult, bResult] = await Promise.all([
      a.loadRemote('catalog/Button'),
      b.loadRemote('catalog/Button'),
    ]);
    expect(aResult).toEqual({ value: 'A' });
    expect(bResult).toEqual({ value: 'B' });
    expect(a.platform.loadEntry).toHaveBeenCalledTimes(1);
    expect(b.platform.loadEntry).toHaveBeenCalledTimes(1);
    expect(Object.keys(globalLoading)).toHaveLength(0);
    const aEntry = await getRemoteEntry({ origin: a, remoteInfo });
    expect(await getRemoteEntry({ origin: a, remoteInfo })).toBe(aEntry);
    expect(a.platform.loadEntry).toHaveBeenCalledTimes(1);
  });

  it('shares equivalent built-in copies and still emits both hosts completion hooks', async () => {
    const entry = container('shared');
    const loadEntry = rs.fn(async () => entry);
    const evaluator = { ...web, loadEntry };
    const completedA = rs.fn();
    const completedB = rs.fn();
    const a = host('builtin-a', { ...evaluator }, [
      { name: 'entry-a', afterLoadEntry: completedA },
    ]);
    const b = host('builtin-b', { ...evaluator }, [
      { name: 'entry-b', afterLoadEntry: completedB },
    ]);
    const results = await Promise.all([
      getRemoteEntry({ origin: a, remoteInfo }),
      getRemoteEntry({ origin: b, remoteInfo }),
    ]);
    expect(results).toEqual([entry, entry]);
    expect(loadEntry).toHaveBeenCalledTimes(1);
    expect(completedA).toHaveBeenCalledTimes(1);
    expect(completedB).toHaveBeenCalledTimes(1);
    expect(Object.keys(globalLoading)).toEqual([
      getRemoteEntryUniqueKey(remoteInfo),
    ]);
  });

  it('notifies late observers of a shared failure with their host context', async () => {
    let rejectEntry!: (reason: Error) => void;
    const evaluator: Platform = {
      ...platform('unused'),
      loadEntry: rs.fn(
        () =>
          new Promise<void>((_resolve, reject) => {
            rejectEntry = reject;
          }),
      ),
    };
    const a = host('late-observer-a', evaluator);
    const b = host('late-observer-b', evaluator);
    const contexts = [
      { initiator: 'loadRemote' as const, id: 'catalog/A' },
      { initiator: 'loadRemote' as const, id: 'catalog/B' },
    ];
    const pendingA = getRemoteEntry({
      origin: a,
      remoteInfo,
      resourceContext: contexts[0],
    });
    const pendingB = getRemoteEntry({
      origin: b,
      remoteInfo,
      resourceContext: contexts[1],
    });
    const observers = [rs.fn(), rs.fn()];
    a.registerPlugins([
      { name: 'late-observer-a', afterLoadEntry: observers[0] },
    ]);
    b.registerPlugins([
      { name: 'late-observer-b', afterLoadEntry: observers[1] },
    ]);
    await Promise.resolve();
    const failure = new Error('shared evaluation failed');
    rejectEntry(failure);
    await Promise.all([
      expect(pendingA).rejects.toThrow('shared evaluation failed'),
      expect(pendingB).rejects.toThrow('shared evaluation failed'),
    ]);

    for (const [index, observer] of observers.entries()) {
      expect(observer).toHaveBeenCalledTimes(1);
      const result = observer.mock.calls[0][0];
      expect(result.origin).toBe(index === 0 ? a : b);
      expect(result.remoteInfo).toBe(remoteInfo);
      expect(result.resourceContext).toBe(contexts[index]);
      expect(result.error).toBe(failure);
      for (const field of ['cached', 'recovered', 'remoteEntryExports']) {
        expect(Object.hasOwn(result, field)).toBe(false);
      }
    }
    expect(evaluator.loadEntry).toHaveBeenCalledTimes(1);
    expect(Object.keys(globalLoading)).toHaveLength(0);
  });

  it('isolates loadEntry plugins even when the platforms have the same key', async () => {
    const loadA = rs.fn(() => container('A'));
    const loadB = rs.fn(() => container('B'));
    const a = host('plugin-a', { ...web }, [
      { name: 'evaluator-a', loadEntry: loadA },
    ]);
    const b = host('plugin-b', { ...web }, [
      { name: 'evaluator-b', loadEntry: loadB },
    ]);

    expect(await a.loadRemote('catalog/Button')).toEqual({ value: 'A' });
    expect(await b.loadRemote('catalog/Button')).toEqual({ value: 'B' });
    expect(await b.loadRemote('catalog/Other')).toEqual({ value: 'B' });
    expect(loadA).toHaveBeenCalledTimes(1);
    expect(loadB).toHaveBeenCalledTimes(1);
    expect(Object.keys(globalLoading)).toHaveLength(0);
  });

  it('isolates createScript plugins used by the same platform', async () => {
    const evaluator: Platform = {
      ...platform('unused'),
      entryCacheKey: 'test/hook-delegating-evaluator/1',
      async loadEntry({ loaderHook }) {
        const script = loaderHook.lifecycle.createScript.emit({ url: 'entry' });
        const response = await loaderHook.lifecycle.fetch.emit('entry', {});
        return container(
          `${script && 'url' in script ? script.url : 'default'}:${
            response instanceof Response ? await response.text() : 'default'
          }`,
        );
      },
    };
    const a = host('loader-a', evaluator, [
      { name: 'script-a', createScript: () => ({ url: 'A' }) },
    ]);
    const b = host('loader-b', evaluator, [
      { name: 'script-b', createScript: () => ({ url: 'B' }) },
    ]);

    expect(await a.loadRemote('catalog/Button')).toEqual({
      value: 'A:default',
    });
    expect(await b.loadRemote('catalog/Button')).toEqual({
      value: 'B:default',
    });
  });

  it('isolates a shared evaluator callback that uses its host', async () => {
    const plugin: ModuleFederationRuntimePlugin = {
      name: 'host-dependent-evaluator',
      loadEntry: ({ origin }) => container(origin.name),
    };
    const a = host('same-hook-a', { ...web }, [plugin]);
    const b = host('same-hook-b', { ...web }, [plugin]);

    expect(await a.loadRemote('catalog/Button')).toEqual({
      value: 'same-hook-a',
    });
    expect(await b.loadRemote('catalog/Button')).toEqual({
      value: 'same-hook-b',
    });
  });

  it('isolates error hooks that recover different evaluated containers', async () => {
    const evaluator: Platform = {
      ...platform('unused'),
      loadEntry: async () => {
        throw new Error('RUNTIME-008: recover me');
      },
    };
    const a = host('recovery-a', evaluator, [
      { name: 'recover-a', loadEntryError: async () => container('A') },
    ]);
    const b = host('recovery-b', evaluator, [
      { name: 'recover-b', loadEntryError: async () => container('B') },
    ]);

    expect(await a.loadRemote('catalog/Button')).toEqual({ value: 'A' });
    expect(await b.loadRemote('catalog/Button')).toEqual({ value: 'B' });
  });

  it('uses a newly registered evaluator and returns to normal dedup after removal', async () => {
    const evaluator = platform('plain');
    const a = host('dynamic-a', evaluator);
    const b = host('dynamic-b', evaluator);
    const plain = await getRemoteEntry({ origin: a, remoteInfo });
    expect(await getRemoteEntry({ origin: b, remoteInfo })).toBe(plain);
    const plugin = {
      name: 'dynamic-evaluator',
      loadEntry: rs.fn(() => container('plugin')),
    };
    b.registerPlugins([plugin]);

    const custom = await getRemoteEntry({ origin: b, remoteInfo });
    expect(custom).not.toBe(plain);
    expect(plugin.loadEntry).toHaveBeenCalledTimes(1);
    b.remoteHandler.hooks.removePlugin(plugin.name);
    expect(await getRemoteEntry({ origin: b, remoteInfo })).toBe(plain);
    expect(evaluator.loadEntry).toHaveBeenCalledTimes(1);
  });

  it('keeps an in-flight loader pipeline stable when a plugin is registered', async () => {
    const evaluator: Platform = {
      ...platform('unused'),
      async loadEntry({ loaderHook }) {
        const response = await loaderHook.lifecycle.fetch.emit('entry', {});
        return container(
          response instanceof Response ? await response.text() : 'plain',
        );
      },
    };
    const a = host('in-flight-a', evaluator);
    const b = host('in-flight-b', evaluator);
    const loading = getRemoteEntry({ origin: a, remoteInfo });
    a.registerPlugins([
      { name: 'late-fetch', fetch: async () => new Response('custom') },
    ]);
    const original = await loading;

    expect(await getRemoteEntry({ origin: b, remoteInfo })).toBe(original);
    const updated = await getRemoteEntry({ origin: a, remoteInfo });
    expect(updated).not.toBe(original);
    if (!original || !updated)
      throw new Error('Expected both entry containers');
    expect(await (await original.get('./Button'))()).toEqual({
      value: 'plain',
    });
    expect(await (await updated.get('./Button'))()).toEqual({
      value: 'custom',
    });
  });

  it('keeps initialized modules until replacement and clears prior evaluator pipelines', async () => {
    const evaluator = platform('plain');
    const a = host('replace-a', evaluator);
    const b = host('replace-b', evaluator, [
      { name: 'first-evaluator', loadEntry: () => container('first') },
    ]);
    expect(await a.loadRemote('catalog/Button')).toEqual({ value: 'plain' });
    const plain = await getRemoteEntry({ origin: a, remoteInfo });
    expect(await b.loadRemote('catalog/Button')).toEqual({ value: 'first' });
    b.remoteHandler.hooks.removePlugin('first-evaluator');
    const nextLoad = rs.fn(() => container('next'));
    b.registerPlugins([{ name: 'next-evaluator', loadEntry: nextLoad }]);

    expect(await b.loadRemote('catalog/Other')).toEqual({ value: 'first' });
    expect(nextLoad).not.toHaveBeenCalled();
    b.registerRemotes([remoteInfo], { force: true });

    expect(await getRemoteEntry({ origin: a, remoteInfo })).toBe(plain);
    expect(await b.loadRemote('catalog/Button')).toEqual({ value: 'next' });
    expect(nextLoad).toHaveBeenCalledTimes(1);
  });

  it('keeps a custom in-flight pipeline stable across an A to B to A hook change', async () => {
    const evaluator: Platform = {
      ...platform('unused'),
      async loadEntry({ loaderHook }) {
        const response = await loaderHook.lifecycle.fetch.emit('entry', {});
        return container(
          response instanceof Response ? await response.text() : 'plain',
        );
      },
    };
    const fetchA = async () => new Response('A');
    const a = host('switched-hooks', evaluator, [
      { name: 'fetch-a', fetch: fetchA },
    ]);
    const loading = getRemoteEntry({ origin: a, remoteInfo });
    a.loaderHook.removePlugin('fetch-a');
    a.registerPlugins([
      { name: 'fetch-b', fetch: async () => new Response('B') },
    ]);
    const first = await loading;
    a.loaderHook.removePlugin('fetch-b');
    a.loaderHook.applyPlugin({ name: 'fetch-a', fetch: fetchA });
    const restored = await getRemoteEntry({ origin: a, remoteInfo });

    expect(restored).toBe(first);
    if (!restored) throw new Error('Expected restored entry');
    expect(await (await restored.get('./Button'))()).toEqual({ value: 'A' });
  });

  it.each(['old first', 'new first', 'removed'])(
    'starts a replacement before the old script finishes (%s)',
    async (first) => {
      const scripts: HTMLScriptElement[] = [];
      const append = rs
        .spyOn(document.head, 'appendChild')
        .mockImplementation((element) => {
          if (element instanceof HTMLScriptElement) scripts.push(element);
          return element;
        });
      const finish = (index: number, value: string) => {
        Reflect.set(CurrentGlobal, 'catalog', container(value));
        scripts[index].dispatchEvent(new Event('load'));
      };
      try {
        const site = host('site', web);
        const old = site.loadRemote('catalog/Button');
        await rs.waitFor(() => expect(scripts).toHaveLength(1));
        site.registerRemotes(
          [{ ...remoteInfo, entry: 'https://example.test/new.js' }],
          { force: true },
        );
        const replacement = site.loadRemote('catalog/Button');
        await rs.waitFor(() => expect(scripts).toHaveLength(2));
        expect(scripts[1].src).toBe('https://example.test/new.js');
        if (first === 'old first') {
          finish(0, 'old');
          finish(1, 'new');
        } else {
          finish(1, 'new');
          expect(await replacement).toEqual({ value: 'new' });
          if (first === 'removed') {
            site.registerRemotes([remoteInfo], { force: true });
          }
          finish(0, 'old');
        }
        expect(await old).toEqual({ value: 'old' });
        expect(await replacement).toEqual({ value: 'new' });
        if (first === 'removed') {
          expect(Reflect.get(CurrentGlobal, 'catalog')).toBeUndefined();
          return;
        }
        expect(await site.loadRemote('catalog/Next')).toEqual({ value: 'new' });
        expect(
          await (
            await Reflect.get(CurrentGlobal, 'catalog').get('./Next')
          )(),
        ).toEqual({ value: 'new' });
      } finally {
        append.mockRestore();
        Reflect.deleteProperty(CurrentGlobal, 'catalog');
      }
    },
  );

  it('isolates concurrent script rewrites that publish under the same global name', async () => {
    const loaded: string[] = [];
    const makeHost = (name: string) =>
      host(name, web, [
        {
          name: 'select-build',
          createScript() {
            const script = document.createElement('script');
            script.src = 'https://example.test/' + name + '.js';
            return script;
          },
        },
      ]);
    const append = rs
      .spyOn(document.head, 'appendChild')
      .mockImplementation((element) => {
        if (element instanceof HTMLScriptElement) {
          const value = new URL(element.src).pathname;
          loaded.push(value);
          queueMicrotask(() => {
            Reflect.set(CurrentGlobal, 'catalog', container(value));
            element.dispatchEvent(new Event('load'));
          });
        }
        return element;
      });
    try {
      const a = makeHost('first');
      const b = makeHost('second');
      expect(
        await Promise.all([
          a.loadRemote('catalog/Button'),
          b.loadRemote('catalog/Button'),
        ]),
      ).toEqual([{ value: '/first.js' }, { value: '/second.js' }]);
      expect(await a.loadRemote('catalog/Other')).toEqual({
        value: '/first.js',
      });
      expect(loaded).toEqual(['/first.js', '/second.js']);
      const second = Reflect.get(CurrentGlobal, 'catalog');
      a.registerRemotes([remoteInfo], { force: true });
      expect(Reflect.get(CurrentGlobal, 'catalog')).toBe(second);
      resetFederationGlobalInfo();
      expect(await makeHost('third').loadRemote('catalog/Button')).toEqual({
        value: '/third.js',
      });
    } finally {
      append.mockRestore();
      Reflect.deleteProperty(CurrentGlobal, 'catalog');
    }
  });

  it('preserves cooperative plugin loaders that reuse an already registered global container', async () => {
    const entry = container('shared-global');
    const a = host('global-owner-a', web, [
      {
        name: 'global-evaluator-a',
        loadEntry() {
          Reflect.set(CurrentGlobal, 'catalog', entry);
          return entry;
        },
      },
    ]);
    const createScript = rs.fn(() => undefined);
    const b = host('global-owner-b', web, [{ name: 'script-b', createScript }]);
    try {
      expect(await a.loadRemote('catalog/Button')).toEqual({
        value: 'shared-global',
      });
      expect(await b.loadRemote('catalog/Button')).toEqual({
        value: 'shared-global',
      });
      expect(Reflect.get(CurrentGlobal, 'catalog')).toBe(entry);
      expect(createScript).not.toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(CurrentGlobal, 'catalog');
    }
  });

  it('allows a loadEntry plugin or explicit entry argument to reuse a shared container', async () => {
    const entry = container('adopted');
    const a = host('adopt-a', web, [
      { name: 'entry-a', loadEntry: () => entry },
    ]);
    const loadEntry = rs.fn(() => entry);
    const b = host('adopt-b', web, [{ name: 'entry-b', loadEntry }]);
    expect(await a.loadRemote('catalog/Button')).toEqual({ value: 'adopted' });
    expect(await b.loadRemote('catalog/Button')).toEqual({ value: 'adopted' });
    expect(loadEntry).toHaveBeenCalledTimes(1);
    const c = host('adopt-c', web);
    expect(
      await getRemoteEntry({
        origin: c,
        remoteInfo,
        remoteEntryExports: entry,
      }),
    ).toBe(entry);
  });

  it('preserves legacy preloaded globals across hosts with different plugin hooks', async () => {
    const entry = container('legacy-global');
    Reflect.set(CurrentGlobal, 'catalog', entry);
    const a = host('preloaded-a', web);
    const b = host('preloaded-b', web, [
      {
        name: 'legacy-script-hook',
        createScript: () => ({ url: remoteInfo.entry }),
      },
    ]);
    try {
      expect(await a.loadRemote('catalog/Button')).toEqual({
        value: 'legacy-global',
      });
      expect(await b.loadRemote('catalog/Button')).toEqual({
        value: 'legacy-global',
      });
    } finally {
      Reflect.deleteProperty(CurrentGlobal, 'catalog');
    }
  });

  it('does not apply a late recovery plugin to an in-flight entry shared by plain hosts', async () => {
    let rejectInitial!: (error: Error) => void;
    let attempts = 0;
    const evaluator: Platform = {
      ...platform('unused'),
      loadEntry: () => {
        if (attempts++ === 0) {
          return new Promise<void>((_resolve, reject) => {
            rejectInitial = reject;
          });
        }
        return Promise.reject(new Error('RUNTIME-008: plain failure'));
      },
    };
    const a = host('late-recovery-a', evaluator);
    const b = host('late-recovery-b', evaluator);
    const loadingA = getRemoteEntry({ origin: a, remoteInfo });
    const loadingB = getRemoteEntry({ origin: b, remoteInfo });
    await Promise.resolve();
    const recover = rs.fn(async () => container('A-only'));
    a.registerPlugins([{ name: 'late-recovery', loadEntryError: recover }]);
    rejectInitial(new Error('RUNTIME-008: plain failure'));

    await expect(loadingA).rejects.toThrow('RUNTIME-008: plain failure');
    await expect(loadingB).rejects.toThrow('RUNTIME-008: plain failure');
    expect(recover).not.toHaveBeenCalled();
    expect(await getRemoteEntry({ origin: a, remoteInfo })).toBeDefined();
    expect(recover).toHaveBeenCalledTimes(1);
  });

  it('retries under a replacement hook pipeline and removes both successful cache entries', async () => {
    const evaluator = platform('plain');
    const a = host('retry-plugin-a', evaluator);
    const b = host('retry-plugin-b', evaluator, [
      {
        name: 'failing-evaluator',
        loadEntry: () => Promise.reject(new Error('RUNTIME-008: retry me')),
      },
      {
        name: 'replace-on-retry',
        async loadEntryError(args) {
          args.origin.remoteHandler.hooks.removePlugin('failing-evaluator');
          args.origin.registerPlugins([
            {
              name: 'recovered-evaluator',
              loadEntry: () => container('recovered'),
            },
          ]);
          const recovered = await args.getRemoteEntry({
            origin: args.origin,
            remoteInfo: args.remoteInfo,
          });
          return recovered || undefined;
        },
      },
    ]);
    await a.loadRemote('catalog/Button');
    const plain = await getRemoteEntry({ origin: a, remoteInfo });

    expect(await b.loadRemote('catalog/Button')).toEqual({
      value: 'recovered',
    });
    expect(Object.keys(globalLoading)).toHaveLength(0);
    b.registerRemotes([remoteInfo], { force: true });
    expect(await getRemoteEntry({ origin: a, remoteInfo })).toBe(plain);
    expect(await b.loadRemote('catalog/Button')).toEqual({
      value: 'recovered',
    });
  });

  it('lets custom platforms explicitly share an evaluator identity', async () => {
    const a = host('named-a', {
      ...platform('A'),
      entryCacheKey: 'custom/realm-a/1',
    });
    const b = host('named-b', {
      ...platform('A'),
      entryCacheKey: 'custom/realm-a/1',
    });
    const first = await getRemoteEntry({ origin: a, remoteInfo });
    expect(await getRemoteEntry({ origin: b, remoteInfo })).toBe(first);
    expect(b.platform.loadEntry).not.toHaveBeenCalled();
  });

  it('keeps keyed custom evaluators out of the slot older runtimes read', async () => {
    const legacyLoad = (value: string) =>
      (globalLoading[getRemoteEntryUniqueKey(remoteInfo)] ||= Promise.resolve(
        container(value),
      ));
    const keyed = () => ({
      ...platform('custom'),
      entryCacheKey: 'custom/isolated/1',
    });
    const a = host('keyed-a', keyed());
    const b = host('keyed-b', keyed());

    expect(await a.loadRemote('catalog/Button')).toEqual({ value: 'custom' });
    const legacy = await legacyLoad('legacy');
    expect(await (await legacy.get('./Button'))()).toEqual({ value: 'legacy' });
    expect(await b.loadRemote('catalog/Button')).toEqual({ value: 'custom' });
    expect(b.platform.loadEntry).not.toHaveBeenCalled();

    b.registerRemotes([remoteInfo], { force: true });
    expect(await b.loadRemote('catalog/Button')).toEqual({ value: 'custom' });
    expect(b.platform.loadEntry).toHaveBeenCalledTimes(1);
    expect(await legacyLoad('unused')).toBe(legacy);
  });

  it('publishes built-in evaluations where older runtimes can reuse them', async () => {
    const entry = container('builtin');
    const a = host('builtin-node', {
      ...node,
      loadEntry: rs.fn(async () => entry),
    });
    expect(await getRemoteEntry({ origin: a, remoteInfo })).toBe(entry);
    await expect(
      globalLoading[getRemoteEntryUniqueKey(remoteInfo)],
    ).resolves.toBe(entry);
  });

  it('does not adopt a legacy cache entry with an unknown evaluator', async () => {
    const legacy = container('legacy');
    globalLoading[getRemoteEntryUniqueKey(remoteInfo)] =
      Promise.resolve(legacy);
    const a = host('new-host', platform('new'));
    expect(await a.loadRemote('catalog/Button')).toEqual({ value: 'new' });
    expect(a.platform.loadEntry).toHaveBeenCalledTimes(1);
    await expect(
      globalLoading[getRemoteEntryUniqueKey(remoteInfo)],
    ).resolves.toBe(legacy);
  });

  it('gives retry hooks the actual scoped key and preserves another evaluator cache', async () => {
    const a = host('retry-a', platform('A'));
    const aEntry = await getRemoteEntry({ origin: a, remoteInfo });
    const loadEntry = rs
      .fn()
      .mockRejectedValueOnce(
        new Error('RUNTIME-008: temporary evaluator failure'),
      )
      .mockResolvedValue(container('B'));
    let retryKey: string | undefined;
    const b = host('retry-b', { ...platform('B'), loadEntry }, [
      {
        name: 'retry-scoped-entry',
        async loadEntryError(args) {
          retryKey = args.uniqueKey;
          expect(args.globalLoading[retryKey]).toBeDefined();
          delete args.globalLoading[retryKey];
          const recovered = await args.getRemoteEntry({
            origin: args.origin,
            remoteInfo: args.remoteInfo,
          });
          return recovered || undefined;
        },
      },
    ]);

    expect(await b.loadRemote('catalog/Button')).toEqual({ value: 'B' });
    expect(retryKey).toBeDefined();
    expect(loadEntry).toHaveBeenCalledTimes(2);
    expect(await getRemoteEntry({ origin: a, remoteInfo })).toBe(aEntry);
  });

  it('evicts a rejected scoped entry and allows a later retry', async () => {
    const a = host('failure-a', platform('A'));
    await getRemoteEntry({ origin: a, remoteInfo });
    const loadEntry = rs
      .fn()
      .mockRejectedValueOnce(new Error('evaluation failed'))
      .mockResolvedValue(container('B'));
    const b = host('failure-b', { ...platform('B'), loadEntry });
    await expect(getRemoteEntry({ origin: b, remoteInfo })).rejects.toThrow(
      'evaluation failed',
    );
    await getRemoteEntry({ origin: b, remoteInfo });
    expect(loadEntry).toHaveBeenCalledTimes(2);
  });

  it('removes only the requesting evaluator entry when replacing a remote', async () => {
    const a = host('remove-a', platform('A'));
    const b = host('remove-b', platform('B'));
    await a.loadRemote('catalog/Button');
    await b.loadRemote('catalog/Button');

    b.registerRemotes([remoteInfo], { force: true });

    expect(await getRemoteEntry({ origin: a, remoteInfo })).toBe(
      a.moduleCache.get('catalog')?.remoteEntryExports,
    );
    expect(await b.loadRemote('catalog/Button')).toEqual({ value: 'B' });
    expect(b.platform.loadEntry).toHaveBeenCalledTimes(2);
    expect(a.platform.loadEntry).toHaveBeenCalledTimes(1);
  });

  it('clears every evaluator entry on a global reset', async () => {
    const a = host('reset-a', platform('A'));
    const b = host('reset-b', platform('B'));
    await getRemoteEntry({ origin: a, remoteInfo });
    await getRemoteEntry({ origin: b, remoteInfo });
    resetFederationGlobalInfo();
    expect(Object.keys(globalLoading)).toEqual([]);
    await getRemoteEntry({ origin: b, remoteInfo });
    expect(b.platform.loadEntry).toHaveBeenCalledTimes(2);
  });

  it('uses an explicit compatibility fallback for an older origin without mutating it', async () => {
    const legacy = {
      ...host('legacy-origin', platform('unused')),
    } as ReturnType<typeof host>;
    Reflect.deleteProperty(legacy, 'platform');
    Reflect.deleteProperty(legacy.loaderHook.lifecycle, 'afterLoadEntry');
    const fallback = platform('legacy');

    await expect(
      getRemoteEntry({ origin: legacy, remoteInfo }),
    ).rejects.toThrow('Remote entry loading requires an instance platform');
    const entry = await getRemoteEntry({
      origin: legacy,
      remoteInfo,
      fallbackPlatform: fallback,
    });
    expect(legacy.platform).toBeUndefined();
    expect(fallback.loadEntry).toHaveBeenCalledTimes(1);
    expect(
      await getRemoteEntry({
        origin: legacy,
        remoteInfo,
        fallbackPlatform: fallback,
      }),
    ).toBe(entry);
  });

  it('keeps an explicit instance platform authoritative over the compatibility fallback', async () => {
    const active = platform('active');
    const fallback = platform('fallback');
    const a = host('explicit-platform', active);
    await getRemoteEntry({ origin: a, remoteInfo, fallbackPlatform: fallback });
    expect(active.loadEntry).toHaveBeenCalledTimes(1);
    expect(fallback.loadEntry).not.toHaveBeenCalled();
  });

  it('retains an older origin and compatibility platform through entry recovery', async () => {
    const fallback = {
      ...platform('unused'),
      loadEntry: rs
        .fn()
        .mockRejectedValueOnce(new Error('RUNTIME-008: legacy retry'))
        .mockResolvedValue(container('recovered')),
    };
    const legacy = {
      ...host('legacy-retry', platform('unused'), [
        {
          name: 'retry',
          async loadEntryError(args) {
            expect(args.origin).toBe(legacy);
            delete args.globalLoading[args.uniqueKey];
            const result = await args.getRemoteEntry({
              origin: args.origin,
              remoteInfo: args.remoteInfo,
            });
            return result || undefined;
          },
        },
      ]),
    } as ReturnType<typeof host>;
    Reflect.deleteProperty(legacy, 'platform');
    Reflect.deleteProperty(legacy.loaderHook.lifecycle, 'afterLoadEntry');

    const entry = await getRemoteEntry({
      origin: legacy,
      remoteInfo,
      fallbackPlatform: fallback,
    });
    expect(entry).toBeDefined();
    expect(fallback.loadEntry).toHaveBeenCalledTimes(2);
    expect(legacy.platform).toBeUndefined();
  });
});
