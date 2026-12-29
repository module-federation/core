import AdmZip from 'adm-zip';
import dirTree from 'directory-tree';
import {
  rmSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { pathToFileURL } from 'url';
import {
  describe,
  expect,
  it,
  rs,
  beforeAll,
  beforeEach,
  afterEach,
} from '@rstest/core';
import { DTSManager } from './DTSManager';
import { UpdateMode } from '../../server/constant';
import { REMOTE_ALIAS_IDENTIFIER } from '../constant';
import { HostOptions } from '../interfaces/HostOptions';
import { retrieveRemoteConfig } from '../configurations/remotePlugin';
import * as utils from './utils';

const TEST_DIT_DIR = 'dist-test';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('DTSManager', () => {
  const projectRoot = join(__dirname, '../../..');
  const typesFolder = '@mf-types-dts-test';
  const remoteOptions = {
    moduleFederationConfig: {
      name: 'dtsManagerSpecRemote',
      filename: 'remoteEntry.js',
      exposes: {
        './index': join(__dirname, '..', './index.ts'),
      },
      shared: {
        react: { singleton: true, eager: true },
        'react-dom': { singleton: true, eager: true },
      },
    },
    tsConfigPath: join(projectRoot, './tsconfig.spec.json'),
    typesFolder: typesFolder,
    compiledTypesFolder: 'compiled-types',
    deleteTypesFolder: false,
    additionalFilesToCompile: [],
    context: projectRoot,
  };

  const hostOptions = {
    moduleFederationConfig: {
      name: 'dtsManagerSpecHost',
      filename: 'remoteEntry.js',
      remotes: {
        remotes: 'remote@https://foo.it',
      },
      shared: {
        react: { singleton: true, eager: true },
        'react-dom': { singleton: true, eager: true },
      },
    },
    typesFolder: `${TEST_DIT_DIR}/@mf-types-dts-test-consume-types`,
    context: projectRoot,
  };

  const dtsManager = new DTSManager({
    remote: remoteOptions,
    host: hostOptions,
  });

  beforeAll(() => {
    try {
      rmSync(join(projectRoot, 'node_modules/.cache/mf-types'), {
        recursive: true,
      });
    } catch (err) {
      //noop
    }
  });

  it('generate types', async () => {
    const distFolder = join(
      projectRoot,
      TEST_DIT_DIR,
      remoteOptions.typesFolder,
    );
    await dtsManager.generateTypes();

    expect(
      dirTree(distFolder, {
        exclude: [/node_modules/, /dev-worker/, /plugins/, /server/],
      }),
    ).toMatchObject({
      name: '@mf-types-dts-test',
      children: [
        {
          children: [
            {
              children: [
                {
                  children: [
                    {
                      children: [
                        {
                          children: [
                            {
                              children: [
                                {
                                  name: 'hostPlugin.d.ts',
                                },
                                {
                                  name: 'remotePlugin.d.ts',
                                },
                              ],
                              name: 'configurations',
                            },
                            {
                              name: 'constant.d.ts',
                            },
                            {
                              name: 'index.d.ts',
                            },
                            {
                              children: [
                                {
                                  name: 'DTSManagerOptions.d.ts',
                                },
                                {
                                  name: 'HostOptions.d.ts',
                                },
                                {
                                  name: 'RemoteOptions.d.ts',
                                },
                                {
                                  name: 'TsConfigJson.d.ts',
                                },
                              ],
                              name: 'interfaces',
                            },
                            {
                              children: [
                                {
                                  name: 'DTSManager.d.ts',
                                },
                                {
                                  name: 'DtsWorker.d.ts',
                                },
                                {
                                  name: 'archiveHandler.d.ts',
                                },
                                {
                                  name: 'consumeTypes.d.ts',
                                },
                                {
                                  name: 'generateTypes.d.ts',
                                },
                                {
                                  name: 'generateTypesInChildProcess.d.ts',
                                },
                                {
                                  name: 'typeScriptCompiler.d.ts',
                                },
                                {
                                  name: 'typeScriptResolver.d.ts',
                                },
                                {
                                  name: 'utils.d.ts',
                                },
                              ],
                              name: 'lib',
                            },
                            {
                              children: [
                                {
                                  name: 'expose-rpc.d.ts',
                                },
                                {
                                  name: 'index.d.ts',
                                },
                                {
                                  name: 'rpc-error.d.ts',
                                },
                                {
                                  name: 'rpc-worker.d.ts',
                                },
                                {
                                  name: 'types.d.ts',
                                },
                                {
                                  name: 'wrap-rpc.d.ts',
                                },
                              ],
                              name: 'rpc',
                            },
                          ],
                          name: 'core',
                        },
                      ],
                      name: 'src',
                    },
                  ],
                  name: 'dts-plugin',
                },
              ],
              name: 'packages',
            },
          ],
          name: 'compiled-types',
        },
        {
          name: 'index.d.ts',
        },
      ],
    });
  });

  describe('consumeTypes', async () => {
    const expectedStructure = {
      name: '@mf-types-dts-test-consume-types',
      children: [
        {
          children: [
            {
              children: [
                {
                  children: [
                    {
                      children: [
                        {
                          children: [
                            {
                              children: [
                                {
                                  children: [
                                    {
                                      name: 'hostPlugin.d.ts',
                                    },
                                    {
                                      name: 'remotePlugin.d.ts',
                                    },
                                  ],
                                  name: 'configurations',
                                },
                                {
                                  name: 'constant.d.ts',
                                },
                                {
                                  name: 'index.d.ts',
                                },
                                {
                                  children: [
                                    {
                                      name: 'DTSManagerOptions.d.ts',
                                    },
                                    {
                                      name: 'HostOptions.d.ts',
                                    },
                                    {
                                      name: 'RemoteOptions.d.ts',
                                    },
                                    {
                                      name: 'TsConfigJson.d.ts',
                                    },
                                  ],
                                  name: 'interfaces',
                                },
                                {
                                  children: [
                                    {
                                      name: 'DTSManager.d.ts',
                                    },
                                    {
                                      name: 'DtsWorker.d.ts',
                                    },
                                    {
                                      name: 'archiveHandler.d.ts',
                                    },
                                    {
                                      name: 'consumeTypes.d.ts',
                                    },
                                    {
                                      name: 'generateTypes.d.ts',
                                    },
                                    {
                                      name: 'generateTypesInChildProcess.d.ts',
                                    },
                                    {
                                      name: 'typeScriptCompiler.d.ts',
                                    },
                                    {
                                      name: 'typeScriptResolver.d.ts',
                                    },
                                    {
                                      name: 'utils.d.ts',
                                    },
                                  ],
                                  name: 'lib',
                                },
                                {
                                  children: [
                                    {
                                      name: 'expose-rpc.d.ts',
                                    },
                                    {
                                      name: 'index.d.ts',
                                    },
                                    {
                                      name: 'rpc-error.d.ts',
                                    },
                                    {
                                      name: 'rpc-worker.d.ts',
                                    },
                                    {
                                      name: 'types.d.ts',
                                    },
                                    {
                                      name: 'wrap-rpc.d.ts',
                                    },
                                  ],
                                  name: 'rpc',
                                },
                              ],
                              name: 'core',
                            },
                          ],
                          name: 'src',
                        },
                      ],
                      name: 'dts-plugin',
                    },
                  ],
                  name: 'packages',
                },
              ],
              name: 'compiled-types',
            },
            {
              name: 'index.d.ts',
            },
          ],
          name: 'remotes',
        },
      ],
    };
    const targetFolder = join(projectRoot, hostOptions.typesFolder);
    it('correct consumeTypes', async () => {
      const distFolder = join(projectRoot, TEST_DIT_DIR, typesFolder);
      const zip = new AdmZip();
      zip.addLocalFolder(distFolder);
      rs.spyOn(utils, 'nativeFetch').mockResolvedValueOnce({
        data: zip.toBuffer(),
        status: 200,
        headers: {},
      } as any);
      await dtsManager.consumeTypes();

      expect(
        dirTree(targetFolder, {
          exclude: [/node_modules/, /dev-worker/, /plugins/, /server/],
        }),
      ).toMatchObject(expectedStructure);
    });

    it('fetches manifest remotes before downloading types from manifest metadata', async () => {
      const distFolder = join(projectRoot, TEST_DIT_DIR, typesFolder);
      const zip = new AdmZip();
      zip.addLocalFolder(distFolder);

      const manifestUrl = 'https://foo.it/static/mf-manifest.json';
      const manifestTypesUrl = 'https://foo.it/@mf-types.zip';
      const conventionTypesUrl = 'https://foo.it/static/@mf-types.zip';
      const nativeFetchSpy = rs
        .spyOn(utils, 'nativeFetch')
        .mockImplementation((url) => {
          if (url === manifestUrl) {
            return Promise.resolve({
              data: {
                metaData: {
                  types: {
                    zip: '@mf-types.zip',
                    api: '@mf-types.d.ts',
                  },
                  publicPath: 'https://foo.it/',
                },
              },
              status: 200,
              headers: {},
            } as any);
          }

          if (url === manifestTypesUrl) {
            return Promise.resolve({
              data: zip.toBuffer(),
              status: 200,
              headers: {},
            } as any);
          }

          return Promise.reject(new Error(`Unexpected url: ${url}`));
        });

      const manifestDtsManager = new DTSManager({
        host: {
          ...hostOptions,
          typesFolder: `${TEST_DIT_DIR}/@mf-types-dts-test-consume-manifest-types`,
          moduleFederationConfig: {
            ...hostOptions.moduleFederationConfig,
            remotes: {
              remotes: `remote@${manifestUrl}`,
            },
          },
        },
      });

      await manifestDtsManager.consumeTypes();

      expect(nativeFetchSpy).toHaveBeenCalledWith(
        manifestUrl,
        expect.any(Object),
      );
      expect(nativeFetchSpy).toHaveBeenCalledWith(
        manifestTypesUrl,
        expect.any(Object),
      );
      expect(nativeFetchSpy).not.toHaveBeenCalledWith(
        conventionTypesUrl,
        expect.any(Object),
      );
    });

    it('no delete exist remote types if fetch new remote types failed', async () => {
      rs.spyOn(utils, 'nativeFetch').mockRejectedValueOnce(new Error('error'));
      await dtsManager.consumeTypes();
      expect(
        dirTree(targetFolder, {
          exclude: [/node_modules/, /dev-worker/, /plugins/, /server/],
        }),
      ).toMatchObject(expectedStructure);
    });

    describe('local type sources', () => {
      const declaration = 'export declare const local: string;';
      const previousDeclaration = 'export declare const previous: number;';
      const manifestUrl = 'https://foo.it/mf-manifest.json';
      const httpZip = 'https://foo.it/types.zip';
      const httpApi = 'https://foo.it/types.d.ts';
      const archive = new AdmZip();
      archive.addFile('index.d.ts', Buffer.from(declaration));
      let context: string;
      let output: string;
      let zipPath: string;
      let apiPath: string;

      beforeEach(() => {
        context = mkdtempSync(join(tmpdir(), 'dts-manager-local-'));
        output = join(context, 'types', 'remote');
        zipPath = join(context, '@mf-types.zip');
        apiPath = join(context, '@mf-types.d.ts');
        archive.writeZip(zipPath);
        writeFileSync(
          apiPath,
          `export type RemoteKeys = '${REMOTE_ALIAS_IDENTIFIER}/index';`,
        );
      });

      afterEach(() => {
        rs.restoreAllMocks();
        rmSync(context, { recursive: true, force: true });
      });

      const createManager = (entry: string, host: Partial<HostOptions> = {}) =>
        new DTSManager({
          host: {
            context,
            typesFolder: 'types',
            maxRetries: 1,
            consumeAPITypes: true,
            moduleFederationConfig: { remotes: { remote: entry } },
            ...host,
          },
        });

      const mockDownloads = (zip: string, api: string) => {
        const networkArchive = new AdmZip();
        networkArchive.addFile(
          'index.d.ts',
          Buffer.from('export type Network = true;'),
        );
        const downloads = new Map<string, unknown>([
          [
            manifestUrl,
            { metaData: { publicPath: 'auto', types: { zip, api } } },
          ],
          [httpZip, networkArchive.toBuffer()],
          [
            httpApi,
            `export type RemoteKeys = '${REMOTE_ALIAS_IDENTIFIER}/http';`,
          ],
        ]);
        return rs
          .spyOn(utils, 'nativeFetch')
          .mockImplementation(async (url) => {
            if (!downloads.has(url)) throw new Error(`Unexpected URL: ${url}`);
            return { data: downloads.get(url), headers: {}, status: 200 };
          });
      };

      it('copies published remote types without including archive staging files when generating types', async () => {
        const manager = createManager(`remote@${manifestUrl}`);
        const types = join(context, 'types');
        const published = join(types, 'remote');
        const workspace = join(types, '.mf-types-stage-xY1234', 'types');
        mkdirSync(published, { recursive: true });
        mkdirSync(workspace, { recursive: true });
        writeFileSync(join(published, 'index.d.ts'), declaration);
        writeFileSync(join(workspace, 'index.d.ts'), previousDeclaration);
        const generated = join(context, 'generated');

        const config = retrieveRemoteConfig({
          ...remoteOptions,
          extractRemoteTypes: true,
          moduleFederationConfig: {
            ...remoteOptions.moduleFederationConfig,
            remotes: { remote: `remote@${manifestUrl}` },
          },
        });
        await manager.extractRemoteTypes({
          ...config,
          remoteOptions: { ...config.remoteOptions, context },
          tsConfig: {
            ...config.tsConfig,
            compilerOptions: { outDir: join(generated, 'compiled-types') },
          },
        });

        const copied = join(generated, 'node_modules');
        expect(
          readFileSync(join(copied, 'remote', 'index.d.ts'), 'utf-8'),
        ).toBe(declaration);
        expect(existsSync(join(copied, '.mf-types-stage-xY1234'))).toBe(false);
      });

      it('uses HTTPS for protocol-relative archive and API URLs', async () => {
        mockDownloads(httpZip, httpApi);

        await createManager(`remote@${manifestUrl}`, {
          remoteTypeUrls: {
            remote: {
              alias: 'remote',
              zip: '//foo.it/types.zip',
              api: '//foo.it/types.d.ts',
            },
          },
        }).consumeTypes();

        expect(readFileSync(join(output, 'index.d.ts'), 'utf-8')).toBe(
          'export type Network = true;',
        );
        expect(readFileSync(join(output, 'apis.d.ts'), 'utf-8')).toBe(
          "export type RemoteKeys = 'remote/http';",
        );
      });

      it('does not read an archive inferred from a bare absolute remote entry', async () => {
        mockDownloads(httpZip, httpApi);

        await createManager(join(context, 'remoteEntry.js')).consumeTypes();

        expect(existsSync(join(output, 'index.d.ts'))).toBe(false);
      });

      it('does not read a file URL for an archive named by a network manifest', async () => {
        mockDownloads(pathToFileURL(zipPath).href, httpApi);

        await createManager(`remote@${manifestUrl}`).consumeTypes();

        expect(existsSync(join(output, 'index.d.ts'))).toBe(false);
      });

      it('does not read a file URL for API types after downloading a network manifest and archive', async () => {
        mockDownloads(httpZip, pathToFileURL(apiPath).href);

        await createManager(`remote@${manifestUrl}`).consumeTypes();

        expect(readFileSync(join(output, 'index.d.ts'), 'utf-8')).toBe(
          'export type Network = true;',
        );
        expect(existsSync(join(output, 'apis.d.ts'))).toBe(false);
        expect(existsSync(join(context, 'types', 'index.d.ts'))).toBe(false);
      });

      it('only reads the explicitly configured field when API types are inferred', async () => {
        mockDownloads(httpZip, httpApi);

        await createManager('remote@https://foo.it/remoteEntry.js', {
          remoteTypeUrls: {
            remote: { alias: 'remote', zip: zipPath, api: '' },
          },
        }).consumeTypes();

        expect(readFileSync(join(output, 'index.d.ts'), 'utf-8')).toBe(
          declaration,
        );
        expect(existsSync(join(output, 'apis.d.ts'))).toBe(false);
      });

      it.each([true, false])(
        'consumes a mixed pair with local archive=%s',
        async (localArchive) => {
          mockDownloads(httpZip, httpApi);

          await createManager(`remote@${manifestUrl}`, {
            remoteTypeUrls: {
              remote: {
                alias: 'remote',
                zip: localArchive ? './@mf-types.zip' : httpZip,
                api: localArchive ? httpApi : pathToFileURL(apiPath).href,
              },
            },
          }).consumeTypes();

          const key = localArchive ? 'http' : 'index';
          expect(readFileSync(join(output, 'index.d.ts'), 'utf-8')).toBe(
            localArchive ? declaration : 'export type Network = true;',
          );
          expect(readFileSync(join(output, 'apis.d.ts'), 'utf-8')).toBe(
            `export type RemoteKeys = 'remote/${key}';`,
          );
        },
      );

      it('keeps remoteTarPath overrides network-only even when they match the configured local ZIP', async () => {
        mockDownloads(httpZip, httpApi);
        const manager = createManager(`remote@${manifestUrl}`, {
          remoteTypeUrls: {
            remote: { alias: 'remote', zip: zipPath, api: httpApi },
          },
        });
        await manager.consumeTypes();
        const newArchive = new AdmZip();
        newArchive.addFile('index.d.ts', Buffer.from(previousDeclaration));
        newArchive.writeZip(zipPath);

        await manager.updateTypes({
          remoteName: 'remote',
          remoteTarPath: zipPath,
          updateMode: UpdateMode.PASSIVE,
        });

        expect(readFileSync(join(output, 'index.d.ts'), 'utf-8')).toBe(
          declaration,
        );
      });

      it('uses a live archive override when the configured manifest is unavailable', async () => {
        const downloads = mockDownloads(httpZip, httpApi);
        downloads.mockRejectedValueOnce(new Error('Manifest is unavailable'));

        await createManager(`remote@${manifestUrl}`).updateTypes({
          remoteName: 'remote',
          remoteTarPath: httpZip,
          updateMode: UpdateMode.PASSIVE,
        });

        expect(downloads.mock.calls.map(([url]) => url)).toEqual([
          manifestUrl,
          httpZip,
        ]);
        expect(readFileSync(join(output, 'index.d.ts'), 'utf-8')).toBe(
          'export type Network = true;',
        );
      });

      it('retries a dynamic manifest after publishing a supplied live archive', async () => {
        const downloads = mockDownloads(httpZip, httpApi);
        downloads.mockRejectedValueOnce(new Error('Manifest is unavailable'));
        const manager = createManager(`remote@${manifestUrl}`, {
          moduleFederationConfig: { remotes: {} },
        });
        const update = {
          updateMode: UpdateMode.PASSIVE,
          remoteInfo: { name: 'remote', alias: 'remote', url: manifestUrl },
        };

        await manager.updateTypes({ ...update, remoteTarPath: httpZip });
        expect(readFileSync(join(output, 'index.d.ts'), 'utf-8')).toBe(
          'export type Network = true;',
        );
        await manager.updateTypes(update);

        expect(downloads.mock.calls.map(([url]) => url)).toEqual([
          manifestUrl,
          httpZip,
          manifestUrl,
          httpZip,
          httpApi,
        ]);
        expect(readFileSync(join(output, 'apis.d.ts'), 'utf-8')).toBe(
          "export type RemoteKeys = 'remote/http';",
        );
      });

      it.each([true, false])(
        'preserves the previous archive and API types when the configured API file is missing with abortOnError=%s',
        async (abortOnError) => {
          const manager = createManager(`remote@${manifestUrl}`, {
            abortOnError,
            remoteTypeUrls: {
              remote: { alias: 'remote', zip: zipPath, api: apiPath },
            },
          });
          await manager.consumeTypes();
          const previousArchive = readFileSync(
            join(output, 'index.d.ts'),
            'utf-8',
          );
          const previousAPI = readFileSync(join(output, 'apis.d.ts'), 'utf-8');
          const hostIndexPath = join(context, 'types', 'index.d.ts');
          const previousIndex = readFileSync(hostIndexPath, 'utf-8');
          const replacement = new AdmZip();
          replacement.addFile('index.d.ts', Buffer.from(previousDeclaration));
          replacement.writeZip(zipPath);
          unlinkSync(apiPath);

          const refresh = manager.consumeTypes();
          if (abortOnError) {
            await expect(refresh).rejects.toThrow('ENOENT');
          } else {
            await expect(refresh).resolves.toBeUndefined();
          }
          expect(readFileSync(join(output, 'index.d.ts'), 'utf-8')).toBe(
            previousArchive,
          );
          expect(readFileSync(join(output, 'apis.d.ts'), 'utf-8')).toBe(
            previousAPI,
          );
          expect(readFileSync(hostIndexPath, 'utf-8')).toBe(previousIndex);
        },
      );

      it('rejects a missing configured HTTP API without retrying the archive', async () => {
        const downloads = mockDownloads(httpZip, httpApi);
        const manager = createManager(`remote@${manifestUrl}`, {
          maxRetries: 3,
          remoteTypeUrls: {
            remote: { alias: 'remote', zip: httpZip, api: httpApi },
          },
        });
        await manager.consumeTypes();
        const archiveOutput = join(output, 'index.d.ts');
        const previousArchive = readFileSync(archiveOutput, 'utf-8');
        downloads.mockClear();
        downloads.mockImplementation(async (url) => {
          if (url === httpApi) throw new Error('Configured API is missing');
          return { data: archive.toBuffer(), headers: {}, status: 200 };
        });

        await expect(manager.consumeTypes()).rejects.toThrow(
          'Configured API is missing',
        );
        expect(downloads.mock.calls.map(([url]) => url)).toEqual([
          httpZip,
          httpApi,
        ]);
        expect(readFileSync(archiveOutput, 'utf-8')).toBe(previousArchive);
        expect(readFileSync(join(output, 'apis.d.ts'), 'utf-8')).toContain(
          'remote/http',
        );
      });

      it('drops an unavailable optional API import while keeping another remote in the index', async () => {
        const downloads = mockDownloads(httpZip, httpApi);
        const manager = createManager(`remote@${manifestUrl}`, {
          remoteTypeUrls: {
            another: { alias: 'another', zip: zipPath, api: apiPath },
          },
        });
        await manager.consumeTypes();
        const hostIndex = join(context, 'types', 'index.d.ts');
        expect(readFileSync(hostIndex, 'utf-8')).toContain(
          './remote/apis.d.ts',
        );
        expect(readFileSync(hostIndex, 'utf-8')).toContain(
          './another/apis.d.ts',
        );
        downloads.mockImplementation(async (url) => {
          if (url === httpApi) throw new Error('Optional API is unavailable');
          return { data: archive.toBuffer(), headers: {}, status: 200 };
        });

        await manager.consumeTypes();

        expect(existsSync(join(output, 'apis.d.ts'))).toBe(false);
        expect(readFileSync(hostIndex, 'utf-8')).not.toContain(
          './remote/apis.d.ts',
        );
        expect(readFileSync(hostIndex, 'utf-8')).toContain(
          './another/apis.d.ts',
        );
        expect(readFileSync(join(output, 'index.d.ts'), 'utf-8')).toBe(
          declaration,
        );
      });

      it.each([false, true])(
        'keeps the newer live update when an older download is held with separate managers=%s',
        async (separateManagers) => {
          const oldUrl = 'https://foo.it/old.zip';
          const newUrl = 'https://foo.it/new.zip';
          const oldArchive = new AdmZip();
          oldArchive.addFile('index.d.ts', Buffer.from(previousDeclaration));
          const oldDownloadStarted = deferred<void>();
          const oldDownload = deferred<utils.FetchResponseLike>();
          const fetchTypes = rs
            .spyOn(utils, 'nativeFetch')
            .mockImplementation(async (url) => {
              if (url === oldUrl) {
                oldDownloadStarted.resolve();
                return oldDownload.promise;
              }
              if (url === newUrl)
                return { data: archive.toBuffer(), headers: {}, status: 200 };
              throw new Error(`Unexpected URL: ${url}`);
            });
          const makeManager = () =>
            createManager(`remote@${manifestUrl}`, {
              consumeAPITypes: false,
              remoteTypeUrls: {
                remote: { alias: 'remote', zip: zipPath, api: '' },
              },
            });
          const manager = makeManager();
          const update = (manager: DTSManager, remoteTarPath: string) =>
            manager.updateTypes({
              remoteName: 'remote',
              remoteTarPath,
              updateMode: UpdateMode.PASSIVE,
            });
          const older = update(manager, oldUrl);
          await oldDownloadStarted.promise;
          const newer = update(
            separateManagers ? makeManager() : manager,
            newUrl,
          );
          await new Promise<void>((resolve) => setImmediate(resolve));
          // Let an overlapping download finish first on implementations that allow it.
          if (fetchTypes.mock.calls.some(([url]) => url === newUrl)) {
            await newer;
          }
          oldDownload.resolve({
            data: oldArchive.toBuffer(),
            headers: {},
            status: 200,
          });
          await Promise.all([older, newer]);

          expect(readFileSync(join(output, 'index.d.ts'), 'utf-8')).toBe(
            declaration,
          );
          expect(fetchTypes.mock.calls.map(([url]) => url)).toEqual([
            oldUrl,
            newUrl,
          ]);
        },
      );

      it('retries a manifest on the next consume after a transient manifest failure', async () => {
        const downloads = mockDownloads(httpZip, httpApi);
        downloads.mockRejectedValueOnce(
          new Error('Manifest is temporarily unavailable'),
        );
        const manager = createManager(`remote@${manifestUrl}`);

        await manager.consumeTypes();
        expect(existsSync(join(output, 'index.d.ts'))).toBe(false);
        await manager.consumeTypes();

        expect(
          downloads.mock.calls.filter(([url]) => url === manifestUrl),
        ).toHaveLength(2);
        expect(readFileSync(join(output, 'index.d.ts'), 'utf-8')).toBe(
          'export type Network = true;',
        );
      });

      it.each([undefined, true])(
        'downloads a dynamic remote once on its first live update with once=%s',
        async (once) => {
          const downloads = mockDownloads(httpZip, httpApi);
          const manager = createManager(`remote@${manifestUrl}`);
          const update = {
            updateMode: UpdateMode.PASSIVE,
            remoteInfo: { name: 'dynamic', alias: 'dynamic', url: manifestUrl },
            once,
          };
          await manager.updateTypes(update);
          if (once) await manager.updateTypes(update);

          expect(downloads.mock.calls.map(([url]) => url)).toEqual([
            manifestUrl,
            httpZip,
            httpApi,
          ]);
          expect(
            readFileSync(join(context, 'types', 'index.d.ts'), 'utf-8'),
          ).toContain('./dynamic/apis.d.ts');
        },
      );

      it('retries a dynamic once update and keeps identical names under independent aliases', async () => {
        const downloads = mockDownloads(httpZip, httpApi);
        const fetchSuccessful = downloads.getMockImplementation();
        if (!fetchSuccessful)
          throw new Error('Missing mocked manifest response');
        let failArchive = true;
        downloads.mockImplementation(async (url, config) => {
          if (url === httpZip && failArchive) {
            failArchive = false;
            throw new Error('Archive is temporarily unavailable');
          }
          return fetchSuccessful(url, config);
        });
        const manager = createManager(`remote@${manifestUrl}`);
        const update = (alias: string) =>
          manager.updateTypes({
            updateMode: UpdateMode.PASSIVE,
            remoteInfo: { name: 'dynamic', alias, url: manifestUrl },
            once: true,
          });

        await update('first');
        expect(existsSync(join(context, 'types', 'first', 'index.d.ts'))).toBe(
          false,
        );
        await update('first');
        await update('second');

        expect(
          readFileSync(join(context, 'types', 'first', 'index.d.ts'), 'utf-8'),
        ).toBe('export type Network = true;');
        expect(
          readFileSync(join(context, 'types', 'second', 'index.d.ts'), 'utf-8'),
        ).toBe('export type Network = true;');
        const index = readFileSync(
          join(context, 'types', 'index.d.ts'),
          'utf-8',
        );
        expect(index).toContain('./first/apis.d.ts');
        expect(index).toContain('./second/apis.d.ts');
      });

      it.each([true, false])(
        'preserves the previous types when a local ZIP is invalid with abortOnError=%s',
        async (abortOnError) => {
          mkdirSync(output, { recursive: true });
          const existing = join(output, 'index.d.ts');
          writeFileSync(existing, previousDeclaration);
          writeFileSync(zipPath, 'not a zip');
          const manager = createManager(`remote@${manifestUrl}`, {
            abortOnError,
            remoteTypeUrls: {
              remote: { alias: 'remote', zip: zipPath, api: '' },
            },
          });

          const result = manager.consumeTypes();
          if (abortOnError) {
            await expect(result).rejects.toThrow(
              /Invalid or unsupported zip format/,
            );
          } else {
            await expect(result).resolves.toBeUndefined();
          }
          expect(readFileSync(existing, 'utf-8')).toBe(previousDeclaration);
        },
      );

      it('preserves previous types when a local ZIP has corrupt entry data', async () => {
        mkdirSync(output, { recursive: true });
        const existing = join(output, 'index.d.ts');
        writeFileSync(existing, previousDeclaration);
        const corruptZip = archive.toBuffer();
        const localHeaderCrcOffset = 14;
        corruptZip.writeUInt32LE(0, localHeaderCrcOffset);
        writeFileSync(zipPath, corruptZip);

        await createManager(`remote@${manifestUrl}`, {
          abortOnError: false,
          remoteTypeUrls: {
            remote: { alias: 'remote', zip: zipPath, api: '' },
          },
        }).consumeTypes();

        expect(readFileSync(existing, 'utf-8')).toBe(previousDeclaration);
      });
    });

    it('consumes the archive and API types from local files without network requests', async () => {
      const localSourceFolder = `${TEST_DIT_DIR}/local-remote-types`;
      const localTypesFolder = `${TEST_DIT_DIR}/@mf-types-dts-test-consume-local-types`;
      const localSourcePath = join(projectRoot, localSourceFolder);
      const localTypesPath = join(projectRoot, localTypesFolder);
      const declaration = 'export declare const local: string;';
      mkdirSync(localSourcePath, { recursive: true });
      const zip = new AdmZip();
      zip.addFile('compiled-types/index.d.ts', Buffer.from(declaration));
      zip.writeZip(join(localSourcePath, '@mf-types.zip'));
      writeFileSync(
        join(localSourcePath, '@mf-types.d.ts'),
        `export type RemoteKeys = '${REMOTE_ALIAS_IDENTIFIER}/index';`,
      );

      const nativeFetchSpy = rs
        .spyOn(utils, 'nativeFetch')
        .mockRejectedValue(new Error('local source must not use network'));
      nativeFetchSpy.mockClear();

      try {
        const localDtsManager = new DTSManager({
          host: {
            ...hostOptions,
            typesFolder: localTypesFolder,
            consumeAPITypes: true,
            moduleFederationConfig: {
              ...hostOptions.moduleFederationConfig,
              remotes: {
                'local-alias': 'localRemote@https://foo.it/mf-manifest.json',
              },
            },
            remoteTypeUrls: {
              localRemote: {
                alias: 'local-alias',
                zip: pathToFileURL(join(localSourcePath, '@mf-types.zip')).href,
                api: `${localSourceFolder}/@mf-types.d.ts`,
              },
            },
          },
        });

        await localDtsManager.consumeTypes();

        expect(nativeFetchSpy).not.toHaveBeenCalled();
        expect(
          readFileSync(
            join(localTypesPath, 'local-alias/compiled-types/index.d.ts'),
            'utf-8',
          ),
        ).toBe(declaration);
        expect(
          readFileSync(join(localTypesPath, 'local-alias/apis.d.ts'), 'utf-8'),
        ).toBe("export type RemoteKeys = 'local-alias/index';");
        expect(
          readFileSync(join(localTypesPath, 'index.d.ts'), 'utf-8'),
        ).toContain("from './local-alias/apis.d.ts'");
      } finally {
        nativeFetchSpy.mockRestore();
      }
    });
  });

  it('update self while updateMode is POSITIVE', async () => {
    const distFolder = join(
      projectRoot,
      TEST_DIT_DIR,
      remoteOptions.typesFolder,
    );

    await dtsManager.updateTypes({
      remoteName: hostOptions.moduleFederationConfig.name,
      remoteTarPath: '',
      updateMode: UpdateMode.POSITIVE,
    });
    expect(
      dirTree(distFolder, {
        exclude: [/node_modules/, /dev-worker/, /plugins/, /server/, ,],
      }),
    ).toMatchObject({
      name: '@mf-types-dts-test',
      children: [
        {
          children: [
            {
              children: [
                {
                  children: [
                    {
                      children: [
                        {
                          children: [
                            {
                              children: [
                                {
                                  name: 'hostPlugin.d.ts',
                                },
                                {
                                  name: 'remotePlugin.d.ts',
                                },
                              ],
                              name: 'configurations',
                            },
                            {
                              name: 'constant.d.ts',
                            },
                            {
                              name: 'index.d.ts',
                            },
                            {
                              children: [
                                {
                                  name: 'DTSManagerOptions.d.ts',
                                },
                                {
                                  name: 'HostOptions.d.ts',
                                },
                                {
                                  name: 'RemoteOptions.d.ts',
                                },
                                {
                                  name: 'TsConfigJson.d.ts',
                                },
                              ],
                              name: 'interfaces',
                            },
                            {
                              children: [
                                {
                                  name: 'DTSManager.d.ts',
                                },
                                {
                                  name: 'DtsWorker.d.ts',
                                },
                                {
                                  name: 'archiveHandler.d.ts',
                                },
                                {
                                  name: 'consumeTypes.d.ts',
                                },
                                {
                                  name: 'generateTypes.d.ts',
                                },
                                {
                                  name: 'generateTypesInChildProcess.d.ts',
                                },
                                {
                                  name: 'typeScriptCompiler.d.ts',
                                },
                                {
                                  name: 'typeScriptResolver.d.ts',
                                },
                                {
                                  name: 'utils.d.ts',
                                },
                              ],
                              name: 'lib',
                            },
                            {
                              children: [
                                {
                                  name: 'expose-rpc.d.ts',
                                },
                                {
                                  name: 'index.d.ts',
                                },
                                {
                                  name: 'rpc-error.d.ts',
                                },
                                {
                                  name: 'rpc-worker.d.ts',
                                },
                                {
                                  name: 'types.d.ts',
                                },
                                {
                                  name: 'wrap-rpc.d.ts',
                                },
                              ],
                              name: 'rpc',
                            },
                          ],
                          name: 'core',
                        },
                      ],
                      name: 'src',
                    },
                  ],
                  name: 'dts-plugin',
                },
              ],
              name: 'packages',
            },
          ],
          name: 'compiled-types',
        },
        {
          name: 'index.d.ts',
        },
      ],
    });
  });

  it('update specific remote while updateMode is PASSIVE', async () => {
    const targetFolder = join(projectRoot, hostOptions.typesFolder);
    rmSync(targetFolder, { recursive: true });
    expect(existsSync(targetFolder)).toEqual(false);

    const distFolder = join(projectRoot, TEST_DIT_DIR, typesFolder);
    const zip = new AdmZip();
    zip.addLocalFolder(distFolder);
    rs.spyOn(utils, 'nativeFetch').mockResolvedValueOnce({
      data: zip.toBuffer(),
      status: 200,
      headers: {},
    } as any);

    await dtsManager.updateTypes({
      remoteName: 'remote',
      remoteTarPath: '',
      updateMode: UpdateMode.PASSIVE,
    });

    expect(
      dirTree(targetFolder, {
        exclude: [/node_modules/, /dev-worker/, /plugins/, /server/],
      }),
    ).toMatchObject({
      name: '@mf-types-dts-test-consume-types',
      children: [
        {
          children: [
            {
              children: [
                {
                  children: [
                    {
                      children: [
                        {
                          children: [
                            {
                              children: [
                                {
                                  children: [
                                    {
                                      name: 'hostPlugin.d.ts',
                                    },
                                    {
                                      name: 'remotePlugin.d.ts',
                                    },
                                  ],
                                  name: 'configurations',
                                },
                                {
                                  name: 'constant.d.ts',
                                },
                                {
                                  name: 'index.d.ts',
                                },
                                {
                                  children: [
                                    {
                                      name: 'DTSManagerOptions.d.ts',
                                    },
                                    {
                                      name: 'HostOptions.d.ts',
                                    },
                                    {
                                      name: 'RemoteOptions.d.ts',
                                    },
                                    {
                                      name: 'TsConfigJson.d.ts',
                                    },
                                  ],
                                  name: 'interfaces',
                                },
                                {
                                  children: [
                                    {
                                      name: 'DTSManager.d.ts',
                                    },
                                    {
                                      name: 'DtsWorker.d.ts',
                                    },
                                    {
                                      name: 'archiveHandler.d.ts',
                                    },
                                    {
                                      name: 'consumeTypes.d.ts',
                                    },
                                    {
                                      name: 'generateTypes.d.ts',
                                    },
                                    {
                                      name: 'generateTypesInChildProcess.d.ts',
                                    },
                                    {
                                      name: 'typeScriptCompiler.d.ts',
                                    },
                                    {
                                      name: 'typeScriptResolver.d.ts',
                                    },
                                    {
                                      name: 'utils.d.ts',
                                    },
                                  ],
                                  name: 'lib',
                                },
                                {
                                  children: [
                                    {
                                      name: 'expose-rpc.d.ts',
                                    },
                                    {
                                      name: 'index.d.ts',
                                    },
                                    {
                                      name: 'rpc-error.d.ts',
                                    },
                                    {
                                      name: 'rpc-worker.d.ts',
                                    },
                                    {
                                      name: 'types.d.ts',
                                    },
                                    {
                                      name: 'wrap-rpc.d.ts',
                                    },
                                  ],
                                  name: 'rpc',
                                },
                              ],
                              name: 'core',
                            },
                          ],
                          name: 'src',
                        },
                      ],
                      name: 'dts-plugin',
                    },
                  ],
                  name: 'packages',
                },
              ],
              name: 'compiled-types',
            },
            {
              name: 'index.d.ts',
            },
          ],
          name: 'remotes',
        },
      ],
    });
  });
});
