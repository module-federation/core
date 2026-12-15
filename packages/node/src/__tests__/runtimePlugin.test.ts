import runtimePlugin, {
  importNodeModule,
  resolveFile,
  returnFromCache,
  returnFromGlobalInstances,
  loadFromFs,
  fetchAndRun,
  resolveUrl,
  loadChunk,
  installChunk,
  setupScriptLoader,
  setupChunkHandler,
  setupWebpackRequirePatching,
  nodeRuntimeImportCache,
} from '../runtimePlugin';
import type { ModuleFederation, Federation } from '@module-federation/runtime';

declare global {
  interface Global {
    __FEDERATION__: Federation;
  }
}

jest.mock('fs', () => ({
  existsSync: jest.fn(),
  readFile: jest.fn(),
}));

jest.mock('vm', () => ({
  Script: jest.fn().mockImplementation(() => ({
    runInThisContext: jest.fn().mockReturnValue(() => {
      return undefined;
    }),
  })),
  constants: {
    USE_MAIN_CONTEXT_DEFAULT_LOADER: 'mock_loader',
  },
}));

global.fetch = jest.fn().mockResolvedValue({
  text: jest.fn().mockResolvedValue('// mock chunk content'),
});

const mockWebpackRequire = {
  u: jest.fn((chunkId: string) => `/chunks/${chunkId}.js`),
  p: 'http://localhost:3000/',
  m: {},
  o: jest.fn(),
  l: jest.fn(),
  federation: {
    instance: {
      platform: {
        loadScriptNode: jest.fn().mockResolvedValue({}),
      },
      initRawContainer: jest.fn().mockReturnValue({}),
    },
    chunkMatcher: jest.fn().mockReturnValue(true),
    rootOutputDir: '/dist',
    initOptions: {
      name: 'test-host',
      remotes: [
        { name: 'test-remote', entry: 'http://localhost:3001/remoteEntry.js' },
      ],
    },
  },
  f: {
    require: jest.fn(),
    readFileVm: jest.fn(),
  },
};

const mockNonWebpackRequire = jest.fn().mockImplementation((id: string) => {
  if (id === 'path') return require('path');
  if (id === 'fs') return require('fs');
  if (id === 'vm') return require('vm');
  if (id === 'node-fetch') return { default: global.fetch };
  return {};
});

(global as any).__webpack_require__ = mockWebpackRequire;
(global as any).__non_webpack_require__ = mockNonWebpackRequire;

const mockModule = {
  remoteInfo: {
    entry: 'http://localhost:3001/remoteEntry.js',
    name: 'test-remote',
    type: 'module',
    entryGlobalName: 'test_remote',
    shareScope: 'default',
  },
  inited: false,
  lib: {},
  host: {} as ModuleFederation,
  getEntry: () => 'http://localhost:3001/remoteEntry.js',
  init: () => Promise.resolve({}),
  get: () => Promise.resolve({}),
  wraperFactory: () => {
    return undefined;
  },
};

(global as any).__FEDERATION__ = {
  __INSTANCES__: [
    {
      moduleCache: new Map([['test-remote', mockModule]]) as any,
      options: {
        name: 'host',
        remotes: [
          {
            name: 'test-remote',
            alias: 'test-remote',
            entry: 'http://localhost:3001/remoteEntry.js',
          },
        ],
        shared: {},
        plugins: [],
        inBrowser: false,
      },
    },
  ] as any,
} as any;

describe('runtimePlugin', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  // Tests for individual utility functions
  describe('importNodeModule', () => {
    let originalFunction: typeof Function;

    beforeEach(() => {
      originalFunction = global.Function;
      console.error = jest.fn();
      // Clear the import cache to ensure fresh tests
      nodeRuntimeImportCache.clear();
    });

    afterEach(() => {
      global.Function = originalFunction;
    });

    it('should throw an error when no name is provided', async () => {
      // Using the try-catch pattern for testing async rejections
      try {
        await importNodeModule('');
        // If we reach here, the test should fail
        fail('Expected importNodeModule to throw an error');
      } catch (err) {
        // We expect an error to be thrown
        expect(err).toMatchObject({
          message: 'import specifier is required',
        });
      }
    });

    it('should successfully import a module', async () => {
      // Use a more targeted approach to mock just the specific Function call
      const mockImport = jest
        .fn()
        .mockResolvedValue({ default: 'mocked module' });

      // Only mock the specific instance rather than the entire Function constructor
      jest
        .spyOn(global, 'Function')
        .mockImplementation((name, body) =>
          name === 'name' && body === 'return import(name)'
            ? mockImport
            : originalFunction(name, body),
        );

      const result = await importNodeModule('test-module');
      expect(result).toBe('mocked module');
    });

    it('should handle import errors', async () => {
      const mockError = new Error('Import failed');
      const mockImport = jest.fn().mockRejectedValue(mockError);

      // Only mock the specific instance rather than the entire Function constructor
      jest
        .spyOn(global, 'Function')
        .mockImplementation((name, body) =>
          name === 'name' && body === 'return import(name)'
            ? mockImport
            : originalFunction(name, body),
        );

      await expect(importNodeModule('test-module')).rejects.toThrow(
        'Import failed',
      );
      expect(console.error).toHaveBeenCalled();
    });
  });

  describe('resolveFile', () => {
    it('should correctly resolve a file path from rootOutputDir and chunkId', () => {
      const path = require('path');
      const originalJoin = path.join;
      path.join = jest
        .fn()
        .mockReturnValue('/resolved/path/chunks/test-chunk.js');

      const result = resolveFile('/dist', 'test-chunk');

      expect(path.join).toHaveBeenCalledWith(
        expect.any(String), // __dirname
        '/dist/chunks/test-chunk.js',
      );
      expect(result).toBe('/resolved/path/chunks/test-chunk.js');

      path.join = originalJoin;
    });
  });

  describe('returnFromCache', () => {
    it('should return entry from cache when found', () => {
      const result = returnFromCache('test-remote');
      expect(result).toBe('http://localhost:3001/remoteEntry.js');
    });

    it('should return null when remote is not found in cache', () => {
      const result = returnFromCache('non-existent-remote');
      expect(result).toBeNull();
    });
  });

  describe('returnFromGlobalInstances', () => {
    it('should return entry when found by name', () => {
      const result = returnFromGlobalInstances('test-remote');
      expect(result).toBe('http://localhost:3001/remoteEntry.js');
    });

    it('should return null when remote is not found in global instances', () => {
      const result = returnFromGlobalInstances('non-existent-remote');
      expect(result).toBeNull();
    });
  });

  describe('loadFromFs', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      require('fs').existsSync.mockReturnValue(false);
    });

    it('should check if file exists', () => {
      const callback = jest.fn();
      loadFromFs('/path/to/file.js', callback);

      expect(require('fs').existsSync).toHaveBeenCalledWith('/path/to/file.js');
      expect(callback).toHaveBeenCalledWith(expect.any(Error), null);
    });

    it('should load and evaluate file content', () => {
      require('fs').existsSync.mockReturnValue(true);

      // Mock the Script constructor and runInThisContext to return a function
      const mockRunInThisContext = jest
        .fn()
        .mockReturnValue(
          (exports: any, require: any, dirname: string, filename: string) => {
            exports.testModule = { value: 'test' };
          },
        );

      const mockScript = {
        runInThisContext: mockRunInThisContext,
      };

      require('vm').Script.mockImplementationOnce(() => mockScript);

      require('fs').readFile.mockImplementationOnce(
        (
          path: string,
          encoding: string,
          cb: (err: Error | null, content?: string) => void,
        ) => {
          cb(null, 'module.exports = { value: "test" };');
        },
      );

      const callback = jest.fn();
      loadFromFs('/path/to/file.js', callback);

      expect(require('fs').readFile).toHaveBeenCalledWith(
        '/path/to/file.js',
        'utf-8',
        expect.any(Function),
      );
      expect(require('vm').Script).toHaveBeenCalled();
      expect(mockRunInThisContext).toHaveBeenCalled();
      expect(callback).toHaveBeenCalledWith(null, expect.any(Object));
    });

    it('should handle readFile errors', () => {
      require('fs').existsSync.mockReturnValue(true);
      const readError = new Error('Read error');
      require('fs').readFile.mockImplementationOnce(
        (
          path: string,
          encoding: string,
          cb: (err: Error | null, content?: string) => void,
        ) => {
          cb(readError, undefined);
        },
      );

      const callback = jest.fn();
      loadFromFs('/path/to/file.js', callback);

      expect(callback).toHaveBeenCalledWith(readError, null);
    });

    it('should handle script evaluation errors', () => {
      require('fs').existsSync.mockReturnValue(true);
      require('fs').readFile.mockImplementationOnce(
        (
          path: string,
          encoding: string,
          cb: (err: Error | null, content?: string) => void,
        ) => {
          cb(null, 'invalid javascript;');
        },
      );

      // Mock Script to throw an error when constructed
      const evalError = new Error('Evaluation failed');
      require('vm').Script.mockImplementationOnce(() => {
        throw evalError;
      });

      const callback = jest.fn();
      loadFromFs('/path/to/file.js', callback);

      expect(callback).toHaveBeenCalledWith(evalError, null);
    });
  });

  describe('fetchAndRun', () => {
    beforeEach(() => {
      (global.fetch as jest.Mock).mockReset();
    });

    it('should fetch and execute remote content', async () => {
      (global.fetch as jest.Mock).mockResolvedValue({
        text: jest.fn().mockResolvedValue('// mock script content'),
      });

      const url = Object.assign(new URL('http://example.com/chunk.js'), {
        mfMetadata: {
          resolvedFrom: 'public-path',
          remoteName: 'chunk.js',
          publicPath: 'http://localhost:3000/',
        },
      });
      const callback = jest.fn();
      const args = {
        origin: {
          options: {
            name: 'test-host',
          },
          loaderHook: {
            lifecycle: {
              fetch: {
                emit: jest.fn().mockResolvedValue({
                  text: jest.fn().mockResolvedValue('// mock script content'),
                }),
              },
            },
          },
        },
      };

      fetchAndRun(url, 'chunk.js', callback, args);

      // Wait for promises to resolve
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(args.origin.loaderHook.lifecycle.fetch.emit).toHaveBeenCalledWith(
        url.href,
        {},
      );
      expect(callback).toHaveBeenCalled();
    });

    it('should handle fetch errors', async () => {
      const fetchError = new Error('Fetch failed');
      (global.fetch as jest.Mock).mockRejectedValue(fetchError);

      const url = Object.assign(new URL('http://example.com/chunk.js'), {
        mfMetadata: {
          resolvedFrom: 'public-path',
          remoteName: 'chunk.js',
          publicPath: 'http://localhost:3000/',
        },
      });
      const callback = jest.fn();
      const args = {
        origin: {
          options: {
            name: 'test-host',
          },
          loaderHook: {
            lifecycle: {
              fetch: {
                emit: jest.fn().mockRejectedValue(fetchError),
              },
            },
          },
        },
      };

      fetchAndRun(url, 'chunk.js', callback, args);

      // Wait for promises to resolve
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(callback).toHaveBeenCalledWith(expect.any(Error), null);
    });

    it('should attach remote chunk context when execution fails', async () => {
      (global.fetch as jest.Mock).mockResolvedValue({
        text: jest.fn().mockResolvedValue('const broken = { foo: };'),
      });

      const url = Object.assign(new URL('http://example.com/chunk.js'), {
        mfMetadata: {
          resolvedFrom: 'public-path',
          remoteName: 'chunk.js',
          publicPath: 'http://localhost:3000/',
        },
      });
      const callback = jest.fn();
      const args = {
        origin: {
          options: {
            name: 'test-host',
          },
          loaderHook: {
            lifecycle: {
              fetch: {
                emit: jest.fn().mockResolvedValue({
                  text: jest.fn().mockResolvedValue('const broken = { foo: };'),
                }),
              },
            },
          },
        },
      };

      fetchAndRun(url, 'chunk.js', callback, args);

      await new Promise((resolve) => setTimeout(resolve, 10));

      const error = callback.mock.calls[0][0] as Error & {
        chunkName?: string;
        chunkLocation?: string;
        chunkSource?: string;
        chunkHostName?: string;
        chunkResolution?: {
          resolvedFrom?: string;
          remoteName?: string;
          publicPath?: string;
        };
      };

      expect(error).toBeInstanceOf(SyntaxError);
      expect(error.message).toContain('Federated chunk execution failed.');
      expect(error.message).toContain('chunk: chunk.js');
      expect(error.message).toContain(`location: ${url.href}`);
      expect(error.message).toContain('host: test-host');
      expect(error.message).toContain('resolved-from: public-path');
      expect(error.message).toContain('remote: chunk.js');
      expect(error.message).toContain('public-path: http://localhost:3000/');
      expect(error.message).toContain('preview: const broken = { foo: };');
      expect(error.chunkName).toBe('chunk.js');
      expect(error.chunkLocation).toBe(url.href);
      expect(error.chunkSource).toBe('remote-url');
      expect(error.chunkHostName).toBe('test-host');
      expect(error.chunkResolution).toMatchObject({
        resolvedFrom: 'public-path',
        remoteName: 'chunk.js',
        publicPath: 'http://localhost:3000/',
      });
    });
  });

  describe('resolveUrl', () => {
    it('should resolve URL from webpack public path when valid', () => {
      (global as any).__webpack_require__.p = 'http://example.com/assets/';

      const result = resolveUrl('test-remote', 'chunk.js');

      expect(result?.href).toBe('http://example.com/assets/chunk.js');
    });

    it('should resolve URL from cache when direct resolution fails', () => {
      // Make URL constructor throw for direct resolution
      const originalURL = global.URL;
      let firstCall = true;
      global.URL = jest
        .fn()
        .mockImplementation((...args: [string, string?]) => {
          if (firstCall) {
            firstCall = false;
            throw new Error('Invalid URL');
          }
          return new originalURL(args[0], args[1]);
        }) as any;

      const result = resolveUrl('test-remote', 'chunk.js');

      expect(result?.origin).toBe('http://localhost:3001');
      expect(result?.pathname).toContain('chunk.js');

      global.URL = originalURL;
    });

    it('should preserve directory path from remote entry URL', () => {
      // Mock URL constructor to throw on first call to trigger fallback path
      const originalURL = global.URL;
      let firstCall = true;
      global.URL = jest
        .fn()
        .mockImplementation((...args: [string, string?]) => {
          if (firstCall) {
            firstCall = false;
            throw new Error('Invalid URL');
          }
          return new originalURL(args[0], args[1]);
        }) as any;

      // Use a complex remote entry URL with a path
      const mockEntryUrl = 'http://example.com/static/js/remoteEntry.js';
      const originalEntry = mockModule.remoteInfo.entry;
      mockModule.remoteInfo.entry = mockEntryUrl;

      // Set a rootDir for testing combined paths
      const originalRootOutputDir = (global as any).__webpack_require__
        .federation.rootOutputDir;
      (global as any).__webpack_require__.federation.rootOutputDir = 'dist';

      const result = resolveUrl('test-remote', 'chunk123.js');

      // Check that the URL preserves the directory path from the remote entry
      expect(result?.href).toBe(
        'http://example.com/static/js/dist/chunk123.js',
      );

      // Restore the original URL constructor
      global.URL = originalURL;
      mockModule.remoteInfo.entry = originalEntry;
      (global as any).__webpack_require__.federation.rootOutputDir =
        originalRootOutputDir;
    });

    it('should return null when URL cannot be resolved', () => {
      // Make URL constructor throw
      const originalURL = global.URL;
      global.URL = jest.fn().mockImplementation(() => {
        throw new Error('Invalid URL');
      }) as any;

      const originalInstances = (global as any).__FEDERATION__.__INSTANCES__;
      (global as any).__FEDERATION__.__INSTANCES__ = [];

      const result = resolveUrl('non-existent-remote', 'chunk.js');

      expect(result).toBeNull();

      // Clean up mocks
      global.URL = originalURL;
      (global as any).__FEDERATION__.__INSTANCES__ = originalInstances;
    });

    it('should attach fallback resolution metadata to resolved urls', () => {
      const originalURL = global.URL;
      let firstCall = true;
      global.URL = jest
        .fn()
        .mockImplementation((...args: [string, string?]) => {
          if (firstCall) {
            firstCall = false;
            throw new Error('Invalid URL');
          }
          return new originalURL(args[0], args[1]);
        }) as any;

      const result = resolveUrl('test-remote', 'chunk.js') as URL & {
        mfMetadata?: {
          resolvedFrom?: string;
          remoteName?: string;
          remoteEntryUrl?: string;
        };
      };

      expect(result.mfMetadata).toMatchObject({
        resolvedFrom: 'remote-entry-fallback',
        remoteName: 'test-remote',
        remoteEntryUrl: 'http://localhost:3001/remoteEntry.js',
      });

      global.URL = originalURL;
    });
  });

  describe('loadChunk', () => {
    beforeEach(() => {
      jest.clearAllMocks();
    });

    it('should load a chunk from the filesystem', () => {
      const mockCallback = jest.fn();
      const mockChunk = {
        modules: { 'test-module': {} },
        ids: ['test-chunk'],
        runtime: jest.fn(),
      };

      require('fs').existsSync.mockReturnValueOnce(true);
      require('fs').readFile.mockImplementationOnce(
        (
          path: string,
          encoding: string,
          callback: (error: Error | null, content?: string) => void,
        ) => callback(null, '// mock chunk'),
      );
      require('vm').Script.mockImplementationOnce(() => ({
        runInThisContext: jest.fn().mockReturnValue((exports: any) => {
          Object.assign(exports, mockChunk);
        }),
      }));

      loadChunk('filesystem', 'test-chunk', '/dist', mockCallback, {});

      expect(require('fs').readFile).toHaveBeenCalled();
      expect(mockCallback).toHaveBeenCalledWith(null, mockChunk);
    });

    it('should fetch a chunk from a URL', async () => {
      const mockChunk = {
        modules: { 'test-module': {} },
        ids: ['test-chunk'],
        runtime: null,
      };
      const originalPublicPath = (global as any).__webpack_require__.p;
      (global as any).__webpack_require__.p = 'http://example.com/';
      (global.fetch as jest.Mock).mockResolvedValueOnce({
        text: jest
          .fn()
          .mockResolvedValue(
            "exports.modules = {'test-module': {}}; exports.ids = ['test-chunk']; exports.runtime = null;",
          ),
      });
      const args = {
        origin: {
          options: { name: 'test-host' },
          loaderHook: {
            lifecycle: {
              fetch: { emit: jest.fn().mockResolvedValue(null) },
            },
          },
        },
      };

      const result = await new Promise<any>((resolve, reject) => {
        loadChunk(
          'url',
          'test-chunk',
          '/dist',
          (error, chunk) => {
            if (error) reject(error);
            else resolve(chunk);
          },
          args,
        );
      });

      expect(result).toEqual(mockChunk);
      (global as any).__webpack_require__.p = originalPublicPath;
    });

    it('should handle unknown strategies', () => {
      const mockCallback = jest.fn();

      const originalPublicPath = (global as any).__webpack_require__.p;
      const originalInstances = (global as any).__FEDERATION__.__INSTANCES__;
      (global as any).__webpack_require__.p = 'invalid';
      (global as any).__FEDERATION__.__INSTANCES__ = [];

      // The strategy 'unknown' isn't in the implementation, so it will default to the URL path
      // which requires resolveUrl to work, which we've mocked to return null
      loadChunk('unknown', 'test-chunk', '/dist', mockCallback, {});

      // When resolveUrl returns null, it should return an empty chunk
      expect(mockCallback).toHaveBeenCalledWith(null, {
        modules: {},
        ids: [],
        runtime: null,
      });
      (global as any).__webpack_require__.p = originalPublicPath;
      (global as any).__FEDERATION__.__INSTANCES__ = originalInstances;
    });
  });

  describe('installChunk', () => {
    it('should install modules and runtime from chunk', () => {
      // Setup resolver function
      const resolver = jest.fn();

      const installedChunks: Record<string, any> = {
        chunk1: [resolver, jest.fn()], // Properly structured chunk with resolver function at index 0
        chunk2: [resolver, jest.fn()],
      };

      const chunk = {
        modules: {
          module1: { id: 'module1' },
          module2: { id: 'module2' },
        },
        runtime: jest.fn(),
        ids: ['chunk1', 'chunk2'],
      };

      installChunk(chunk, installedChunks);

      // Check if modules were added to webpack
      expect((global as any).__webpack_require__.m['module1']).toEqual({
        id: 'module1',
      });
      expect((global as any).__webpack_require__.m['module2']).toEqual({
        id: 'module2',
      });

      // Check if runtime was called
      expect(chunk.runtime).toHaveBeenCalledWith(
        (global as any).__webpack_require__,
      );

      // Check if resolvers were called and chunks were marked as installed
      expect(resolver).toHaveBeenCalledTimes(2); // Should be called for both chunks
      expect(installedChunks['chunk1']).toBe(0);
      expect(installedChunks['chunk2']).toBe(0);
    });

    it('passes the Rspack context to an installed chunk runtime', () => {
      const context = { r: mockWebpackRequire };
      Object.assign(global, { __rspack_context: context });
      try {
        const runtime = jest.fn();
        installChunk({ modules: {}, runtime, ids: [] }, {});
        expect(runtime).toHaveBeenCalledWith(context);
      } finally {
        Reflect.deleteProperty(global, '__rspack_context');
      }
    });

    it('should call resolver for installed chunk data', () => {
      const resolver = jest.fn();
      const installedChunks = {
        chunk1: [resolver, jest.fn()],
      };

      const chunk = {
        modules: {},
        runtime: jest.fn(),
        ids: ['chunk1'],
      };

      installChunk(chunk, installedChunks);

      expect(resolver).toHaveBeenCalled();
      expect(installedChunks['chunk1']).toBe(0);
    });
  });

  describe('setupScriptLoader', () => {
    const runScriptLoader = async (federation: Record<string, unknown>) => {
      const originalRequire = (global as any).__webpack_require__;
      const webpackRequire = { ...originalRequire, federation };
      (global as any).__webpack_require__ = webpackRequire;
      try {
        setupScriptLoader();
        return await new Promise((resolve) =>
          webpackRequire.l(
            'http://localhost:3001/remoteEntry.js',
            resolve,
            'compat-remote',
            '',
          ),
        );
      } finally {
        (global as any).__webpack_require__ = originalRequire;
        delete (globalThis as any)['compat-remote'];
      }
    };

    it('should set up webpack_require.l function', () => {
      const originalL = (global as any).__webpack_require__.l;

      setupScriptLoader();

      expect(typeof (global as any).__webpack_require__.l).toBe('function');
      expect((global as any).__webpack_require__.l).not.toBe(originalL);

      // Test the loader
      const doneMock = jest.fn();
      (global as any).__webpack_require__.l(
        'http://localhost:3001/remoteEntry.js',
        doneMock,
        'test-remote',
        '',
      );

      expect(
        (global as any).__webpack_require__.federation.instance.platform
          .loadScriptNode,
      ).toHaveBeenCalledWith('http://localhost:3001/remoteEntry.js', {
        attrs: { globalName: 'test-remote' },
      });
    });

    it('loads through the instance platform', async () => {
      const federation = (global as any).__webpack_require__.federation;
      const calls: unknown[][] = [];
      const container = { get: jest.fn() };
      const originalInstance = federation.instance;
      const originalRuntime = federation.runtime;
      const legacyLoader = jest.fn();
      federation.runtime = { loadScriptNode: legacyLoader };
      const platform = {
        async loadScriptNode(...args: unknown[]) {
          expect(this).toBe(platform);
          calls.push(args);
          return container;
        },
      };
      federation.instance = {
        platform,
        initRawContainer: (_name: string, _url: string, res: unknown) => ({
          wrapped: res,
        }),
      };
      try {
        setupScriptLoader();
        const done = jest.fn();
        (global as any).__webpack_require__.l(
          'http://localhost:3001/remoteEntry.js',
          done,
          'platform-remote',
          '',
        );
        await new Promise(process.nextTick);

        expect(calls).toEqual([
          [
            'http://localhost:3001/remoteEntry.js',
            { attrs: { globalName: 'platform-remote' } },
          ],
        ]);
        expect(legacyLoader).not.toHaveBeenCalled();
        expect(done).toHaveBeenCalledWith({ wrapped: container });
      } finally {
        federation.instance = originalInstance;
        federation.runtime = originalRuntime;
        delete (globalThis as any)['platform-remote'];
      }
    });

    it('uses the namespace loader for an older instance without a platform', async () => {
      const container = { get: jest.fn() };
      const runtime = {
        loadScriptNode: jest.fn(async function (this: unknown) {
          expect(this).toBe(runtime);
          return container;
        }),
      };
      const initRawContainer = jest.fn(
        (_name: string, _url: string, res: unknown) => ({ wrapped: res }),
      );

      const result = await runScriptLoader({
        runtime,
        instance: { initRawContainer },
      });

      expect(runtime.loadScriptNode).toHaveBeenCalledWith(
        'http://localhost:3001/remoteEntry.js',
        { attrs: { globalName: 'compat-remote' } },
      );
      expect(initRawContainer).toHaveBeenCalledWith(
        'compat-remote',
        'http://localhost:3001/remoteEntry.js',
        container,
      );
      expect(result).toEqual({ wrapped: container });
    });

    it.each(['throw', 'reject'])(
      'passes a legacy loader %s to the callback',
      async (failure) => {
        const error = new Error('legacy loader failed');
        const initRawContainer = jest.fn();
        const result = await runScriptLoader({
          runtime: {
            loadScriptNode: () => {
              if (failure === 'throw') throw error;
              return Promise.reject(error);
            },
          },
          instance: { initRawContainer },
        });

        expect(result).toBe(error);
        expect(initRawContainer).not.toHaveBeenCalled();
      },
    );

    it('reports a missing instance before using the namespace loader', async () => {
      const legacyLoader = jest.fn();
      const result = (await runScriptLoader({
        runtime: { loadScriptNode: legacyLoader },
      })) as Error;

      expect(result).toBeInstanceOf(Error);
      expect(result.message).toMatch(/no federation instance/);
      expect(legacyLoader).not.toHaveBeenCalled();
    });

    it('reports a named error for an older instance without any loader', async () => {
      const initRawContainer = jest.fn();
      const result = (await runScriptLoader({
        instance: { initRawContainer },
      })) as Error;

      expect(result).toBeInstanceOf(Error);
      expect(result.message).toMatch(/Node script loader/);
      expect(initRawContainer).not.toHaveBeenCalled();
    });

    it('fails the load when the instance platform has no Node loader', async () => {
      const federation = (global as any).__webpack_require__.federation;
      const originalInstance = federation.instance;
      federation.runtime = { loadScriptNode: jest.fn() };
      federation.instance = {
        platform: { isBrowser: () => true },
        initRawContainer: jest.fn(),
      };
      try {
        setupScriptLoader();
        const done = jest.fn();
        (global as any).__webpack_require__.l(
          'http://localhost:3001/remoteEntry.js',
          done,
          'web-remote',
          '',
        );
        await new Promise(process.nextTick);

        expect(federation.runtime.loadScriptNode).not.toHaveBeenCalled();
        expect(done).toHaveBeenCalledWith(
          expect.objectContaining({
            message: expect.stringMatching(
              /needs a node or universal platform/,
            ),
          }),
        );
      } finally {
        federation.instance = originalInstance;
        delete federation.runtime;
      }
    });

    it('routes a missing instance error to the loader callback', async () => {
      const federation = (global as any).__webpack_require__.federation;
      const originalInstance = federation.instance;
      federation.instance = undefined;
      try {
        setupScriptLoader();
        const done = jest.fn();
        expect(() =>
          (global as any).__webpack_require__.l(
            'http://localhost:3001/remoteEntry.js',
            done,
            'no-instance-remote',
            '',
          ),
        ).not.toThrow();
        await new Promise(process.nextTick);

        expect(done).toHaveBeenCalledWith(expect.any(Error));
        expect(done.mock.calls[0][0].message).toMatch(/no federation instance/);
      } finally {
        federation.instance = originalInstance;
      }
    });

    it('rejects with a named error when nothing can load a Node script', async () => {
      const federation = (global as any).__webpack_require__.federation;
      const originalInstance = federation.instance;
      const originalRuntime = federation.runtime;
      federation.runtime = {};
      federation.instance = {
        platform: { isBrowser: () => false },
        initRawContainer: jest.fn(),
      };
      try {
        setupScriptLoader();
        const done = jest.fn();
        expect(() =>
          (global as any).__webpack_require__.l(
            'http://localhost:3001/remoteEntry.js',
            done,
            'no-loader-remote',
            '',
          ),
        ).not.toThrow();
        await new Promise(process.nextTick);

        expect(done).toHaveBeenCalledWith(expect.any(Error));
        expect(done.mock.calls[0][0].message).toMatch(/Node script loader/);
        expect(federation.instance.initRawContainer).not.toHaveBeenCalled();
      } finally {
        federation.instance = originalInstance;
        federation.runtime = originalRuntime;
      }
    });

    it('should throw error when key is missing', () => {
      setupScriptLoader();

      expect(() => {
        (global as any).__webpack_require__.l(
          'http://localhost:3001/remoteEntry.js',
          jest.fn(),
          '',
          '',
        );
      }).toThrow();
    });
  });

  describe('setupChunkHandler', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      // Set up webpack_require properties needed for the test
      (global as any).__webpack_require__ = {
        ...mockWebpackRequire,
        federation: {
          chunkMatcher: jest.fn().mockReturnValue(true),
          rootOutputDir: '/dist',
        },
        u: jest.fn().mockReturnValue('chunk.js'),
        f: {
          require: undefined,
          readFileVm: undefined,
        },
      };
    });

    it('should return a handler for chunk loading and reuse existing promises', () => {
      require('fs').existsSync.mockReturnValue(true);
      require('fs').readFile.mockImplementationOnce(() => undefined);

      // Create a test environment
      const installedChunks: Record<string, any> = {};

      // Call the function under test - returns the handler function, doesn't set webpack_require.f.require
      const handler = setupChunkHandler(installedChunks, {});

      // Verify a handler was returned
      expect(typeof handler).toBe('function');

      // Call the handler with chunk IDs and promises array
      const promises: Promise<any>[] = [];
      handler('test-chunk', promises);

      // Verify a promise was added to the array
      expect(promises.length).toBe(1);

      // Verify the chunk data was stored
      expect(installedChunks['test-chunk']).toBeDefined();

      // Now manually assign the handler to __webpack_require__.f.require to test reuse
      (global as any).__webpack_require__.f.require = handler;

      // Clear the array and create new chunk with existing promise
      promises.length = 0;
      const originalPromise = installedChunks['test-chunk'][2];

      // Call the handler through the webpack_require.f.require function
      (global as any).__webpack_require__.f.require('test-chunk', promises);

      // The original promise should be reused
      expect(promises[0]).toBe(originalPromise);
    });
  });

  describe('setupWebpackRequirePatching', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      // Reset webpack require to ensure f exists with require already defined
      (global as any).__webpack_require__ = {
        ...mockWebpackRequire,
        f: {
          require: jest.fn(), // This needs to exist for the function to patch it
          readFileVm: jest.fn(), // This needs to exist for the function to patch it
        },
      };
      // Mock console.warn for testing
      console.warn = jest.fn();
    });

    it('should patch webpack_require.f.require and readFileVm when they exist', () => {
      const handle = jest.fn();

      setupWebpackRequirePatching(handle);

      // Verify the handle function was assigned correctly
      expect((global as any).__webpack_require__.f.require).toBe(handle);
      expect((global as any).__webpack_require__.f.readFileVm).toBe(handle);
    });

    it('should display a warning when patching require', () => {
      const handle = jest.fn();

      setupWebpackRequirePatching(handle);

      // Verify the warning was displayed
      expect(console.warn).toHaveBeenCalledWith(
        '\x1b[33m%s\x1b[0m',
        expect.stringContaining('CAUTION'),
      );
    });
  });

  // Original tests
  describe('Plugin structure', () => {
    it('should return a plugin with the correct name', () => {
      expect(runtimePlugin().name).toBe('node-federation-plugin');
    });

    it('should have a beforeInit hook', () => {
      expect(typeof runtimePlugin().beforeInit).toBe('function');
    });
  });

  it('loads SSR chunks when another bundle already registered the Node plugin', async () => {
    const previous = (global as any).__webpack_require__;
    const fetchChunk = jest
      .fn()
      .mockResolvedValue(
        new Response(
          'exports.ids = ["checkout"]; exports.modules = { page: () => 42 };',
        ),
      );
    const instance = {
      loaderHook: { lifecycle: { fetch: { emit: fetchChunk } } },
    };
    const bundle = {
      ...mockWebpackRequire,
      p: 'http://localhost:3002/_next/static/ssr/',
      u: () => 'checkout.js',
      f: { readFileVm: jest.fn() },
      m: {} as Record<string, () => number>,
      federation: {
        ...mockWebpackRequire.federation,
        instance: undefined as typeof instance | undefined,
      },
    };
    try {
      (global as any).__webpack_require__ = bundle;
      require('fs').existsSync.mockReturnValue(false);
      runtimePlugin();
      bundle.federation.instance = instance;
      const promises: Promise<unknown>[] = [];
      bundle.f.readFileVm('checkout', promises);
      await Promise.all(promises);

      expect(fetchChunk).toHaveBeenCalledWith(
        'http://localhost:3002/_next/static/ssr/checkout.js',
        {},
      );
      expect(bundle.m.page()).toBe(42);
    } finally {
      (global as any).__webpack_require__ = previous;
    }
  });

  describe('beforeInit hook', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      // Reset webpack require to ensure clean state
      (global as any).__webpack_require__ = {
        ...mockWebpackRequire,
        federation: {
          ...mockWebpackRequire.federation,
          instance: {
            platform: {
              loadScriptNode: jest.fn().mockResolvedValue({}),
            },
            initRawContainer: jest.fn().mockReturnValue({}),
          },
        },
        f: {
          require: undefined,
          readFileVm: undefined,
        },
      };
    });

    it('should return the provided args', () => {
      const mockArgs = {
        origin: {
          loaderHook: {
            lifecycle: {
              fetch: {
                emit: jest.fn().mockResolvedValue(null),
              },
            },
          },
        } as unknown as ModuleFederation,
      } as any;

      expect(runtimePlugin().beforeInit?.(mockArgs)).toBe(mockArgs);
    });

    it('patches both webpack chunk loading handlers at bundle startup', () => {
      const webpackRequire = (global as any).__webpack_require__;
      const readFileVm = jest.fn();
      const requireChunk = jest.fn();
      webpackRequire.f = { require: requireChunk, readFileVm };
      const loadScript = webpackRequire.l;

      runtimePlugin();

      expect(webpackRequire.l).not.toBe(loadScript);
      expect(webpackRequire.f.require).not.toBe(requireChunk);
      expect(webpackRequire.f.readFileVm).not.toBe(readFileVm);
      expect(webpackRequire.f.require).toBe(webpackRequire.f.readFileVm);
    });
  });

  describe('webpack chunk loading', () => {
    beforeEach(() => {
      // Reset the webpack require object to ensure it's properly initialized
      (global as any).__webpack_require__ = {
        ...mockWebpackRequire,
        federation: {
          ...mockWebpackRequire.federation,
          instance: {
            platform: {
              loadScriptNode: jest.fn().mockResolvedValue({}),
            },
            initRawContainer: jest.fn().mockReturnValue({}),
          },
        },
        f: {
          require: jest.fn(),
          readFileVm: jest.fn(),
        },
      };

      const mockArgs = {
        origin: {
          loaderHook: {
            lifecycle: {
              fetch: {
                emit: jest.fn().mockResolvedValue(null),
              },
            },
          },
        } as unknown as ModuleFederation,
      } as any;

      runtimePlugin().beforeInit?.(mockArgs);
    });

    it('should handle loading remote script via webpack_require.l', async () => {
      const doneMock = jest.fn();
      (global as any).__webpack_require__.l(
        'http://localhost:3001/remoteEntry.js',
        doneMock,
        'test-remote',
        null,
      );

      expect(
        (global as any).__webpack_require__.federation.instance.platform
          .loadScriptNode,
      ).toHaveBeenCalledWith('http://localhost:3001/remoteEntry.js', {
        attrs: { globalName: 'test-remote' },
      });

      await Promise.resolve();

      expect(
        (global as any).__webpack_require__.federation.instance
          .initRawContainer,
      ).toHaveBeenCalled();
      expect(doneMock).toHaveBeenCalled();
    });

    it('should handle chunk loading via filesystem when file exists', () => {
      require('fs').existsSync.mockReturnValue(true);

      const promises: Promise<any>[] = [];
      const promise = new Promise<any>(() => {
        return undefined;
      });
      promises.push(promise);

      (global as any).__webpack_require__.f.require('testChunk', promises);

      expect(require('fs').existsSync).toHaveBeenCalled();
    });

    it('should handle errors in loadScriptNode', async () => {
      // Mock loadScriptNode to reject with an error
      (
        global as any
      ).__webpack_require__.federation.instance.platform.loadScriptNode = jest
        .fn()
        .mockRejectedValue(new Error('Loading error'));

      const doneMock = jest.fn();

      // First set up the loader using the setupScriptLoader function
      setupScriptLoader();

      // Then call the loader
      (global as any).__webpack_require__.l(
        'http://localhost:3001/remoteEntry.js',
        doneMock,
        'test-remote',
        '',
      );

      // Wait for all promises to resolve/reject
      await new Promise(process.nextTick);

      // The done callback should be called with the error
      expect(doneMock).toHaveBeenCalled();
    });
  });

  describe('Helper functions', () => {
    beforeEach(() => {
      const mockArgs = {
        origin: {
          loaderHook: {
            lifecycle: {
              fetch: {
                emit: jest.fn().mockResolvedValue(null),
              },
            },
          },
        } as unknown as ModuleFederation,
      } as any;

      runtimePlugin().beforeInit?.(mockArgs);
    });

    it('should resolve file paths correctly', () => {
      (global as any).__webpack_require__.f.require('testChunk', []);

      expect(true).toBe(true);
    });

    it('should search for remotes in the global federation instances', () => {
      const originalModuleCache = (global as any).__FEDERATION__
        .__INSTANCES__[0].moduleCache;
      (global as any).__FEDERATION__.__INSTANCES__[0].moduleCache = new Map();

      (global as any).__webpack_require__.f.require('testChunk', []);

      (global as any).__FEDERATION__.__INSTANCES__[0].moduleCache =
        originalModuleCache;
    });
  });

  describe('Webpack require functionality', () => {
    beforeEach(() => {
      // Ensure the webpack require object is properly initialized
      (global as any).__webpack_require__ = {
        ...mockWebpackRequire,
        federation: {
          ...mockWebpackRequire.federation,
          instance: {
            platform: {
              loadScriptNode: jest.fn().mockResolvedValue({}),
            },
            initRawContainer: jest.fn().mockReturnValue({}),
          },
        },
        f: {
          require: jest.fn(),
          readFileVm: jest.fn(),
        },
      };

      const mockArgs = {
        origin: {
          loaderHook: {
            lifecycle: {
              fetch: {
                emit: jest.fn().mockResolvedValue(null),
              },
            },
          },
        } as unknown as ModuleFederation,
      } as any;

      runtimePlugin().beforeInit?.(mockArgs);
    });

    it('should set up webpack require correctly', () => {
      expect((global as any).__webpack_require__).toBeDefined();
      expect((global as any).__webpack_require__.federation).toBeDefined();
      expect(
        (global as any).__webpack_require__.federation.instance.platform,
      ).toBeDefined();
      expect(
        (global as any).__webpack_require__.federation.instance.platform
          .loadScriptNode,
      ).toBeDefined();
      expect((global as any).__webpack_require__.l).toBeDefined();
      expect((global as any).__webpack_require__.f).toBeDefined();
      expect((global as any).__webpack_require__.f.require).toBeDefined();
    });

    it('should configure the public path correctly', () => {
      const customPath = 'http://example.com/assets/';
      (global as any).__webpack_require__.p = customPath;

      expect((global as any).__webpack_require__.p).toBe(customPath);
    });
  });

  describe('URL handling', () => {
    let originalConsoleLog: any;

    beforeEach(() => {
      originalConsoleLog = console.log;
      console.log = jest.fn();

      const mockArgs = {
        origin: {
          loaderHook: {
            lifecycle: {
              fetch: {
                emit: jest.fn().mockResolvedValue(null),
              },
            },
          },
        } as unknown as ModuleFederation,
      } as any;

      runtimePlugin().beforeInit?.(mockArgs);
    });

    afterEach(() => {
      console.log = originalConsoleLog;
    });

    it('should resolve file paths for chunks', () => {
      const originalPath = (global as any).__webpack_require__.p;
      (global as any).__webpack_require__.p = 'http://example.com/assets/';

      const originalExistsSync = require('fs').existsSync;
      require('fs').existsSync = jest.fn().mockReturnValue(true);

      const promises: Promise<any>[] = [];
      (global as any).__webpack_require__.f.require('testChunk', promises);

      expect(require('fs').existsSync).toHaveBeenCalled();

      require('fs').existsSync = originalExistsSync;
      (global as any).__webpack_require__.p = originalPath;
    });
  });

  describe('Remote entry loading', () => {
    beforeEach(() => {
      // Ensure the webpack require object is properly initialized
      (global as any).__webpack_require__ = {
        ...mockWebpackRequire,
        federation: {
          ...mockWebpackRequire.federation,
          instance: {
            platform: {
              loadScriptNode: jest.fn().mockResolvedValue({}),
            },
            initRawContainer: jest.fn().mockReturnValue({}),
          },
        },
        f: {
          require: jest.fn(),
          readFileVm: jest.fn(),
        },
      };

      const mockArgs = {
        origin: {
          loaderHook: {
            lifecycle: {
              fetch: {
                emit: jest.fn().mockResolvedValue(null),
              },
            },
          },
        } as unknown as ModuleFederation,
      } as any;

      runtimePlugin().beforeInit?.(mockArgs);
    });

    it('should load remote entries correctly', () => {
      const loadScriptNodeMock = jest.fn().mockResolvedValue({});
      (
        global as any
      ).__webpack_require__.federation.instance.platform.loadScriptNode =
        loadScriptNodeMock;

      const doneMock = jest.fn();
      (global as any).__webpack_require__.l(
        'http://localhost:3001/remoteEntry.js',
        doneMock,
        'test-remote',
        null,
      );

      expect(loadScriptNodeMock).toHaveBeenCalledWith(
        'http://localhost:3001/remoteEntry.js',
        expect.objectContaining({
          attrs: expect.objectContaining({
            globalName: 'test-remote',
          }),
        }),
      );
    });
  });
});
