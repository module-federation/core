import { readFileSync } from 'node:fs';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, rs } from '@rstest/core';
import ts from 'typescript';
import { NativeURL, UnavailableURL } from '../fixtures/native-url';

type NativeHMRClient = {
  setup: (
    platform: string,
    bundleEntry: string,
    host: string,
    port: number | string,
    isEnabled: boolean,
    scheme?: string,
  ) => void;
  registerBundle: (requestUrl: string) => void;
};

function transpile(file: string) {
  return ts.transpileModule(readFileSync(path.resolve(file), 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2021,
    },
  }).outputText;
}

const source = transpile('src/modules/HMRClient.ts');
const parserSource = transpile('src/modules/parseHmrUrl.ts');

function loadHmrClient(URL: typeof NativeURL | typeof UnavailableURL) {
  const nativeSetup = rs.fn<NativeHMRClient['setup']>();
  const nativeRegisterBundle = rs.fn<NativeHMRClient['registerBundle']>();
  const nativeClient = {
    setup: nativeSetup,
    registerBundle: nativeRegisterBundle,
  };
  const module = { exports: {} as { default: NativeHMRClient } };
  const parser = { exports: {} };
  runInNewContext(parserSource, {
    URL,
    module: parser,
    exports: parser.exports,
  });
  runInNewContext(source, {
    URL,
    module,
    exports: module.exports,
    require(request: string) {
      if (request === './parseHmrUrl') {
        return parser.exports;
      }
      if (request !== 'react-native/Libraries/Utilities/HMRClient') {
        throw new Error(`Unexpected dependency: ${request}`);
      }
      return { __esModule: true, default: nativeClient };
    },
  });
  return { client: module.exports.default, nativeSetup, nativeRegisterBundle };
}

describe.each([
  { name: 'React Native URL', URL: NativeURL },
  { name: 'no global URL', URL: UnavailableURL },
])('HMR client origin routing with $name', ({ URL }) => {
  it('preserves setup and forwards bundles from that development server', () => {
    const { client, nativeSetup, nativeRegisterBundle } = loadHmrClient(URL);
    client.setup('ios', 'index.bundle', 'localhost', 3000, true, 'http');
    const entry = 'http://localhost:3000/lazy.bundle?platform=ios';

    client.registerBundle(entry);

    expect(nativeSetup).toHaveBeenCalledWith(
      'ios',
      'index.bundle',
      'localhost',
      3000,
      true,
      'http',
    );
    expect(nativeRegisterBundle).toHaveBeenCalledTimes(1);
    expect(nativeRegisterBundle).toHaveBeenCalledWith(entry);
  });

  it.each([
    'http://localhost:30001/remote.bundle',
    'http://remote:8082/http://localhost:3000/remote.bundle',
    'http://remote:8082/remote.bundle?origin=http://localhost:3000',
    'https://localhost:3000/remote.bundle',
    'http://localhost:3000@remote.example/remote.bundle',
    'http://remote\\@localhost:3000/remote.bundle',
    'ftp://localhost:3000/remote.bundle',
  ])('does not register a foreign bundle: %s', (entry) => {
    const { client, nativeRegisterBundle } = loadHmrClient(URL);
    client.setup('ios', 'index.bundle', 'localhost', 3000, true);

    client.registerBundle(entry);

    expect(nativeRegisterBundle).not.toHaveBeenCalled();
  });

  it.each([
    {
      host: 'localhost',
      port: 80,
      scheme: 'http',
      entry: 'http://localhost/lazy.bundle',
    },
    {
      host: 'remote.example',
      port: 443,
      scheme: 'https',
      entry: 'https://REMOTE.EXAMPLE/lazy.bundle',
    },
    {
      host: '[::1]',
      port: '',
      scheme: 'https',
      entry: 'https://[::1]:443/lazy.bundle',
    },
    {
      host: '[2001:db8::1]',
      port: 8082,
      scheme: 'http',
      entry: 'HTTP://[2001:DB8::1]:08082/lazy.bundle',
    },
    {
      host: 'localhost',
      port: 3000,
      scheme: 'http',
      entry: 'http://user:password@localhost:3000/lazy.bundle',
    },
  ])('normalizes the origin of $entry', ({ host, port, scheme, entry }) => {
    const { client, nativeRegisterBundle } = loadHmrClient(URL);
    client.setup('ios', 'index.bundle', host, port, true, scheme);

    client.registerBundle(entry);

    expect(nativeRegisterBundle).toHaveBeenCalledTimes(1);
    expect(nativeRegisterBundle).toHaveBeenCalledWith(entry);
  });

  it('ignores malformed and relative URLs without failing HMR', () => {
    const { client, nativeRegisterBundle } = loadHmrClient(URL);
    client.setup('ios', 'index.bundle', 'localhost', 3000, true);

    expect(() => client.registerBundle('not a URL')).not.toThrow();
    expect(() => client.registerBundle('/lazy.bundle')).not.toThrow();
    expect(nativeRegisterBundle).not.toHaveBeenCalled();
  });
});
