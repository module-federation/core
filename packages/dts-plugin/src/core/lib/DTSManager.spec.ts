import AdmZip from 'adm-zip';
import dirTree from 'directory-tree';
import { rmSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { pathToFileURL } from 'url';
import { describe, expect, it, rs, beforeAll } from '@rstest/core';
import { DTSManager } from './DTSManager';
import { UpdateMode } from '../../server/constant';
import { REMOTE_ALIAS_IDENTIFIER } from '../constant';
import * as utils from './utils';

const TEST_DIT_DIR = 'dist-test';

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
