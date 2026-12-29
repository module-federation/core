import { beforeEach, describe, expect, it, rs } from '@rstest/core';
import { FederationKernel } from '../src/kernel';
import { resetFederationGlobalInfo } from '../src/global';
import { remote } from '../src/remote/capability';
import type {
  ModuleFederationRuntimePlugin,
  RemoteEntryExports,
} from '../src/type';

const remoteInfo = {
  name: 'catalog',
  entry: 'https://example.test/remoteEntry.js',
};

function host(
  entry: RemoteEntryExports,
  plugins: ModuleFederationRuntimePlugin[],
) {
  return new FederationKernel(
    { name: 'observer-host', remotes: [remoteInfo], plugins },
    {
      remote,
      platform: {
        isBrowser: () => false,
        loadScript: async () => undefined,
        loadEntry: async () => entry,
      },
    },
  );
}

describe('loader observation payloads', () => {
  beforeEach(resetFederationGlobalInfo);

  it('keeps phase payloads independent and omits failure and cache fields on success', async () => {
    const value = { value: 'loaded' };
    const factory = () => value;
    const entry = { init() {}, get: async () => factory };
    const afterInit = rs.fn();
    const afterGet = rs.fn();
    const afterExecute = rs.fn();
    const afterLoad = rs.fn();
    const origin = host(entry, [
      {
        name: 'observe-phases',
        afterInitRemote: afterInit,
        beforeGetExpose(args) {
          // Hook arguments are independent objects, even for the same request.
          args.id = 'observer-only';
          Reflect.deleteProperty(args, 'origin');
        },
        afterGetExpose: afterGet,
        afterExecuteFactory: afterExecute,
        afterLoadRemote: afterLoad,
      },
    ]);

    expect(await origin.loadRemote('catalog/Button')).toBe(value);
    expect(Object.keys(afterInit.mock.calls[0][0])).toEqual([
      'id',
      'remoteInfo',
      'remoteSnapshot',
      'remoteEntryExports',
      'origin',
    ]);
    expect(Object.keys(afterGet.mock.calls[0][0])).toEqual([
      'id',
      'expose',
      'moduleInfo',
      'remoteEntryExports',
      'moduleFactory',
      'origin',
    ]);
    expect(afterGet.mock.calls[0][0]).toMatchObject({
      id: 'catalog/Button',
      origin,
      remoteEntryExports: entry,
      moduleFactory: factory,
    });
    expect(Object.keys(afterExecute.mock.calls[0][0])).toEqual([
      'id',
      'expose',
      'moduleInfo',
      'loadFactory',
      'exposeModule',
      'origin',
    ]);
    expect(Object.keys(afterLoad.mock.calls[0][0])).toEqual([
      'id',
      'expose',
      'remote',
      'options',
      'origin',
    ]);

    expect(
      typeof (await origin.loadRemote('catalog/Button', {
        loadFactory: false,
        from: 'runtime',
      })),
    ).toBe('function');
    expect(Object.keys(afterInit.mock.calls[1][0])).toEqual([
      'id',
      'remoteInfo',
      'remoteSnapshot',
      'remoteEntryExports',
      'cached',
      'origin',
    ]);
    expect(afterInit.mock.calls[1][0].cached).toBe(true);
    expect(afterExecute).toHaveBeenCalledTimes(1);
  });

  it.each(['init', 'get', 'execute', 'recover', 'recovery-error'] as const)(
    'preserves failure fields and hook errors for %s',
    async (stage) => {
      const failure = new Error(`${stage} failed`);
      const recoveryFailure = new Error('recovery hook failed');
      const recovered = { value: 'recovered' };
      const afterInit = rs.fn();
      const afterGet = rs.fn();
      const afterExecute = rs.fn();
      const afterLoad = rs.fn();
      const origin = host(
        {
          init() {
            if (stage === 'init') throw failure;
          },
          async get() {
            if (stage === 'get') throw failure;
            return () => {
              throw failure;
            };
          },
        },
        [
          {
            name: 'observe-failure',
            afterInitRemote: afterInit,
            afterGetExpose: afterGet,
            afterExecuteFactory: afterExecute,
            afterLoadRemote: afterLoad,
            errorLoadRemote() {
              if (stage === 'recover') return recovered;
              if (stage === 'recovery-error') throw recoveryFailure;
            },
          },
        ],
      );
      const result = origin.loadRemote('catalog/Button');
      if (stage === 'recover') await expect(result).resolves.toBe(recovered);
      else
        await expect(result).rejects.toThrow(
          stage === 'recovery-error'
            ? recoveryFailure.message
            : failure.message,
        );

      const phase =
        stage === 'init'
          ? afterInit
          : stage === 'get'
            ? afterGet
            : afterExecute;
      expect(phase).toHaveBeenCalledTimes(1);
      const details = phase.mock.calls[0][0];
      expect(details.origin).toBe(origin);
      expect(details.error).toBeInstanceOf(Error);
      for (const field of [
        'cached',
        'recovered',
        'moduleFactory',
        'exposeModule',
      ]) {
        expect(Object.hasOwn(details, field)).toBe(false);
      }
      expect(afterLoad).toHaveBeenCalledTimes(1);
      expect(Object.keys(afterLoad.mock.calls[0][0])).toEqual([
        'id',
        'expose',
        'remote',
        'options',
        'error',
        'origin',
        ...(stage === 'recover' ? ['recovered'] : []),
      ]);
      if (stage === 'recovery-error')
        expect(afterLoad.mock.calls[0][0].error).toBe(recoveryFailure);
      else expect(afterLoad.mock.calls[0][0].error).toBe(details.error);
    },
  );

  it('notifies late observers for both pending initialization callers', async () => {
    let release!: () => void;
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const origin = host(
      {
        init() {
          entered();
          return gate;
        },
        get: async () => () => ({ value: 'loaded' }),
      },
      [],
    );
    const first = origin.loadRemote('catalog/A');
    const second = origin.loadRemote('catalog/B');
    await started;
    const observer = rs.fn();
    origin.registerPlugins([
      { name: 'late-init-observer', afterInitRemote: observer },
    ]);
    release();
    await Promise.all([first, second]);

    expect(observer).toHaveBeenCalledTimes(2);
    const contexts = observer.mock.calls.map(([context]) => context);
    expect(contexts.map(({ id }) => id).sort()).toEqual([
      'catalog/A',
      'catalog/B',
    ]);
    expect(
      contexts.filter((context) => Object.hasOwn(context, 'cached')),
    ).toHaveLength(1);
    for (const context of contexts) {
      expect(context.origin).toBe(origin);
      expect(Object.hasOwn(context, 'error')).toBe(false);
    }
  });
});
