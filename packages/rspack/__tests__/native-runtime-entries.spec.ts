import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { resolveRspackRuntimeImplementation } from '../src/ModuleFederationPlugin';

jest.setTimeout(120_000);

const HARNESS = path.join(__dirname, 'composed-fixture/harness.mjs');
const localRequire = createRequire(__filename);
const implementation = resolveRspackRuntimeImplementation();
const paths = { paths: [implementation] };
const aliasCompiler = process.env.MF_RSPACK_ESM_CORE;
const shared = {
  'shared-lib': { singleton: true, requiredVersion: '^1.0.0' },
};
const bundlerRuntime = '@module-federation/webpack-bundler-runtime';
const fullRoot =
  /\/(?:runtime|runtime-core|webpack-bundler-runtime)\/dist\/index\.(?:js|cjs)$/;

async function compileAndRun({
  rspackCore,
  fullMode,
  bundlerAlias,
  publicRoot = Boolean(fullMode || bundlerAlias),
}: {
  rspackCore?: string;
  publicRoot?: boolean;
  fullMode?: 'explicit' | 'fallback';
  bundlerAlias?: 'exact' | 'prefix';
} = {}) {
  const full = Boolean(fullMode || bundlerAlias);
  const selectedExperiments =
    fullMode === 'explicit' ? { composedRuntime: false } : {};
  const alias = bundlerAlias && {
    [bundlerAlias === 'exact' ? bundlerRuntime + '$' : bundlerRuntime]:
      localRequire.resolve(bundlerRuntime + '/bundler', paths),
  };
  const expectedWarnings =
    fullMode === 'fallback'
      ? [expect.stringContaining('uses the full federation runtime')]
      : bundlerAlias && !fullMode
        ? [expect.stringContaining('is aliased by resolve.alias')]
        : [];
  const outRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-native-bridge-'));
  const server = http.createServer((request, response) => {
    const filename = path.join(
      outRoot,
      new URL(request.url!, 'http://localhost').pathname,
    );
    if (!filename.startsWith(outRoot + path.sep) || !fs.existsSync(filename)) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { 'content-type': 'text/javascript' });
    fs.createReadStream(filename).pipe(response);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = server.address() as { port: number };
    const { stdout } = await promisify(execFile)(
      process.execPath,
      [
        HARNESS,
        JSON.stringify({
          outRoot,
          rspackCore,
          builds: [
            {
              out: 'remote',
              target: 'node',
              alias,
              noVirtualModules: fullMode === 'fallback',
              singleChunk: true,
              mf: {
                name: 'remoteApp',
                filename: 'remoteEntry.js',
                library: { type: 'commonjs-module', name: 'remoteApp' },
                exposes: { './Button': './remote/Button.js' },
                shared,
                experiments: selectedExperiments,
              },
            },
            {
              out: 'host',
              target: 'node',
              alias,
              noVirtualModules: fullMode === 'fallback',
              hostEntry: bundlerAlias ? './host/aliased.js' : undefined,
              publicInstance: !publicRoot,
              publicRoot,
              mf: {
                name: 'host',
                remotes: {
                  remoteApp:
                    'remoteApp@http://127.0.0.1:' +
                    port +
                    '/remote/remoteEntry.js',
                },
                shared,
                experiments: selectedExperiments,
              },
            },
          ],
        }),
      ],
      { maxBuffer: 1 << 26 },
    );
    const line = stdout.split('\n').find((item) => item.startsWith('RESULT '));
    expect(line).toBeDefined();
    const builds = JSON.parse(line!.slice('RESULT '.length));
    for (const [index, build] of builds.entries()) {
      expect(build.errors).toEqual([]);
      expect(build.warnings).toEqual(expectedWarnings);
      const fullRoots = build.modules.filter((filename: string) =>
        fullRoot.test(filename),
      );
      if (full || (publicRoot && index === 1)) {
        expect(fullRoots.length).toBeGreaterThan(0);
      } else {
        expect(fullRoots).toEqual([]);
      }
    }
    const execution = await promisify(execFile)(process.execPath, [
      '-e',
      'require(process.argv[1]).default.then((value) => console.log(JSON.stringify(value)))',
      path.join(outRoot, 'host/main.js'),
    ]);
    const value = JSON.parse(execution.stdout);
    expect(value.button).toBe(
      'Button from remoteApp, shared-lib#' + value.hostToken,
    );
    expect(value.evaluations).toBe(1);
    expect(value.instanceIdentity).toBe(true);
    if (bundlerAlias) {
      expect(value).toMatchObject({
        esmRuntimeIdentity: true,
        commonjsOptionsIdentity: true,
      });
      for (const build of builds) {
        expect(build.modules).not.toContain(
          localRequire.resolve(bundlerRuntime, paths).split(path.sep).join('/'),
        );
      }
    }
    if (publicRoot) {
      expect(value.exports).toEqual(value.namedExports);
      expect(value.exports).toEqual(
        expect.arrayContaining([
          'ModuleFederation',
          'createInstance',
          'getInstance',
          'init',
          'loadRemote',
          'loadShare',
          'loadShareSync',
          'preloadRemote',
          'registerRemotes',
          'registerShared',
        ]),
      );
      expect(value.apiIdentity).toBe(true);
      expect(value.namespaceIdentity).toBe(true);
      if (full) expect(value.generatedFullApiIdentity).toBe(true);
    }
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
    fs.rmSync(outRoot, { recursive: true, force: true });
  }
}

it('shares the composed instance with the public instance API', () =>
  compileAndRun());

it('preserves default and named runtime imports with composition', () =>
  compileAndRun({ publicRoot: true }));

it.each(['explicit', 'fallback'] as const)(
  'shares the full runtime instance with public APIs in %s mode',
  (fullMode) => compileAndRun({ fullMode }),
);

// Point MF_RSPACK_ESM_CORE at an @rspack/core build with Rspack #17001.
(aliasCompiler ? describe : describe.skip)('native alias support', () => {
  const rspackCore = aliasCompiler;
  beforeAll(() => {
    expect(path.isAbsolute(rspackCore!)).toBe(true);
  });

  it('composes without an alias and shares the public instance', () =>
    compileAndRun({ rspackCore }));

  it('preserves default and named imports without an alias', () =>
    compileAndRun({ rspackCore, publicRoot: true }));

  it('preserves full runtime identity when composition is disabled', () =>
    compileAndRun({ rspackCore, fullMode: 'explicit' }));

  it('uses the exact ESM alias when falling back to the full runtime', () =>
    compileAndRun({ rspackCore, bundlerAlias: 'exact' }));

  it('uses the prefix ESM alias when composition is disabled', () =>
    compileAndRun({
      rspackCore,
      fullMode: 'explicit',
      bundlerAlias: 'prefix',
    }));
});
