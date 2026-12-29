import { afterEach, beforeEach, expect, it, rs } from '@rstest/core';
import AdmZip from 'adm-zip';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { normalizeWebpackPath } from '@module-federation/sdk/normalize-webpack-path';
import type { moduleFederationPlugin } from '@module-federation/sdk';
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

const remoteAlias = 'remote';
const remoteDeclaration = 'export interface Value { downloaded: true }\n';
const consumeOptions = { consumeAPITypes: false, maxRetries: 1 };

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

// The archive response is held open, so anything that waits for it is still pending a macrotask later.
const state = (promise: Promise<unknown>) =>
  Promise.race([
    promise.then(
      () => 'settled',
      () => 'settled',
    ),
    new Promise((resolve) => setImmediate(() => resolve('pending'))),
  ]);

let context: string;
let server: Server;
let archiveStatus: number;
let archiveRequested: ReturnType<typeof deferred>;
let releaseArchive: ReturnType<typeof deferred>;
let pluginOptions: moduleFederationPlugin.ModuleFederationPluginOptions;
let downloadedDeclaration: string;

beforeEach(async () => {
  context = mkdtempSync(join(tmpdir(), 'mf-consume-types-'));
  downloadedDeclaration = join(context, '@mf-types', remoteAlias, 'Value.d.ts');
  archiveStatus = 200;
  archiveRequested = deferred();
  releaseArchive = deferred();
  const archive = new AdmZip();
  archive.addFile('Value.d.ts', Buffer.from(remoteDeclaration));
  server = createServer((request, response) => {
    if (request.url !== '/@mf-types.zip' || archiveStatus !== 200) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { 'content-type': 'application/zip' });
    response.flushHeaders();
    archiveRequested.resolve();
    void releaseArchive.promise.then(() => response.end(archive.toBuffer()));
  });
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve()),
  );
  const { port } = server.address() as AddressInfo;
  pluginOptions = {
    name: 'host',
    remotes: {
      [remoteAlias]: `${remoteAlias}@http://127.0.0.1:${port}/remoteEntry.js`,
    },
  };
});

afterEach(async () => {
  rs.unstubAllEnvs();
  releaseArchive.resolve();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  rmSync(context, { recursive: true, force: true });
});

it('consumeTypesAPI resolves after the archive is extracted, so exposed declarations can import it', async () => {
  const dtsOptions = {
    consumeTypes: consumeOptions,
    generateTypes: {
      compileInChildProcess: false,
      abortOnError: true,
      generateAPITypes: false,
      extractRemoteTypes: true,
    },
  };
  pluginOptions.exposes = { './index': './src/index.ts' };
  mkdirSync(join(context, 'src'));
  writeFileSync(
    join(context, 'src/index.ts'),
    `import type { Value } from '${remoteAlias}/Value';\nexport default function make(value: Value): Value { return value; }\n`,
  );
  writeFileSync(
    join(context, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: {
        module: 'ESNext',
        moduleResolution: 'bundler',
        strict: true,
        types: [],
        rootDir: './src',
        paths: { [`${remoteAlias}/*`]: [`./@mf-types/${remoteAlias}/*`] },
      },
      include: ['src/**/*.ts'],
    }),
  );
  const hostOptions = normalizeConsumeTypesOptions({
    context,
    dtsOptions,
    pluginOptions,
  })!;
  const remoteOptions = normalizeGenerateTypesOptions({
    context,
    outputDir: 'dist',
    dtsOptions,
    pluginOptions,
  })!;

  const consumed = consumeTypesAPI(hostOptions);
  await archiveRequested.promise;
  expect(await state(consumed)).toBe('pending');

  releaseArchive.resolve();
  await consumed;
  expect(readFileSync(downloadedDeclaration, 'utf8')).toBe(remoteDeclaration);

  await generateTypesAPI({ dtsManagerOptions: remoteOptions });
  const generated = new AdmZip(join(context, 'dist/@mf-types.zip'));
  expect(generated.readAsText('compiled-types/index.d.ts')).toContain(
    'make(value: Value): Value',
  );
  expect(generated.readAsText(`node_modules/${remoteAlias}/Value.d.ts`)).toBe(
    remoteDeclaration,
  );
});

it.each([
  {
    name: 'consume-only dev host',
    options: { generateTypes: false },
    waits: false,
  },
  { name: 'declaration generation', options: {}, waits: true },
  {
    name: 'typesOnBuild',
    options: { generateTypes: false, consumeTypes: { typesOnBuild: true } },
    waits: true,
  },
  {
    name: 'abortOnError',
    options: { generateTypes: false, consumeTypes: { abortOnError: true } },
    waits: true,
  },
] as const)(
  '$name: dev asset processing waits for the download = $waits',
  async ({ options, waits }) => {
    rs.stubEnv('NODE_ENV', 'development');
    const typesConsumed = deferred();
    const compiler = webpack({ mode: 'development', context, entry: {} });
    new ConsumeTypesPlugin(
      pluginOptions,
      {
        ...options,
        consumeTypes: {
          ...consumeOptions,
          ...('consumeTypes' in options ? options.consumeTypes : {}),
        },
      },
      typesConsumed.resolve,
    ).apply(compiler);
    await archiveRequested.promise;

    const assets = compiler
      .newCompilation(compiler.newCompilationParams())
      .hooks.processAssets.promise({});
    expect(await state(assets)).toBe(waits ? 'pending' : 'settled');

    releaseArchive.resolve();
    await Promise.all([assets, typesConsumed.promise]);
    expect(existsSync(downloadedDeclaration)).toBe(true);
    await new Promise((resolve) => compiler.close(resolve));
  },
);

it.each([
  { abortOnError: true, rejects: true },
  { abortOnError: false, rejects: false },
])(
  'a failed archive download rejects consumeTypesAPI when abortOnError is $abortOnError',
  async ({ abortOnError, rejects }) => {
    archiveStatus = 404;
    const typesConsumed = rs.fn();
    const consumed = consumeTypesAPI(
      normalizeConsumeTypesOptions({
        context,
        dtsOptions: { consumeTypes: { ...consumeOptions, abortOnError } },
        pluginOptions,
      })!,
      typesConsumed,
    );

    if (rejects) {
      await expect(consumed).rejects.toMatchObject({
        message: expect.stringContaining('status 404'),
      });
    } else {
      await expect(consumed).resolves.toBeUndefined();
    }
    expect(typesConsumed).toHaveBeenCalledTimes(1);
    expect(existsSync(downloadedDeclaration)).toBe(false);
  },
);
