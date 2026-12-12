import { readFileSync } from 'node:fs';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, rs } from '@rstest/core';
import ts from 'typescript';
import { getRemoteHMRSetupModule } from '../../src/plugin/generators';
import { NativeURL, UnavailableURL } from '../fixtures/native-url';

function transpile(source: string) {
  return ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2021,
    },
  }).outputText;
}

const source = transpile(getRemoteHMRSetupModule());
const parserPath = path.resolve('src/modules/parseHmrUrl.ts');
const parserSource = transpile(readFileSync(parserPath, 'utf8'));

function loadRemoteHmr(
  entry: string,
  URL: typeof NativeURL | typeof UnavailableURL,
) {
  const nativeSetup = rs.fn();
  const module = { exports: {} as { setup: () => void } };
  const parser = { exports: {} };
  runInNewContext(parserSource, {
    URL,
    module: parser,
    exports: parser.exports,
  });
  const context: Record<string, unknown> = {
    URL,
    __METRO_GLOBAL_PREFIX__: 'remote',
    __FEDERATION__: { __NATIVE__: { remote: { origin: entry } } },
    module,
    exports: module.exports,
    require(request: string) {
      if (path.normalize(request) === parserPath) {
        return parser.exports;
      }
      if (request === 'react-native/Libraries/Utilities/HMRClient') {
        return { default: { setup: nativeSetup } };
      }
      if (request === 'react-native') {
        return { Platform: { OS: 'ios' } };
      }
      throw new Error(`Unexpected dependency: ${request}`);
    },
  };
  context.globalThis = context;
  runInNewContext(source, context);
  return { setup: module.exports.setup, nativeSetup };
}

describe.each([
  { name: 'React Native URL', URL: NativeURL },
  { name: 'no global URL', URL: UnavailableURL },
])('remote HMR setup with $name', ({ URL }) => {
  it.each([
    {
      entry: 'http://localhost:8082/remote.bundle?platform=ios&dev=true',
      scheme: 'http',
      host: 'localhost',
      port: '8082',
      bundle: 'remote.bundle?platform=ios&dev=true',
    },
    {
      entry: 'https://remote.example/nested/remote.bundle?platform=ios',
      scheme: 'https',
      host: 'remote.example',
      port: '',
      bundle: 'nested/remote.bundle?platform=ios',
    },
    {
      entry: 'https://remote.example:443/remote.bundle',
      scheme: 'https',
      host: 'remote.example',
      port: '',
      bundle: 'remote.bundle',
    },
    {
      entry: 'http://remote.example/remote.bundle',
      scheme: 'http',
      host: 'remote.example',
      port: '',
      bundle: 'remote.bundle',
    },
    {
      entry: 'http://[::1]:8082/remote.bundle?platform=ios',
      scheme: 'http',
      host: '[::1]',
      port: '8082',
      bundle: 'remote.bundle?platform=ios',
    },
    {
      entry: 'https://[::1]/remote.bundle?platform=ios',
      scheme: 'https',
      host: '[::1]',
      port: '',
      bundle: 'remote.bundle?platform=ios',
    },
    {
      entry:
        'HTTPS://REMOTE.EXAMPLE:00443/nested//%2Fremote.bundle?token=a%2Bb&platform=ios#ignored',
      scheme: 'https',
      host: 'remote.example',
      port: '',
      bundle: 'nested//%2Fremote.bundle?token=a%2Bb&platform=ios',
    },
    {
      entry: 'http://[2001:DB8::1]:08082/remote.bundle',
      scheme: 'http',
      host: '[2001:db8::1]',
      port: '8082',
      bundle: 'remote.bundle',
    },
  ])(
    'passes a valid native setup for $entry',
    ({ entry, scheme, host, port, bundle }) => {
      const { setup, nativeSetup } = loadRemoteHmr(entry, URL);

      setup();

      expect(nativeSetup).toHaveBeenCalledTimes(1);
      expect(nativeSetup).toHaveBeenCalledWith(
        'ios',
        bundle,
        host,
        port,
        true,
        scheme,
      );
    },
  );

  it.each([
    'not a URL',
    'file:///remote.bundle',
    'ftp://remote/remote.bundle',
    'http:///remote.bundle',
    'http://[::1/remote.bundle',
    'http://::1/remote.bundle',
    'http://localhost:invalid/remote.bundle',
    'http://localhost:65536/remote.bundle',
    'http://local host/remote.bundle',
    'http://remote\\@localhost/remote.bundle',
    'http://user@/remote.bundle',
  ])('rejects an unsupported development entry: %s', (entry) => {
    const { setup, nativeSetup } = loadRemoteHmr(entry, URL);

    expect(setup).toThrow();
    expect(nativeSetup).not.toHaveBeenCalled();
  });
});
