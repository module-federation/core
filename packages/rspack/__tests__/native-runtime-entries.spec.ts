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
const nativeEsmCompiler = process.env.MF_RSPACK_ESM_CORE;
const shared = {
  'shared-lib': { singleton: true, requiredVersion: '^1.0.0' },
};
const experiments = {};
const fullRoot =
  /\/(?:runtime|runtime-core|webpack-bundler-runtime)\/dist\/index\.(?:js|cjs)$/;

async function compileAndRun(
  expectedNativeEntry: string,
  rspackCore?: string,
  publicRoot = false,
  fullMode?: 'explicit' | 'fallback',
) {
  const full = Boolean(fullMode);
  const selectedExperiments =
    fullMode === 'explicit' ? { composedRuntime: false } : experiments;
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
              noVirtualModules: fullMode === 'fallback',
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
      expect(build.warnings).toEqual(
        fullMode === 'fallback'
          ? [expect.stringContaining('uses the full federation runtime')]
          : [],
      );
      if (full) {
        expect(build.bootstrapRequests).toEqual([]);
        expect(build.modules).toContain(
          expectedNativeEntry.split(path.sep).join('/'),
        );
      } else {
        expect(build.bootstrapRequests).toEqual([
          expectedNativeEntry.split(path.sep).join('/'),
        ]);
      }
      expect(
        build.modules.filter((filename: string) =>
          filename.includes('/.federation/rspack/'),
        ),
      ).toHaveLength(full ? 0 : 1);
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

it('composes the installed native require-root bootstrap with public instance identity', () =>
  compileAndRun(
    localRequire.resolve('@module-federation/webpack-bundler-runtime', paths),
  ));

it('preserves legacy default and named full-runtime imports with the installed native compiler', () =>
  compileAndRun(
    localRequire.resolve('@module-federation/webpack-bundler-runtime', paths),
    undefined,
    true,
  ));

// Set this to an installed compiler preview containing Rspack #17001. This
// executes that compiler's actual generated request; it never rewrites the
// native bootstrap to imitate ESM behavior. A missing preview remains explicit.
(nativeEsmCompiler ? it : it.skip)(
  'composes the native public-entry bootstrap with public instance identity',
  () => {
    expect(path.isAbsolute(nativeEsmCompiler!)).toBe(true);
    return compileAndRun(
      localRequire.resolve(
        '@module-federation/webpack-bundler-runtime/bundler',
        paths,
      ),
      nativeEsmCompiler,
    );
  },
);

(nativeEsmCompiler ? it : it.skip)(
  'preserves default and named full-runtime imports with the native public-entry compiler',
  () =>
    compileAndRun(
      localRequire.resolve(
        '@module-federation/webpack-bundler-runtime/bundler',
        paths,
      ),
      nativeEsmCompiler,
      true,
    ),
);

(nativeEsmCompiler ? it : it.skip)(
  'preserves full-runtime and public-instance identity without composition on the native public-entry compiler',
  () =>
    compileAndRun(
      localRequire.resolve(
        '@module-federation/webpack-bundler-runtime/bundler',
        paths,
      ),
      nativeEsmCompiler,
      true,
      'explicit',
    ),
);

it.each(['explicit', 'fallback'] as const)(
  'shares the full runtime instance with public APIs in %s mode',
  (mode) =>
    compileAndRun(
      localRequire.resolve('@module-federation/webpack-bundler-runtime', paths),
      undefined,
      true,
      mode,
    ),
);
