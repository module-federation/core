import { describe, expect, it, rs } from '@rstest/core';
import AdmZip from 'adm-zip';
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer, get } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { normalizeWebpackPath } from '@module-federation/sdk/normalize-webpack-path';
import type { moduleFederationPlugin } from '@module-federation/sdk';
import type { Compiler, Stats } from 'webpack';
import {
  ConsumeTypesPlugin,
  consumeTypesAPI,
  normalizeConsumeTypesOptions,
} from './ConsumeTypesPlugin';
import {
  generateTypesAPI,
  normalizeGenerateTypesOptions,
} from './GenerateTypesPlugin';

const webpack: typeof import('webpack') = require(
  normalizeWebpackPath('webpack'),
);
const remoteDeclaration = 'export interface Value { downloaded: "remote"; }\n';

function latch() {
  let release: () => void;
  const promise = new Promise<void>((done) => {
    release = done;
  });
  return { promise, resolve: () => release() };
}

async function deadline<T>(promise: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error('Held-response test deadlocked')),
          15000,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function withHeldRemote(
  test: (fixture: {
    context: string;
    held: Promise<void>;
    release: () => void;
    checkpoint: () => Promise<string>;
    pluginOptions: moduleFederationPlugin.ModuleFederationPluginOptions;
    track: <T>(promise: Promise<T>) => Promise<T>;
  }) => Promise<void>,
) {
  const context = mkdtempSync(join(tmpdir(), 'mf-consume-held-'));
  const held = latch();
  const release = latch();
  const pending: Promise<unknown>[] = [];
  const zip = new AdmZip();
  zip.addFile('Value.d.ts', Buffer.from(remoteDeclaration));
  const archive = zip.toBuffer();
  const server = createServer((request, response) => {
    if (request.url === '/checkpoint') {
      response.end('checkpoint');
      return;
    }
    if (request.url !== '/@mf-types.zip') {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { 'content-type': 'application/zip' });
    response.flushHeaders();
    held.resolve();
    void release.promise.then(() => response.end(archive));
  });
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Expected a TCP test server');
    }
    const baseUrl = `http://127.0.0.1:${address.port}`;
    mkdirSync(join(context, 'src'));
    writeFileSync(join(context, 'src/index.js'), 'export default "host";\n');
    await test({
      context,
      held: held.promise,
      release: release.resolve,
      checkpoint: () =>
        new Promise<string>((resolve, reject) => {
          get(`${baseUrl}/checkpoint`, (response) => {
            response.resume();
            response.once('end', () => resolve('checkpoint'));
            response.once('error', reject);
          }).once('error', reject);
        }),
      pluginOptions: {
        name: 'host',
        remotes: { remote: `remote@${baseUrl}/remoteEntry.js` },
      },
      track: (promise) => {
        pending.push(promise);
        void promise.catch(() => {});
        return promise;
      },
    });
  } finally {
    release.resolve();
    try {
      await deadline(Promise.allSettled(pending));
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      rmSync(context, { recursive: true, force: true });
    }
  }
}

describe('consume types with a held HTTP response', () => {
  it('awaits the real API download before generating an exposed declaration and archive', async () => {
    await withHeldRemote(async (fixture) => {
      const { context, pluginOptions } = fixture;
      pluginOptions.exposes = { './index': './src/index.ts' };
      writeFileSync(
        join(context, 'src/index.ts'),
        `import type { Value } from 'remote/Value';
export default function make(value: Value): Value { return value; }\n`,
      );
      writeFileSync(
        join(context, 'tsconfig.json'),
        JSON.stringify({
          compilerOptions: {
            target: 'ES2020',
            module: 'ESNext',
            moduleResolution: 'bundler',
            strict: true,
            noEmitOnError: true,
            types: [],
            rootDir: './src',
            paths: { 'remote/*': ['./@mf-types/remote/*'] },
          },
          include: ['src/**/*.ts'],
        }),
      );
      const dtsOptions = {
        consumeTypes: { consumeAPITypes: false, maxRetries: 1 },
        generateTypes: {
          compileInChildProcess: false,
          abortOnError: true,
          generateAPITypes: false,
          extractRemoteTypes: true,
        },
      } satisfies moduleFederationPlugin.PluginDtsOptions;
      const hostOptions = normalizeConsumeTypesOptions({
        context,
        pluginOptions,
        dtsOptions,
      });
      const remoteOptions = normalizeGenerateTypesOptions({
        context,
        outputDir: 'dist',
        pluginOptions,
        dtsOptions,
      });
      if (!hostOptions || !remoteOptions)
        throw new Error('Types must be enabled');
      const downloaded = latch();
      fixture.track(downloaded.promise);
      const consumed = fixture.track(
        consumeTypesAPI(hostOptions, downloaded.resolve),
      );
      const generatedTypes = fixture.track(
        consumed.then(() =>
          generateTypesAPI({ dtsManagerOptions: remoteOptions }),
        ),
      );
      expect(
        await deadline(
          Promise.race([
            fixture.held.then(() => 'held'),
            consumed.then(() => 'consumed'),
          ]),
        ),
      ).toBe('held');
      expect(
        await deadline(
          Promise.race([consumed.then(() => 'consumed'), fixture.checkpoint()]),
        ),
      ).toBe('checkpoint');
      expect(existsSync(join(context, '@mf-types/remote/Value.d.ts'))).toBe(
        false,
      );
      expect(existsSync(join(context, 'dist/@mf-types.zip'))).toBe(false);

      fixture.release();
      await deadline(consumed);
      expect(
        readFileSync(join(context, '@mf-types/remote/Value.d.ts'), 'utf8'),
      ).toBe(remoteDeclaration);
      await deadline(generatedTypes);
      const generated = new AdmZip(join(context, 'dist/@mf-types.zip'));
      expect(generated.readAsText('index.d.ts')).toContain(
        './compiled-types/index',
      );
      expect(generated.readAsText('compiled-types/index.d.ts')).toContain(
        "import type { Value } from 'remote/Value'",
      );
      expect(generated.readAsText('compiled-types/index.d.ts')).toContain(
        'make(value: Value): Value',
      );
      expect(generated.readAsText('node_modules/remote/Value.d.ts')).toBe(
        remoteDeclaration,
      );
    });
  });

  it('finishes real consume-only dev asset processing while the download stays held', async () => {
    rs.stubEnv('NODE_ENV', 'development');
    try {
      await withHeldRemote(async (fixture) => {
        const consumed = latch();
        fixture.track(consumed.promise);
        const processing = latch();
        const processed = latch();
        const compiler: Compiler = webpack({
          mode: 'development',
          context: fixture.context,
          entry: './src/index.js',
          output: { path: join(fixture.context, 'dist'), filename: 'main.js' },
          plugins: [
            new ConsumeTypesPlugin(
              fixture.pluginOptions,
              {
                generateTypes: false,
                consumeTypes: {
                  consumeAPITypes: false,
                  typesOnBuild: false,
                  abortOnError: false,
                  maxRetries: 1,
                },
              },
              consumed.resolve,
            ),
            {
              apply(compiler) {
                compiler.hooks.thisCompilation.tap(
                  'held-response-test',
                  (compilation) => {
                    compilation.hooks.processAssets.tapPromise(
                      {
                        name: 'held-response-test',
                        stage:
                          webpack.Compilation
                            .PROCESS_ASSETS_STAGE_OPTIMIZE_TRANSFER - 2,
                      },
                      async () => {
                        await fixture.held;
                        processing.resolve();
                      },
                    );
                    compilation.hooks.afterProcessAssets.tap(
                      'held-response-test',
                      processed.resolve,
                    );
                  },
                );
              },
            },
          ],
        });
        const build = fixture.track(
          new Promise<Stats>((resolve, reject) => {
            compiler.run((error, stats) => {
              if (error) reject(error);
              else if (!stats) reject(new Error('Missing webpack stats'));
              else resolve(stats);
            });
          }),
        );
        try {
          await deadline(processing.promise);
          expect(
            await deadline(
              Promise.race([
                processed.promise.then(() => 'processed'),
                fixture.checkpoint(),
              ]),
            ),
          ).toBe('processed');
          const stats = await deadline(build);
          expect(stats.hasErrors()).toBe(false);
          expect(existsSync(join(fixture.context, 'dist/main.js'))).toBe(true);
          expect(
            existsSync(join(fixture.context, '@mf-types/remote/Value.d.ts')),
          ).toBe(false);
          fixture.release();
          await deadline(consumed.promise);
          expect(
            readFileSync(
              join(fixture.context, '@mf-types/remote/Value.d.ts'),
              'utf8',
            ),
          ).toBe(remoteDeclaration);
        } finally {
          fixture.release();
          try {
            await deadline(Promise.allSettled([build, consumed.promise]));
          } finally {
            await deadline(
              new Promise<void>((resolve, reject) =>
                compiler.close((error) => (error ? reject(error) : resolve())),
              ),
            );
          }
        }
      });
    } finally {
      rs.unstubAllEnvs();
    }
  });
});
