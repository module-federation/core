import { getResourceUrl } from '../src/utils';
import { ModuleInfo } from '../src/types';
import * as env from '../src/env';

jest.mock('../src/env', () => {
  const mock = {
    isBrowserEnvValue: false,
    isBrowserEnv: jest.fn(() => mock.isBrowserEnvValue),
    isReactNativeEnv: jest.fn(),
  };
  return mock;
});

const mockedEnv = env as unknown as {
  isBrowserEnvValue: boolean;
  isBrowserEnv: jest.Mock;
  isReactNativeEnv: jest.Mock;
};

describe('getResourceUrl', () => {
  let module: ModuleInfo;
  let sourceUrl: string;

  beforeEach(() => {
    sourceUrl = 'test.js';
    mockedEnv.isBrowserEnvValue = false;
    mockedEnv.isBrowserEnv.mockClear();
    mockedEnv.isReactNativeEnv.mockReset();
  });

  test('should return url with getPublicPath', () => {
    const getPublicPath = 'return "https://example.com/"';
    module = { getPublicPath } as ModuleInfo;
    const result = getResourceUrl(module, sourceUrl);
    expect(result).toBe('https://example.com/test.js');
  });

  test('should handle getPublicPath starting with function', () => {
    const getPublicPath = 'function() { return "https://test.com/" }';
    module = { getPublicPath } as ModuleInfo;
    const result = getResourceUrl(module, sourceUrl);
    expect(result).toBe('https://test.com/test.js');
  });

  test('should return url with publicPath in browser or RN env', () => {
    const publicPath = 'https://public.com/';
    module = { publicPath } as ModuleInfo;
    mockedEnv.isBrowserEnvValue = true;
    const result = getResourceUrl(module, sourceUrl);
    expect(result).toBe('https://public.com/test.js');
  });

  test('should return url with ssrPublicPath', () => {
    const publicPath = 'https://public.com/';
    const ssrPublicPath = 'https://ssr.com/';
    module = { publicPath, ssrPublicPath } as ModuleInfo;
    mockedEnv.isBrowserEnvValue = false;
    mockedEnv.isReactNativeEnv.mockReturnValue(false);
    const result = getResourceUrl(module, sourceUrl);
    expect(result).toBe('https://ssr.com/test.js');
  });

  test('should fallback to publicPath when ssrPublicPath is undefined', () => {
    const publicPath = 'https://public.com/';
    module = { publicPath, ssrPublicPath: undefined } as ModuleInfo;
    mockedEnv.isBrowserEnv.mockReturnValue(false);
    mockedEnv.isReactNativeEnv.mockReturnValue(false);
    const result = getResourceUrl(module, sourceUrl);
    expect(result).toBe('https://public.com/test.js');
  });

  test('should log warning and return empty string when no public path info', () => {
    module = {} as ModuleInfo;
    const consoleWarnSpy = jest.spyOn(console, 'warn');
    const result = getResourceUrl(module, sourceUrl);
    expect(consoleWarnSpy).toHaveBeenCalledWith(
      'Cannot get resource URL. If in debug mode, please ignore.',
      module,
      sourceUrl,
    );
    expect(result).toBe('');
    consoleWarnSpy.mockRestore();
  });

  test('should return absolute sourceUrl directly even without publicPath or getPublicPath', () => {
    module = {} as ModuleInfo;
    expect(
      getResourceUrl(module, 'https://cdn.example.com/app/remoteEntry.js'),
    ).toBe('https://cdn.example.com/app/remoteEntry.js');
    expect(
      getResourceUrl(module, 'http://cdn.example.com/app/remoteEntry.js'),
    ).toBe('http://cdn.example.com/app/remoteEntry.js');
    expect(getResourceUrl(module, '//cdn.example.com/app/remoteEntry.js')).toBe(
      '//cdn.example.com/app/remoteEntry.js',
    );
    expect(
      getResourceUrl(
        { publicPath: 'https://other.example.com/' } as ModuleInfo,
        'https://cdn.example.com/app/remoteEntry.js',
      ),
    ).toBe('https://cdn.example.com/app/remoteEntry.js');
  });

  test('should infer publicPath from absolute remoteEntry, ssrRemoteEntry, or version when publicPath is omitted', () => {
    mockedEnv.isBrowserEnvValue = true;
    expect(
      getResourceUrl(
        {
          remoteEntry: 'https://cdn.example.com/app/v1/remoteEntry.js',
        } as ModuleInfo,
        'static/js/chunk.js',
      ),
    ).toBe('https://cdn.example.com/app/v1/static/js/chunk.js');

    expect(
      getResourceUrl(
        {
          version: 'https://cdn.example.com/app/v2/mf-manifest.json',
        } as ModuleInfo,
        'static/css/app.css',
      ),
    ).toBe('https://cdn.example.com/app/v2/static/css/app.css');

    mockedEnv.isBrowserEnvValue = false;
    mockedEnv.isReactNativeEnv.mockReturnValue(false);
    expect(
      getResourceUrl(
        {
          remoteEntry: 'https://cdn.example.com/app/client/remoteEntry.js',
          ssrRemoteEntry: 'https://internal.example.com/app/ssr/remoteEntry.js',
        } as ModuleInfo,
        'chunks/page.js',
      ),
    ).toBe('https://internal.example.com/app/ssr/chunks/page.js');
  });

  test('should handle publicPath auto and empty string without producing broken autochunk.js URLs while preserving legacy empty publicPath', () => {
    mockedEnv.isBrowserEnvValue = true;
    // publicPath: 'auto' + absolute remoteEntry -> infer prefix
    expect(
      getResourceUrl(
        {
          publicPath: 'auto',
          remoteEntry: 'https://cdn.example.com/app/v1/remoteEntry.js',
        } as ModuleInfo,
        'chunk.js',
      ),
    ).toBe('https://cdn.example.com/app/v1/chunk.js');

    // publicPath: 'auto' without absolute remoteEntry/version -> warn and return '' (never 'autochunk.js')
    const consoleWarnSpy = jest.spyOn(console, 'warn').mockImplementation();
    expect(
      getResourceUrl({ publicPath: 'auto' } as ModuleInfo, 'chunk.js'),
    ).toBe('');
    expect(consoleWarnSpy).toHaveBeenCalled();
    consoleWarnSpy.mockRestore();

    // Legacy explicit publicPath: '' without absolute remoteEntry/version -> unchanged relative concatenation
    expect(getResourceUrl({ publicPath: '' } as ModuleInfo, 'chunk.js')).toBe(
      'chunk.js',
    );

    // publicPath: '' with absolute remoteEntry -> infer prefix
    expect(
      getResourceUrl(
        {
          publicPath: '',
          remoteEntry: 'https://cdn.example.com/app/v2/remoteEntry.js',
        } as ModuleInfo,
        'chunk.js',
      ),
    ).toBe('https://cdn.example.com/app/v2/chunk.js');
  });
});
