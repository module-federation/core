import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { resolveRuntimeFamily } from '@module-federation/managers';
import { resolveRspackRuntimeImplementation } from '../src/ModuleFederationPlugin';

jest.setTimeout(120_000);

const HARNESS = path.join(__dirname, 'composed-fixture/harness.mjs');
const SHARED = {
  'shared-lib': { singleton: true, requiredVersion: '^1.0.0' },
};
const EXPOSES = { './Button': './remote/Button.js' };
const COMPOSED_ENTRY =
  /\/node_modules\/\.federation\/rspack\/[\w.-]+\.[0-9a-f]{12}\.mjs$/;
const LEGACY_ENTRY = /webpack-bundler-runtime\/dist\/index\.cjs$/;

const PARTS = {
  shared: /runtime-core\/dist\/(shared(\/(?!disabled)|\.)|utils\/share\.)/,
  remote: /runtime-core\/dist\/remote(\/(?!disabled)|\.)/,
  snapshot:
    /runtime-core\/dist\/(snapshot\.|plugins\/snapshot\/(index|capability)\.|plugins\/generate-preload-assets\.)/,
  platform: /runtime-core\/dist\/platform\/(?!unavailable\.)/,
  nodePlatform:
    /runtime-core\/dist\/platform\/(node|universal)\.|sdk\/dist\/node\./,
  remotes: /webpack-bundler-runtime\/dist\/(adapters\/)?remotes\./,
  consumes: /webpack-bundler-runtime\/dist\/(adapters\/)?consumes\./,
  container:
    /webpack-bundler-runtime\/dist\/(adapters\/container|initContainerEntry)\./,
};
type Part = keyof typeof PARTS;

interface Build {
  errors: string[];
  warnings: string[];
  built: number;
  modules: string[];
}

interface BuildSpec {
  out: string;
  hostEntry?: string;
  target: 'node' | 'web';
  mf: Record<string, unknown>;
  cacheDir?: string;
  singleChunk?: boolean;
  noVirtualModules?: boolean;
  buildVersion?: string;
  alias?: Record<string, string>;
  ruleAlias?: Record<string, string>;
  externalsPattern?: string;
  referenceRemotes?: Record<string, string>;
  provides?: Record<string, Record<string, unknown>>;
}

let outRoot: string;
beforeAll(() => {
  outRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-rspack-composed-'));
});
afterAll(() => fs.rmSync(outRoot, { recursive: true, force: true }));

async function harness(
  builds: BuildSpec[],
  mode: {
    multi?: boolean;
    watch?: boolean;
    rspackCore?: string;
    allowErrors?: boolean;
  } = {},
): Promise<Build[]> {
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [HARNESS, JSON.stringify({ outRoot, builds, ...mode })],
    { maxBuffer: 1 << 26 },
  );
  const line = stdout.split('\n').find((l) => l.startsWith('RESULT '))!;
  const results: Build[] = JSON.parse(line.slice('RESULT '.length));
  if (!mode.allowErrors) for (const r of results) expect(r.errors).toEqual([]);
  return results;
}

const remote = (
  target: 'node' | 'web',
  extra: Record<string, unknown> = {},
) => ({
  name: 'remoteApp',
  filename: 'remoteEntry.js',
  exposes: EXPOSES,
  ...(target === 'node' && {
    library: { type: 'commonjs-module', name: 'remoteApp' },
  }),
  ...extra,
});

const host = (
  extra: Record<string, unknown> = {},
  url = 'http://localhost/remoteEntry.js',
) => ({
  name: 'host',
  remotes: { remoteApp: `remoteApp@${url}` },
  ...extra,
});

const mainCode = (out: string) =>
  fs.readFileSync(path.join(outRoot, out, 'main.js'), 'utf-8');
const composedEntries = (b: Build) =>
  b.modules.filter((m) => COMPOSED_ENTRY.test(m));
const has = (b: Build, part: Part) =>
  b.modules.some((m) => PARTS[part].test(m));
const parts = (b: Build, list: Part[]) =>
  Object.fromEntries(list.map((part) => [part, has(b, part)]));

function expectComposed(b: Build, name: string) {
  expect(composedEntries(b)).toEqual([
    expect.stringMatching(new RegExp(`/${name}\\.[0-9a-f]{12}\\.mjs$`)),
  ]);
  expect(b.modules.filter((m) => LEGACY_ENTRY.test(m))).toEqual([]);
  expect(
    b.warnings.filter((w) => w.includes('full federation runtime')),
  ).toEqual([]);
}

function serve(root: string): Promise<http.Server> {
  const server = http.createServer((req, res) => {
    const file = path.join(root, new URL(req.url!, 'http://x').pathname);
    if (!file.startsWith(root) || !fs.existsSync(file)) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'content-type': 'text/javascript' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve(server)),
  );
}

async function runHostAndRemote(
  out: string,
  {
    rspackCore,
    noVirtualModules = false,
    expectFullRuntime = noVirtualModules,
  }: {
    rspackCore?: string;
    noVirtualModules?: boolean;
    expectFullRuntime?: boolean;
  } = {},
) {
  const server = await serve(outRoot);
  try {
    const { port } = server.address() as { port: number };
    const [remoteBuild, hostBuild] = await harness(
      [
        {
          out: `${out}/remote`,
          target: 'node',
          singleChunk: true,
          noVirtualModules,
          mf: remote('node', { shared: SHARED }),
        },
        {
          out: `${out}/host`,
          target: 'node',
          noVirtualModules,
          mf: host(
            { shared: SHARED },
            `http://127.0.0.1:${port}/${out}/remote/remoteEntry.js`,
          ),
        },
      ],
      { rspackCore },
    );
    if (expectFullRuntime) {
      for (const build of [remoteBuild, hostBuild]) {
        expect(composedEntries(build)).toEqual([]);
        expect(build.modules.some((m) => LEGACY_ENTRY.test(m))).toBe(true);
        expect(build.warnings).toEqual([
          expect.stringContaining(
            'This build uses the full federation runtime because this @rspack/core has no experiments.VirtualModulesPlugin',
          ),
        ]);
      }
    } else {
      expectComposed(remoteBuild, 'remoteApp');
      expectComposed(hostBuild, 'host');
    }

    const { stdout } = await promisify(execFile)(process.execPath, [
      '-e',
      'require(process.argv[1]).default.then((r) => console.log(JSON.stringify(r)))',
      path.join(outRoot, `${out}/host/main.js`),
    ]);
    const result = JSON.parse(stdout);
    expect(result.button).toBe(
      `Button from remoteApp, shared-lib#${result.hostToken}`,
    );
    expect(result.evaluations).toBe(1);
  } finally {
    server.close();
  }
}

describe('composed runtime', () => {
  it('passes the default share scope to a dynamically loaded container', async () => {
    const out = 'dynamic-sharing';
    const [build] = await harness([
      {
        out,
        target: 'node',
        hostEntry: './host/dynamic-sharing.js',
        mf: { name: 'dynamic' },
      },
    ]);
    expectComposed(build, 'dynamic');
    const { stdout } = await promisify(execFile)(process.execPath, [
      '-e',
      'const container = { init(scope) { if (!scope) throw Error("Missing share scope"); this.scope = scope; } }; require(process.argv[1]).default(Promise.resolve(container)).then((scope) => console.log(scope === container.scope));',
      path.join(outRoot, out, 'main.js'),
    ]);
    expect(stdout.trim()).toBe('true');
  });

  it('does not retain plugin listeners after rejecting an unsupported remote', async () => {
    const out = 'remote-validation';
    const [build] = await harness([
      {
        out,
        target: 'node',
        hostEntry: './host/validate-remote.js',
        mf: {
          name: 'host',
          experiments: { optimization: { disableSnapshot: true } },
        },
      },
    ]);
    expectComposed(build, 'host');
    const { stdout } = await promisify(execFile)(process.execPath, [
      '-e',
      'require(process.argv[1]).default().then((result) => console.log(JSON.stringify(result)))',
      path.join(outRoot, out, 'main.js'),
    ]);
    expect(JSON.parse(stdout)).toEqual({
      error: expect.stringContaining('requires the snapshot capability'),
      applied: 1,
      registered: 0,
    });
  });

  it('registers a published 2.9.3 share map under the build ID during fallback', async () => {
    const manifestRequire = createRequire(
      path.resolve(__dirname, '../../manifest/package.json'),
    );
    const implementation = manifestRequire.resolve(
      '@module-federation/runtime-tools-release',
    );
    const out = 'legacy-build-id';
    const [build] = await harness([
      {
        out,
        target: 'node',
        buildVersion: 'v%20%22abc',
        hostEntry: './host/share-map-identity.js',
        mf: { name: 'legacy', implementation },
      },
    ]);
    expect(build.warnings).toEqual([
      expect.stringContaining('does not export "./compose"'),
    ]);
    const { stdout } = await promisify(execFile)(process.execPath, [
      '-e',
      'require(process.argv[1]).default().then((result) => console.log(JSON.stringify(result)))',
      path.join(outRoot, out, 'main.js'),
    ]);
    expect(JSON.parse(stdout)).toEqual({
      id: 'legacy:v%20%22abc',
      ownsMap: true,
    });
  });

  it('runs a composed host against a composed remote with one shared singleton', () =>
    runHostAndRemote('run'));

  it.each([false, true])(
    'checks layered native providers without consumers (disableShared=%s)',
    async (disableShared) => {
      // Reuse manifest's locked layer preview; keep the default compiler on a release.
      const manifestRequire = createRequire(
        path.resolve(__dirname, '../../manifest/package.json'),
      );
      const rspackCore = path.dirname(
        manifestRequire.resolve('@rspack/core/package.json'),
      );
      const out = `layered-providers-${disableShared}`;
      const [build] = await harness(
        [
          {
            out,
            target: 'node',
            singleChunk: true,
            mf: remote('node', {
              exposes: { './Probe': './providers/probe.js' },
              experiments: {
                optimization: { disableRemote: true, disableShared },
              },
            }),
            provides: Object.fromEntries(
              ['server', 'client'].map((layer) => [
                path.join(__dirname, `composed-fixture/providers/${layer}.js`),
                {
                  shareKey: 'layered-value',
                  shareScope: 'default',
                  layer,
                  version: '1.0.0',
                  eager: true,
                },
              ]),
            ),
          },
        ],
        { rspackCore, allowErrors: disableShared },
      );
      if (disableShared) {
        expect(build.errors).toEqual([
          expect.stringMatching(/provide-module.*disableShared/),
        ]);
        return;
      }
      expectComposed(build, 'remoteApp');
      expect(parts(build, ['shared', 'consumes', 'remote'])).toEqual({
        shared: true,
        consumes: false,
        remote: false,
      });

      const { stdout } = await promisify(execFile)(process.execPath, [
        '-e',
        `(async () => {
        const assert = require('node:assert/strict');
        const { remoteApp: container } = require(process.argv[1]);
        assert.equal(typeof container?.init, 'function');
        assert.equal(typeof container?.get, 'function');
        await container.init({});
        const probe = (await container.get('./Probe'))().default;
        console.log(JSON.stringify(await probe()));
      })().catch(error => { console.error(error); process.exitCode = 1; });`,
        path.join(outRoot, out, 'remoteEntry.js'),
      ]);
      expect(JSON.parse(stdout)).toEqual({
        supportsSharedIdentity: true,
        hasConsumes: false,
        supportsDeclaredShareScopes: true,
        declaredShareScopes: ['default'],
        values: ['server', 'client'],
      });
    },
  );

  // @rsbuild/core 1.3.21 uses Rspack 1.3.11 without VirtualModulesPlugin.
  it('runs the full runtime on the minimum supported Rsbuild compiler', async () => {
    const rspackCore = path.dirname(
      require.resolve('@rspack/core-1-3/package.json'),
    );
    await runHostAndRemote('rsbuild-minimum', {
      rspackCore,
      expectFullRuntime: true,
    });
  });

  // Before 2.0.0-beta.1, rspack's native runtime calls federation.runtime.init.
  it.each(
    ['@rspack/core-1-5', '@rspack/core-1-7'].flatMap((compiler) =>
      ['composed', 'full'].map((runtime) => ({ compiler, runtime })),
    ),
  )(
    'runs a $runtime host and remote built with $compiler',
    async ({ compiler, runtime }) => {
      const rspackCore = path.dirname(
        require.resolve(`${compiler}/package.json`),
      );
      await runHostAndRemote(`${path.basename(compiler)}-${runtime}`, {
        rspackCore,
        noVirtualModules: runtime === 'full',
      });
    },
  );

  it('builds a remotes-only host without the shared, snapshot, consumes, or container parts', async () => {
    const [b] = await harness([
      {
        out: 'graph/host',
        target: 'web',
        mf: host({
          experiments: {
            optimization: { disableShared: true, disableSnapshot: true },
          },
        }),
      },
    ]);
    expectComposed(b, 'host');
    expect(mainCode('graph/host')).not.toContain('FEDERATION_BUILD_IDENTIFIER');
    expect(
      parts(b, [
        'remote',
        'remotes',
        'shared',
        'snapshot',
        'consumes',
        'container',
        'nodePlatform',
      ]),
    ).toEqual({
      remote: true,
      remotes: true,
      shared: false,
      snapshot: false,
      consumes: false,
      container: false,
      nodePlatform: false,
    });
  });

  it('keeps the consumes adapter that the async startup runtime calls', async () => {
    const [b] = await harness([
      {
        out: 'graph/async-host',
        target: 'node',
        mf: host({ experiments: { asyncStartup: true } }),
      },
    ]);
    expectComposed(b, 'host');
    expect(parts(b, ['consumes'])).toEqual({ consumes: true });
  });

  it('builds an exposes-only remote without a remote handler, loader, or share handler', async () => {
    const [b] = await harness([
      {
        out: 'graph/remote',
        target: 'web',
        mf: remote('web', {
          experiments: {
            optimization: { disableRemote: true, disableShared: true },
          },
        }),
      },
    ]);
    expectComposed(b, 'remoteApp');
    expect(
      parts(b, [
        'container',
        'shared',
        'remote',
        'snapshot',
        'platform',
        'remotes',
        'consumes',
      ]),
    ).toEqual({
      container: true,
      shared: false,
      remote: false,
      snapshot: false,
      platform: false,
      remotes: false,
      consumes: false,
    });
  });

  it('fails a composed build whose runtime package is externalized by a plugin', async () => {
    const [b] = await harness(
      [
        {
          out: 'check/externals',
          target: 'node',
          mf: host({ shared: SHARED }),
          externalsPattern: '^@module-federation/runtime-core',
        },
      ],
      { allowErrors: true },
    );
    expect(b.errors).toEqual([
      expect.stringContaining(
        '"@module-federation/runtime-core/kernel" is external, but the composed federation bootstrap imports the runtime.',
      ),
    ]);
  });

  it('fails a composed build with a remote module but no remotes adapter', async () => {
    const [b] = await harness(
      [
        {
          out: 'check/remotes',
          target: 'node',
          mf: { name: 'host', shared: SHARED },
          referenceRemotes: { remoteApp: 'remoteApp@http://localhost/x.js' },
        },
      ],
      { allowErrors: true },
    );
    expect(b.errors).toEqual([
      expect.stringContaining(
        'A remote-module is in the graph but the federation bootstrap has no "remotes" adapter.',
      ),
    ]);
  });

  it('fails when a rule alias changes a runtime capability to a different package', async () => {
    const replacement = path.join(outRoot, 'renamed-runtime');
    fs.mkdirSync(replacement);
    fs.writeFileSync(
      path.join(replacement, 'package.json'),
      JSON.stringify({ name: 'unrelated-runtime-core', type: 'module' }),
    );
    fs.writeFileSync(
      path.join(replacement, 'shared.js'),
      'export const shared = { create() { throw new Error("wrong runtime family"); } };',
    );
    const sharedEntry = path.resolve(
      __dirname,
      '../../runtime-core/dist/shared/capability.js',
    );
    const [b] = await harness(
      [
        {
          out: 'check/rule-alias',
          target: 'node',
          mf: host(),
          ruleAlias: { [sharedEntry]: path.join(replacement, 'shared.js') },
        },
      ],
      { allowErrors: true },
    );
    expect(b.errors.join('\n')).toContain('unrelated-runtime-core');
    expect(b.errors.join('\n')).toMatch(/runtime family/);
  });

  it('fails when a plugin externalizes an absolute composition import', async () => {
    const sharedEntry = path.resolve(
      __dirname,
      '../../runtime-core/dist/shared/capability.js',
    );
    const [b] = await harness(
      [
        {
          out: 'check/absolute-external',
          target: 'node',
          mf: host(),
          externalsPattern: `^${sharedEntry.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`,
        },
      ],
      { allowErrors: true },
    );
    expect(b.errors.join('\n')).toContain(`"${sharedEntry}" is external`);
  });

  it('fails when a native remote module needs an explicitly disabled capability', async () => {
    const [b] = await harness(
      [
        {
          out: 'check/disabled-remote',
          target: 'node',
          mf: {
            name: 'host',
            experiments: { optimization: { disableRemote: true } },
          },
          referenceRemotes: { remoteApp: 'remoteApp@http://localhost/x.js' },
        },
      ],
      { allowErrors: true },
    );
    expect(b.errors.join('\n')).toMatch(/disableRemote.*remote.*capability/);
  });

  it('fails when the selected family has no runtime/bundler-interop export', async () => {
    const family = resolveRuntimeFamily(resolveRspackRuntimeImplementation());
    const familyRoot = path.join(outRoot, 'family-without-runtime-bundler');
    for (const [name, member] of Object.entries(family.members)) {
      const target = path.join(familyRoot, 'node_modules', name);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      if (
        name === '@module-federation/runtime-core' ||
        name === '@module-federation/sdk'
      ) {
        fs.symlinkSync(member!.root, target, 'junction');
        continue;
      }
      fs.mkdirSync(target);
      fs.cpSync(path.join(member!.root, 'dist'), path.join(target, 'dist'), {
        recursive: true,
      });
      const manifest = JSON.parse(
        fs.readFileSync(path.join(member!.root, 'package.json'), 'utf8'),
      );
      if (name === '@module-federation/runtime')
        delete manifest.exports['./bundler-interop'];
      fs.writeFileSync(
        path.join(target, 'package.json'),
        JSON.stringify(manifest),
      );
    }
    fs.symlinkSync(
      path.resolve(__dirname, '../../error-codes'),
      path.join(familyRoot, 'node_modules/@module-federation/error-codes'),
      'junction',
    );
    const [b] = await harness(
      [
        {
          out: 'unsupported/no-runtime-bundler',
          target: 'web',
          mf: host({
            implementation: path.join(
              familyRoot,
              'node_modules/@module-federation/runtime-tools',
            ),
          }),
        },
      ],
      { allowErrors: true },
    );
    expect(composedEntries(b)).toEqual([]);
    expect(b.errors.join('\n')).toMatch(
      /The federation runtime cannot be composed:.*runtime.*does not export "\.\/bundler-interop"/,
    );
    expect(b.warnings).toEqual([]);
  });

  it('keeps the full runtime and warns when @rspack/core has no VirtualModulesPlugin', async () => {
    const [b] = await harness([
      {
        out: 'legacy/host',
        target: 'web',
        noVirtualModules: true,
        mf: host({
          experiments: {
            optimization: { disableShared: true, disableSnapshot: true },
          },
        }),
      },
    ]);
    expect(composedEntries(b)).toEqual([]);
    expect(b.modules.some((m) => LEGACY_ENTRY.test(m))).toBe(true);
    expect(b.warnings).toEqual([
      expect.stringContaining(
        'This build uses the full federation runtime because this @rspack/core has no experiments.VirtualModulesPlugin',
      ),
    ]);
    expect(b.warnings.join('\n')).toContain(
      'The disableShared, disableSnapshot options do not prune the full runtime selected for this build',
    );
  });

  it.each([
    ['the composed bootstrap', {}],
    [
      'the full bootstrap a user alias selects',
      {
        alias: {
          '@module-federation/runtime-core$': path.resolve(
            __dirname,
            '../../runtime-core/dist/index.js',
          ),
        },
      },
    ],
  ])('registers the share scope of %s under name:version', async (_, extra) => {
    const out = `build-id/${Object.keys(extra).length}`;
    await harness([
      { out, target: 'node', buildVersion: 'v%20%22abc', mf: host(), ...extra },
    ]);
    const { stdout } = await promisify(execFile)(process.execPath, [
      '-e',
      'require(process.argv[1]).default.catch(() => {}); console.log(JSON.stringify(Object.keys(globalThis.__FEDERATION__.__SHARE__)))',
      path.join(outRoot, out, 'main.js'),
    ]);
    expect(JSON.parse(stdout)).toEqual(['host:v%20%22abc']);
  });

  it.each(['externalRuntime', 'provideExternalRuntime'] as const)(
    'explains that disable options cannot prune the full runtime requested by %s',
    async (option) => {
      const [b] = await harness([
        {
          out: `legacy/${option}-disabled-options`,
          target: 'web',
          mf: host({
            experiments: {
              [option]: true,
              optimization: { disableShared: true, disableSnapshot: true },
            },
          }),
        },
      ]);
      expect(composedEntries(b)).toEqual([]);
      expect(b.warnings.join('\n')).toContain(
        'The disableShared, disableSnapshot options do not prune the full runtime selected for this build',
      );
    },
  );

  it('keeps the full runtime and warns when resolve.alias already maps the bundler runtime', async () => {
    const bundlerRuntime = require.resolve(
      '@module-federation/webpack-bundler-runtime',
      { paths: [resolveRspackRuntimeImplementation()] },
    );
    const [b] = await harness([
      {
        out: 'user-alias/bundler-runtime',
        target: 'web',
        alias: { [bundlerRuntime]: bundlerRuntime },
        mf: host(),
      },
    ]);
    expect(composedEntries(b)).toEqual([]);
    expect(b.modules.some((m) => LEGACY_ENTRY.test(m))).toBe(true);
    expect(b.warnings).toEqual([
      expect.stringContaining(`resolve.alias already maps ${bundlerRuntime}`),
    ]);
  });

  it('keeps the full runtime and warns when a user alias names a runtime package', async () => {
    const runtimeCore = path.resolve(
      __dirname,
      '../../runtime-core/dist/index.js',
    );
    const [b] = await harness([
      {
        out: 'user-alias/runtime-core',
        target: 'web',
        alias: { '@module-federation/runtime-core$': runtimeCore },
        mf: host(),
      },
    ]);
    expect(composedEntries(b)).toEqual([]);
    expect(b.modules.some((m) => LEGACY_ENTRY.test(m))).toBe(true);
    expect(b.warnings).toEqual([
      expect.stringContaining(
        '@module-federation/runtime-core is aliased by resolve.alias["@module-federation/runtime-core$"]',
      ),
    ]);
  });

  it('uses the full runtime when composition is explicitly disabled', async () => {
    const [b] = await harness([
      {
        out: 'full/host',
        target: 'web',
        mf: host({ experiments: { composedRuntime: false } }),
      },
    ]);
    expect(composedEntries(b)).toEqual([]);
    expect(b.modules.some((m) => LEGACY_ENTRY.test(m))).toBe(true);
    expect(b.warnings).toEqual([]);
  });

  it('composes by default', async () => {
    const [b] = await harness([{ out: 'off/host', target: 'web', mf: host() }]);
    expectComposed(b, 'host');
    expect(b.warnings).toEqual([]);
  });

  it('keeps the full runtime, without a warning, for experiments.externalRuntime', async () => {
    const [b] = await harness([
      {
        out: 'external/host',
        target: 'web',
        mf: host({ experiments: { externalRuntime: true } }),
      },
    ]);
    expect(
      b.modules.filter((m) => /runtime-core\/dist\/kernel\./.test(m)),
    ).toEqual([]);
    expect(composedEntries(b)).toEqual([]);
    expect(b.modules.some((m) => LEGACY_ENTRY.test(m))).toBe(true);
    expect(b.warnings).toEqual([]);
  });

  it('stays composed, without a warning, across a watch rebuild', async () => {
    const builds = await harness(
      [
        {
          out: 'watch/host',
          target: 'web',
          mf: host(),
        },
      ],
      { watch: true },
    );
    expect(builds).toHaveLength(2);
    for (const b of builds) expectComposed(b, 'host');
    expect(composedEntries(builds[1])).toEqual(composedEntries(builds[0]));
  });

  it('gives each compiler of a MultiCompiler its own plan', async () => {
    const [h, r] = await harness(
      [
        {
          out: 'multi/host',
          target: 'web',
          mf: host({
            experiments: {
              optimization: { disableShared: true, disableSnapshot: true },
            },
          }),
        },
        {
          out: 'multi/remote',
          target: 'web',
          mf: remote('web', {
            experiments: {
              optimization: { disableRemote: true, disableShared: true },
            },
          }),
        },
      ],
      { multi: true },
    );
    expectComposed(h, 'host');
    expectComposed(r, 'remoteApp');
    expect(parts(h, ['remote', 'container'])).toEqual({
      remote: true,
      container: false,
    });
    expect(parts(r, ['remote', 'container'])).toEqual({
      remote: false,
      container: true,
    });
  });

  it('picks the current bootstrap on every build under the persistent cache (A, B, B, A, A at a new version)', async () => {
    const cacheDir = path.join(outRoot, 'cache');
    const plans = { A: { disableShared: true, disableSnapshot: true }, B: {} };
    const steps = [
      { plan: 'A' },
      { plan: 'B' },
      { plan: 'B' },
      { plan: 'A' },
      { plan: 'A', buildVersion: '9.9.9' },
    ] as const;
    const builds: { entry: string; shared: boolean; built: number }[] = [];
    for (const [i, step] of steps.entries()) {
      const [b] = await harness([
        {
          out: `cache/${i}`,
          target: 'web',
          cacheDir,
          buildVersion: 'buildVersion' in step ? step.buildVersion : undefined,
          mf: host({
            experiments: { optimization: plans[step.plan] },
          }),
        },
      ]);
      expectComposed(b, 'host');
      builds.push({
        entry: composedEntries(b)[0],
        shared: has(b, 'shared'),
        built: b.built,
      });
    }
    expect(builds.map((b) => b.shared)).toEqual([
      false,
      true,
      true,
      false,
      false,
    ]);
    expect(builds[0].entry).toBe(builds[3].entry);
    expect(builds[1].entry).toBe(builds[2].entry);
    expect(builds[0].entry).not.toBe(builds[1].entry);
    expect(builds[2].built).toBe(0);
    expect(builds[4].entry).not.toBe(builds[3].entry);
    expect(mainCode('cache/4')).toContain("buildId: 'host:9.9.9'");
  });
});
