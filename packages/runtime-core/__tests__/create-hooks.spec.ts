import { describe, expect, it } from '@rstest/core';
import {
  AsyncHook,
  AsyncWaterfallHook,
  PluginSystem,
  SyncHook,
  SyncWaterfallHook,
} from '../src/utils/hooks';
import { createHooks } from '../src/utils/hooks/createHooks';

describe('hook construction', () => {
  it('retains constructor order, prototypes and diagnostic names', () => {
    const constructed: Array<string | undefined> = [];
    class ObservedHook extends SyncHook<[number], number> {
      constructor(type?: string) {
        super(type);
        constructed.push(type);
      }
    }
    const definitions = {
      named: ObservedHook,
      unnamed: [ObservedHook] as [typeof ObservedHook],
      loadSnapshot: [ObservedHook, 'loadGlobalSnapshot'] as [
        typeof ObservedHook,
        string,
      ],
    };
    const hooks = createHooks(definitions);

    expect(Object.keys(hooks)).toEqual(['named', 'unnamed', 'loadSnapshot']);
    expect(constructed).toEqual(['named', undefined, 'loadGlobalSnapshot']);
    expect(hooks.named.type).toBe('named');
    expect(hooks.unnamed.type).toBe('');
    expect(hooks.loadSnapshot.type).toBe('loadGlobalSnapshot');
    for (const hook of Object.values(hooks)) {
      expect(Object.getPrototypeOf(hook)).toBe(ObservedHook.prototype);
    }
    expect(definitions.named).toBe(ObservedHook);
  });

  it('retains typed sync, async and waterfall behavior without sharing listeners', async () => {
    const makeHooks = () =>
      createHooks({
        sync: [SyncHook<[number], number>],
        async: [AsyncHook<[number], number | false>],
        waterfall: SyncWaterfallHook<{ value: number }>,
        asyncWaterfall: AsyncWaterfallHook<{ value: number }>,
      });
    const hooks = makeHooks();
    const other = makeHooks();
    const system = new PluginSystem(hooks);
    system.applyPlugin({
      name: 'typed-listeners',
      sync(value) {
        return value + 1;
      },
      async() {
        return false;
      },
      waterfall(data) {
        return { value: data.value + 1 };
      },
      asyncWaterfall(data) {
        return { value: data.value + 1 };
      },
    });
    const calls: number[] = [];
    hooks.async.on((value) => {
      calls.push(value);
      return value;
    });

    expect(hooks.sync.emit(4)).toBe(5);
    expect(await hooks.async.emit(4)).toBe(false);
    expect(calls).toEqual([]);
    expect(hooks.waterfall.emit({ value: 4 })).toEqual({ value: 5 });
    expect(await hooks.asyncWaterfall.emit({ value: 4 })).toEqual({ value: 5 });
    expect(other.sync.emit(4)).toBeUndefined();
    expect(other.waterfall.emit({ value: 4 })).toEqual({ value: 4 });

    system.removePlugin('typed-listeners');
    expect(hooks.sync.emit(4)).toBeUndefined();
    expect(await hooks.async.emit(4)).toBeUndefined();
    expect(calls).toEqual([4]);
  });
});
