import { generateLoadScript } from '../plugins/webpackChunkUtilities';

const runtimeTemplate = {
  basicFunction: (args: string, body: string[]) =>
    `function(${args}) {\n${body.join('\n')}\n}`,
};

const runEmittedLoader = (federation: Record<string, unknown>) => {
  const webpackRequire: any = { federation };
  new Function('__webpack_require__', generateLoadScript(runtimeTemplate))(
    webpackRequire,
  );
  return new Promise((resolve) =>
    webpackRequire.l(
      'http://localhost:3001/remoteEntry.js',
      resolve,
      '__webpack_require__.federation.instance.moduleCache.get("remote")',
    ),
  );
};

const initRawContainer = (_name: string, _url: string, res: unknown) => ({
  wrapped: res,
});

describe('generateLoadScript', () => {
  it('loads through the instance platform', async () => {
    const container = { get: jest.fn() };
    const calls: unknown[][] = [];
    const legacyLoader = jest.fn();
    const platform = {
      async loadScriptNode(...args: unknown[]) {
        expect(this).toBe(platform);
        calls.push(args);
        return container;
      },
    };

    const result = await runEmittedLoader({
      runtime: { loadScriptNode: legacyLoader },
      instance: {
        platform,
        initRawContainer,
      },
    });

    expect(calls).toEqual([
      ['http://localhost:3001/remoteEntry.js', { attrs: {} }],
    ]);
    expect(legacyLoader).not.toHaveBeenCalled();
    expect(result).toEqual({ wrapped: container });
  });

  it('uses the namespace loader for an older instance without a platform', async () => {
    const container = { get: jest.fn() };
    const runtime = {
      loadScriptNode: jest.fn(async function (this: unknown) {
        expect(this).toBe(runtime);
        return container;
      }),
    };
    const wrap = jest.fn(initRawContainer);

    const result = await runEmittedLoader({
      runtime,
      instance: { initRawContainer: wrap },
    });

    expect(runtime.loadScriptNode).toHaveBeenCalledWith(
      'http://localhost:3001/remoteEntry.js',
      { attrs: {} },
    );
    expect(wrap).toHaveBeenCalledWith(
      'remote',
      'http://localhost:3001/remoteEntry.js',
      container,
    );
    expect(result).toEqual({ wrapped: container });
  });

  it.each(['throw', 'reject'])(
    'passes a legacy loader %s to the callback',
    async (failure) => {
      const error = new Error('legacy loader failed');
      const wrap = jest.fn(initRawContainer);
      const result = await runEmittedLoader({
        runtime: {
          loadScriptNode: () => {
            if (failure === 'throw') throw error;
            return Promise.reject(error);
          },
        },
        instance: { initRawContainer: wrap },
      });

      expect(result).toBe(error);
      expect(wrap).not.toHaveBeenCalled();
    },
  );

  it('fails the load when the instance platform has no Node loader', async () => {
    const legacyLoader = jest.fn();

    const result = await runEmittedLoader({
      runtime: { loadScriptNode: legacyLoader },
      instance: { platform: { isBrowser: () => true }, initRawContainer },
    });

    expect(legacyLoader).not.toHaveBeenCalled();
    expect(result).toEqual(
      expect.objectContaining({
        message: expect.stringMatching(/needs a node or universal platform/),
      }),
    );
  });
  it('reports a missing instance before using the namespace loader', async () => {
    const legacyLoader = jest.fn();
    const result = (await runEmittedLoader({
      runtime: { loadScriptNode: legacyLoader },
    })) as Error;

    expect(result).toBeInstanceOf(Error);
    expect(result.message).toMatch(/no federation instance/);
    expect(legacyLoader).not.toHaveBeenCalled();
  });

  it.each([undefined, { isBrowser: () => false }])(
    'reports a named error when nothing can load a Node script with platform %p',
    async (platform) => {
      const result = (await runEmittedLoader({
        runtime: {},
        instance: { platform, initRawContainer },
      })) as Error;

      expect(result).toBeInstanceOf(Error);
      expect(result.message).toMatch(/Node script loader/);
    },
  );
});
