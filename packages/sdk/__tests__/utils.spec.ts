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
  beforeEach(() => {
    mockedEnv.isBrowserEnvValue = false;
    mockedEnv.isBrowserEnv.mockClear();
    mockedEnv.isReactNativeEnv.mockReset();
    mockedEnv.isReactNativeEnv.mockReturnValue(false);
  });

  test.each<{
    label: string;
    isBrowser?: boolean;
    module: Partial<ModuleInfo>;
    sourceUrl: string;
    expected: string;
  }>([
    {
      label: 'getPublicPath return body',
      module: { getPublicPath: 'return "https://example.com/"' },
      sourceUrl: 'test.js',
      expected: 'https://example.com/test.js',
    },
    {
      label: 'getPublicPath function expression',
      module: { getPublicPath: 'function() { return "https://test.com/" }' },
      sourceUrl: 'test.js',
      expected: 'https://test.com/test.js',
    },
    {
      label: 'publicPath in browser env',
      isBrowser: true,
      module: { publicPath: 'https://public.com/' },
      sourceUrl: 'test.js',
      expected: 'https://public.com/test.js',
    },
    {
      label: 'ssrPublicPath in node env',
      module: {
        publicPath: 'https://public.com/',
        ssrPublicPath: 'https://ssr.com/',
      },
      sourceUrl: 'test.js',
      expected: 'https://ssr.com/test.js',
    },
    {
      label: 'fallback to publicPath when ssrPublicPath is undefined',
      module: { publicPath: 'https://public.com/', ssrPublicPath: undefined },
      sourceUrl: 'test.js',
      expected: 'https://public.com/test.js',
    },
    {
      label: 'absolute https sourceUrl bypasses empty module',
      module: {},
      sourceUrl: 'https://cdn.example.com/app/remoteEntry.js',
      expected: 'https://cdn.example.com/app/remoteEntry.js',
    },
    {
      label: 'absolute http sourceUrl bypasses empty module',
      module: {},
      sourceUrl: 'http://cdn.example.com/app/remoteEntry.js',
      expected: 'http://cdn.example.com/app/remoteEntry.js',
    },
    {
      label: 'protocol-relative sourceUrl bypasses publicPath',
      module: { publicPath: 'https://other.example.com/' },
      sourceUrl: '//cdn.example.com/app/remoteEntry.js',
      expected: '//cdn.example.com/app/remoteEntry.js',
    },
    {
      label:
        'infer from absolute remoteEntry in browser when publicPath omitted',
      isBrowser: true,
      module: {
        remoteEntry: 'https://cdn.example.com/app/v1/remoteEntry.js',
      },
      sourceUrl: 'static/js/chunk.js',
      expected: 'https://cdn.example.com/app/v1/static/js/chunk.js',
    },
    {
      label: 'infer from absolute version when publicPath omitted',
      isBrowser: true,
      module: {
        version: 'https://cdn.example.com/app/v2/mf-manifest.json',
      },
      sourceUrl: 'static/css/app.css',
      expected: 'https://cdn.example.com/app/v2/static/css/app.css',
    },
    {
      label: 'infer from absolute ssrRemoteEntry in node env',
      module: {
        remoteEntry: 'https://cdn.example.com/app/client/remoteEntry.js',
        ssrRemoteEntry: 'https://internal.example.com/app/ssr/remoteEntry.js',
      },
      sourceUrl: 'chunks/page.js',
      expected: 'https://internal.example.com/app/ssr/chunks/page.js',
    },
    {
      label: 'infer from auto publicPath with absolute remoteEntry',
      isBrowser: true,
      module: {
        publicPath: 'auto',
        remoteEntry: 'https://cdn.example.com/app/v1/remoteEntry.js',
      },
      sourceUrl: 'chunk.js',
      expected: 'https://cdn.example.com/app/v1/chunk.js',
    },
    {
      label: 'infer from empty publicPath with absolute remoteEntry',
      isBrowser: true,
      module: {
        publicPath: '',
        remoteEntry: 'https://cdn.example.com/app/v2/remoteEntry.js',
      },
      sourceUrl: 'chunk.js',
      expected: 'https://cdn.example.com/app/v2/chunk.js',
    },
    {
      label: 'preserve legacy auto probe without absolute base (flush-chunks)',
      isBrowser: true,
      module: { publicPath: 'auto' },
      sourceUrl: '',
      expected: 'auto',
    },
    {
      label: 'preserve legacy auto concatenation without absolute base',
      isBrowser: true,
      module: { publicPath: 'auto' },
      sourceUrl: 'chunk.js',
      expected: 'autochunk.js',
    },
    {
      label: 'preserve legacy empty publicPath without absolute base',
      isBrowser: true,
      module: { publicPath: '' },
      sourceUrl: 'chunk.js',
      expected: 'chunk.js',
    },
  ])('$label', ({ isBrowser = false, module, sourceUrl, expected }) => {
    mockedEnv.isBrowserEnvValue = isBrowser;
    expect(getResourceUrl(module as ModuleInfo, sourceUrl)).toBe(expected);
  });

  test('logs warning and returns empty string when no public path info exists', () => {
    const module = {} as ModuleInfo;
    const consoleWarnSpy = jest
      .spyOn(console, 'warn')
      .mockImplementation(() => {});
    expect(getResourceUrl(module, 'test.js')).toBe('');
    expect(consoleWarnSpy).toHaveBeenCalledWith(
      'Cannot get resource URL. If in debug mode, please ignore.',
      module,
      'test.js',
    );
    consoleWarnSpy.mockRestore();
  });
});
