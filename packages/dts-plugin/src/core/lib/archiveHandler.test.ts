import type { HostOptions } from '../interfaces/HostOptions';
import type { RemoteOptions } from '../interfaces/RemoteOptions';
import type { TsConfigJson } from '../interfaces/TsConfigJson';

import AdmZip from 'adm-zip';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
  readFileSync,
} from 'fs';
import { createServer } from 'http';
import type { AddressInfo } from 'net';
import os from 'os';
import { join } from 'path';
import { pathToFileURL } from 'url';
import {
  afterAll,
  beforeEach,
  describe,
  expect,
  it,
  rs,
  MockInstance,
} from '@rstest/core';

import {
  createTypesArchive,
  downloadTypesArchive,
  retrieveTypesArchiveDestinationPath,
  retrieveTypesZipPath,
} from './archiveHandler';
import * as server from '../../server';
import { logger } from '../../server';
import * as utils from './utils';

const realNativeFetch = utils.nativeFetch;

const readTree = (root: string, folder = ''): Record<string, string> =>
  readdirSync(join(root, folder), { withFileTypes: true }).reduce(
    (tree, entry) => {
      const entryPath = folder ? `${folder}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        return { ...tree, ...readTree(root, entryPath) };
      }
      tree[entryPath] = readFileSync(join(root, entryPath)).toString('hex');
      return tree;
    },
    {} as Record<string, string>,
  );

describe('archiveHandler', () => {
  const tmpDir = mkdtempSync(join(os.tmpdir(), 'archive-handler'));
  const basicConfig = JSON.parse(
    readFileSync(join(__dirname, '../../..', './tsconfig.spec.json'), 'utf-8'),
  ) as TsConfigJson;
  const tsConfig: TsConfigJson = {
    ...basicConfig,
    compilerOptions: {
      ...basicConfig.compilerOptions,
      outDir: join(tmpDir, 'typesRemoteFolder', 'compiledTypesFolder'),
    },
  };

  beforeEach(() => {
    rs.clearAllMocks();
    // Clean up and recreate the output directory
    rmSync(tsConfig.compilerOptions.outDir, { recursive: true, force: true });
    mkdirSync(tsConfig.compilerOptions.outDir, { recursive: true });
  });

  afterAll(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  describe('retrieveTypesZipPath', () => {
    it('should correctly construct zip path', () => {
      const mfTypesPath = '/path/to/types/folder';
      const remoteOptions: Required<RemoteOptions> = {
        typesFolder: 'folder',
        moduleFederationConfig: {},
        context: process.cwd(),
        implementation: '',
        hostRemoteTypesFolder: 'remoteTypes',
        compileInChildProcess: false,
        compilerInstance: null,
        generateAPITypes: false,
        extractThirdParty: false,
        extractRemoteTypes: false,
        abortOnError: true,
        additionalFilesToCompile: [],
        compiledTypesFolder: 'compiledTypesFolder',
        tsConfigPath: './tsconfig.spec.json',
        deleteTypesFolder: false,
      };

      const zipPath = retrieveTypesZipPath(mfTypesPath, remoteOptions);
      expect(zipPath).toBe('/path/to/types/folder.zip');
    });

    it('should handle paths with trailing slashes', () => {
      const mfTypesPath = '/path/to/types/folder/';
      const remoteOptions: Required<RemoteOptions> = {
        typesFolder: 'folder',
        moduleFederationConfig: {},
        context: process.cwd(),
        implementation: '',
        hostRemoteTypesFolder: 'remoteTypes',
        compileInChildProcess: false,
        compilerInstance: null,
        generateAPITypes: false,
        extractThirdParty: false,
        extractRemoteTypes: false,
        abortOnError: true,
        additionalFilesToCompile: [],
        compiledTypesFolder: 'compiledTypesFolder',
        tsConfigPath: './tsconfig.spec.json',
        deleteTypesFolder: false,
      };

      const zipPath = retrieveTypesZipPath(mfTypesPath, remoteOptions);
      expect(zipPath).toBe('/path/to/types/folder.zip');
    });

    it('should handle paths with multiple levels', () => {
      const hostOptions: Required<HostOptions> = {
        context: '/base/path',
        typesFolder: 'types/nested',
        moduleFederationConfig: {},
        implementation: '',
        runtimePkgs: [],
        abortOnError: true,
        remoteTypesFolder: 'remoteTypes',
        deleteTypesFolder: false,
        maxRetries: 3,
        consumeAPITypes: false,
      };

      const path = retrieveTypesArchiveDestinationPath(
        hostOptions,
        'remote1/v1',
      );
      expect(path).toBe('/base/path/types/nested/remote1/v1');
    });
  });

  describe('retrieveTypesArchiveDestinationPath', () => {
    it('should correctly construct destination path', () => {
      const hostOptions: Required<HostOptions> = {
        context: '/base',
        typesFolder: 'types',
        moduleFederationConfig: {},
        implementation: '',
        runtimePkgs: [],
        abortOnError: true,
        remoteTypesFolder: 'remoteTypes',
        deleteTypesFolder: false,
        maxRetries: 3,
        consumeAPITypes: false,
      };

      const path = retrieveTypesArchiveDestinationPath(hostOptions, 'remote1');
      expect(path).toBe('/base/types/remote1');
    });
  });

  describe('createTypesArchive', () => {
    const remoteOptions: Required<RemoteOptions> = {
      additionalFilesToCompile: [],
      compiledTypesFolder: 'compiledTypesFolder',
      typesFolder: 'typesRemoteFolder',
      moduleFederationConfig: {},
      tsConfigPath: './tsconfig.spec.json',
      deleteTypesFolder: false,
      context: process.cwd(),
      implementation: '',
      hostRemoteTypesFolder: 'remoteTypes',
      compileInChildProcess: false,
      compilerInstance: null,
      generateAPITypes: false,
      extractThirdParty: false,
      extractRemoteTypes: false,
      abortOnError: true,
    };

    it('should correctly create archive with type definitions', async () => {
      // Create a sample type definition file
      const typePath = join(tsConfig.compilerOptions.outDir, 'sample.d.ts');
      writeFileSync(typePath, 'export declare const foo: string;');

      const archivePath = join(tmpDir, `${remoteOptions.typesFolder}.zip`);
      const archiveCreated = await createTypesArchive(tsConfig, remoteOptions);

      expect(archiveCreated).toBeTruthy();
      expect(existsSync(archivePath)).toBeTruthy();

      // Verify archive contents - only check .d.ts files
      const zip = new AdmZip(archivePath);
      const dtsEntries = zip
        .getEntries()
        .filter((entry) => entry.entryName.endsWith('.d.ts'));
      expect(dtsEntries).toHaveLength(1);
      // The entry name includes the compiledTypesFolder since that's how it's stored in the archive
      expect(dtsEntries[0].entryName).toBe('compiledTypesFolder/sample.d.ts');
      expect(dtsEntries[0].getData().toString()).toBe(
        'export declare const foo: string;',
      );
    });

    it('should throw error for non-existent outDir', async () => {
      const invalidConfig: TsConfigJson = {
        ...tsConfig,
        compilerOptions: {
          ...tsConfig.compilerOptions,
          outDir: '/foo',
        },
      };

      await expect(
        createTypesArchive(invalidConfig, remoteOptions),
      ).rejects.toThrowError();
    });

    it('should handle empty type definitions directory', async () => {
      const archivePath = join(tmpDir, `${remoteOptions.typesFolder}.zip`);
      const archiveCreated = await createTypesArchive(tsConfig, remoteOptions);

      expect(archiveCreated).toBeTruthy();
      expect(existsSync(archivePath)).toBeTruthy();

      // Only check for .d.ts files
      const zip = new AdmZip(archivePath);
      const dtsEntries = zip
        .getEntries()
        .filter((entry) => entry.entryName.endsWith('.d.ts'));
      expect(dtsEntries).toHaveLength(0);
    });

    it('should handle archive with nested directory structure', async () => {
      // Create nested directories with type definitions
      const nestedPath = join(tsConfig.compilerOptions.outDir, 'nested/deep');
      mkdirSync(nestedPath, { recursive: true });
      writeFileSync(
        join(nestedPath, 'nested.d.ts'),
        'export declare const nested: boolean;',
      );

      const archivePath = join(tmpDir, `${remoteOptions.typesFolder}.zip`);
      const archiveCreated = await createTypesArchive(tsConfig, remoteOptions);

      expect(archiveCreated).toBeTruthy();
      expect(existsSync(archivePath)).toBeTruthy();

      // Verify archive contents including nested structure
      const zip = new AdmZip(archivePath);
      const dtsEntries = zip
        .getEntries()
        .filter((entry) => entry.entryName.endsWith('.d.ts'));
      expect(dtsEntries).toHaveLength(1);
      expect(dtsEntries[0].entryName).toBe(
        'compiledTypesFolder/nested/deep/nested.d.ts',
      );
      expect(dtsEntries[0].getData().toString()).toBe(
        'export declare const nested: boolean;',
      );
    });
  });

  describe('downloadTypesArchive', () => {
    const hostOptions: Required<HostOptions> = {
      moduleFederationConfig: {},
      typesFolder: tmpDir,
      remoteTypesFolder: tmpDir,
      deleteTypesFolder: true,
      maxRetries: 3,
      implementation: '',
      context: process.cwd(),
      abortOnError: true,
      consumeAPITypes: false,
      runtimePkgs: [],
    };

    const destinationFolder = 'typesHostFolder';
    const fileToDownload = 'https://foo.it';

    beforeEach(() => {
      // Clean up and recreate the destination folder
      const archivePath = join(tmpDir, destinationFolder);
      rmSync(archivePath, { recursive: true, force: true });
      mkdirSync(archivePath, { recursive: true });
    });

    it('should correctly extract downloaded archive with type definitions', async () => {
      const archivePath = join(tmpDir, destinationFolder);
      const zip = new AdmZip();

      // Add sample type definition to the archive
      zip.addFile(
        'sample.d.ts',
        Buffer.from('export declare const bar: number;'),
      );

      const nativeFetchMock = rs
        .spyOn(utils, 'nativeFetch')
        .mockResolvedValueOnce({
          data: zip.toBuffer(),
          status: 200,
          headers: {},
        } as any);

      const result = await downloadTypesArchive(hostOptions)([
        destinationFolder,
        fileToDownload,
      ]);

      expect(result).toEqual([destinationFolder, archivePath]);
      expect(existsSync(join(archivePath, 'sample.d.ts'))).toBeTruthy();
      expect(nativeFetchMock).toHaveBeenCalledTimes(1);
      const [[url, options]] = nativeFetchMock.mock.calls;
      expect(url).toBe(new URL(fileToDownload).href);
      expect(options.responseType).toBe('arraybuffer');
    });

    it('should retry on network failure up to maxRetries', async () => {
      const error = new Error('Network error');
      const nativeFetchMock = rs
        .spyOn(utils, 'nativeFetch')
        .mockRejectedValue(error);

      await expect(() =>
        downloadTypesArchive(hostOptions)([destinationFolder, fileToDownload]),
      ).rejects.toThrowError(/Network error/);

      expect(nativeFetchMock).toHaveBeenCalledTimes(hostOptions.maxRetries);
    });

    it('should handle empty archives gracefully', async () => {
      const archivePath = join(tmpDir, destinationFolder);
      const zip = new AdmZip();
      // Add an empty directory to the archive
      zip.addFile('.keep', Buffer.from(''));
      rs.spyOn(utils, 'nativeFetch').mockResolvedValueOnce({
        data: zip.toBuffer(),
        status: 200,
        headers: {},
      } as any);

      const result = await downloadTypesArchive(hostOptions)([
        destinationFolder,
        fileToDownload,
      ]);

      expect(result).toEqual([destinationFolder, archivePath]);
      expect(existsSync(archivePath)).toBeTruthy();
      expect(existsSync(join(archivePath, '.keep'))).toBeTruthy();
    });

    it('should clean up existing folder when deleteTypesFolder is true', async () => {
      const archivePath = join(tmpDir, destinationFolder);
      writeFileSync(join(archivePath, 'old.d.ts'), 'old content');

      const zip = new AdmZip();
      zip.addFile('new.d.ts', Buffer.from('new content'));
      rs.spyOn(utils, 'nativeFetch').mockResolvedValueOnce({
        data: zip.toBuffer(),
        status: 200,
        headers: {},
      } as any);

      await downloadTypesArchive(hostOptions)([
        destinationFolder,
        fileToDownload,
      ]);

      expect(existsSync(join(archivePath, 'old.d.ts'))).toBeFalsy();
      expect(existsSync(join(archivePath, 'new.d.ts'))).toBeTruthy();
    });

    it('should preserve existing folder when deleteTypesFolder is false', async () => {
      const options: Required<HostOptions> = {
        ...hostOptions,
        deleteTypesFolder: false,
      };
      const archivePath = join(tmpDir, destinationFolder);
      writeFileSync(join(archivePath, 'old.d.ts'), 'old content');
      writeFileSync(join(archivePath, 'updated.d.ts'), 'previous content');

      const zip = new AdmZip();
      zip.addFile('new.d.ts', Buffer.from('new content'));
      zip.addFile('updated.d.ts', Buffer.from('updated content'));
      rs.spyOn(utils, 'nativeFetch').mockResolvedValueOnce({
        data: zip.toBuffer(),
        status: 200,
        headers: {},
      } as any);

      await downloadTypesArchive(options)([destinationFolder, fileToDownload]);

      expect(existsSync(join(archivePath, 'old.d.ts'))).toBeTruthy();
      expect(existsSync(join(archivePath, 'new.d.ts'))).toBeTruthy();
      expect(readFileSync(join(archivePath, 'updated.d.ts'), 'utf-8')).toBe(
        'updated content',
      );
    });

    it('leaves the previous declarations and skips retries when preparation fails', async () => {
      const archivePath = join(tmpDir, destinationFolder);
      writeFileSync(join(archivePath, 'old.d.ts'), 'old content');
      const zip = new AdmZip();
      zip.addFile('new.d.ts', Buffer.from('new content'));
      const nativeFetchMock = rs.spyOn(utils, 'nativeFetch').mockResolvedValue({
        data: zip.toBuffer(),
        status: 200,
        headers: {},
      } as any);
      const prepareTypes = rs.fn(async (stagingPath: string) => {
        expect(readFileSync(join(stagingPath, 'new.d.ts'), 'utf-8')).toBe(
          'new content',
        );
        throw new Error('prepare failed');
      });

      await expect(
        downloadTypesArchive(
          hostOptions,
          prepareTypes,
        )([destinationFolder, fileToDownload]),
      ).rejects.toThrow(/prepare failed/);

      expect(nativeFetchMock).toHaveBeenCalledTimes(1);
      expect(prepareTypes).toHaveBeenCalledTimes(1);
      expect(readdirSync(archivePath)).toEqual(['old.d.ts']);
    });

    it('should continue without error when abortOnError is false', async () => {
      const options: Required<HostOptions> = {
        ...hostOptions,
        abortOnError: false,
      };
      const nativeFetchMock = rs
        .spyOn(utils, 'nativeFetch')
        .mockRejectedValue(new Error('Network error'));

      const result = await downloadTypesArchive(options)([
        destinationFolder,
        fileToDownload,
      ]);

      expect(result).toBeUndefined();
      expect(nativeFetchMock).toHaveBeenCalledTimes(options.maxRetries);
    });

    it('should handle malformed zip data', async () => {
      rs.spyOn(utils, 'nativeFetch').mockResolvedValueOnce({
        data: Buffer.from('not a valid zip file'),
        status: 200,
        headers: {},
      } as any);

      await expect(() =>
        downloadTypesArchive(hostOptions)([destinationFolder, fileToDownload]),
      ).rejects.toThrow(/Network error: Unable to download federated mocks/);
    });

    describe('local source', () => {
      const sourceFolder = join(tmpDir, 'local remote');
      const archiveFile = join(sourceFolder, '@mf-types.zip');
      const archivePath = join(tmpDir, destinationFolder);
      const archiveEntries: Record<string, Buffer> = {
        'sample.d.ts': Buffer.from('export declare const bar: number;'),
        'compiled-types/nested/deep.d.ts': Buffer.from(
          'export declare const deep: string;\n',
        ),
        'compiled-types/empty.d.ts': Buffer.from(''),
        'compiled-types/bytes.bin': Buffer.from([0, 255, 13, 10, 128]),
      };
      const expectedTree = Object.fromEntries(
        Object.entries(archiveEntries).map(([name, content]) => [
          name,
          content.toString('hex'),
        ]),
      );
      let nativeFetchMock: MockInstance<typeof utils.nativeFetch>;
      let fileLogSpy: MockInstance<typeof server.fileLog>;
      const readFailures = () =>
        fileLogSpy.mock.calls.filter(([message]) =>
          message.startsWith('Error during types archive read'),
        );

      beforeEach(() => {
        rmSync(sourceFolder, { recursive: true, force: true });
        mkdirSync(sourceFolder, { recursive: true });
        const zip = new AdmZip();
        Object.entries(archiveEntries).forEach(([name, content]) => {
          zip.addFile(name, content);
        });
        zip.writeZip(archiveFile);
        nativeFetchMock = rs
          .spyOn(utils, 'nativeFetch')
          .mockRejectedValue(new Error('local source must not use network'));
        fileLogSpy = rs.spyOn(server, 'fileLog');
      });

      it('should extract an archive from a file URL', async () => {
        const fileUrl = pathToFileURL(archiveFile).href;
        expect(fileUrl).toContain('local%20remote');

        const result = await downloadTypesArchive(hostOptions)([
          destinationFolder,
          { path: fileUrl },
        ]);

        expect(result).toEqual([destinationFolder, archivePath]);
        expect(readTree(archivePath)).toEqual(expectedTree);
        expect(nativeFetchMock).not.toHaveBeenCalled();
      });

      it('should extract an archive from an absolute path', async () => {
        const result = await downloadTypesArchive(hostOptions)([
          destinationFolder,
          { path: archiveFile },
        ]);

        expect(result).toEqual([destinationFolder, archivePath]);
        expect(readTree(archivePath)).toEqual(expectedTree);
        expect(nativeFetchMock).not.toHaveBeenCalled();
      });

      it('should not apply maxRetries to a local source', async () => {
        const result = await downloadTypesArchive({
          ...hostOptions,
          maxRetries: 0,
        })([destinationFolder, { path: archiveFile }]);

        expect(result).toEqual([destinationFolder, archivePath]);
        expect(readTree(archivePath)).toEqual(expectedTree);
      });

      it('should resolve a relative path against the host context', async () => {
        const result = await downloadTypesArchive({
          ...hostOptions,
          context: tmpDir,
        })([destinationFolder, { path: './local remote/@mf-types.zip' }]);

        expect(result).toEqual([destinationFolder, archivePath]);
        expect(readTree(archivePath)).toEqual(expectedTree);
        expect(nativeFetchMock).not.toHaveBeenCalled();
      });

      it('should produce the same tree as the HTTP source', async () => {
        const httpFolder = 'typesHostFolderHttp';
        const httpPath = join(tmpDir, httpFolder);
        [archivePath, httpPath].forEach((folder) => {
          mkdirSync(folder, { recursive: true });
          writeFileSync(join(folder, 'stale.d.ts'), 'stale content');
        });
        nativeFetchMock.mockImplementation(realNativeFetch as any);
        const server = createServer((_request, response) => {
          response.writeHead(200, { 'content-type': 'application/zip' });
          response.end(readFileSync(archiveFile));
        });
        await new Promise<void>((done) =>
          server.listen(0, '127.0.0.1', () => done()),
        );
        const { port } = server.address() as AddressInfo;

        try {
          const httpUrl = `http://127.0.0.1:${port}/@mf-types.zip`;
          await downloadTypesArchive(hostOptions)([httpFolder, httpUrl]);
          expect(nativeFetchMock).toHaveBeenCalledTimes(1);

          await downloadTypesArchive(hostOptions)([
            destinationFolder,
            { path: pathToFileURL(archiveFile).href },
          ]);
          expect(nativeFetchMock).toHaveBeenCalledTimes(1);

          expect(readTree(httpPath)).toEqual(expectedTree);
          expect(readTree(archivePath)).toEqual(readTree(httpPath));
        } finally {
          await new Promise((done) => server.close(done));
          rmSync(httpPath, { recursive: true, force: true });
        }
      });

      it('should fail once when the file is missing', async () => {
        const missingFile = join(sourceFolder, 'missing.zip');
        writeFileSync(join(archivePath, 'old.d.ts'), 'old content');
        const errorLogger = rs
          .spyOn(logger, 'error')
          .mockImplementation(() => undefined);

        await expect(() =>
          downloadTypesArchive(hostOptions)([
            destinationFolder,
            { path: pathToFileURL(missingFile).href },
          ]),
        ).rejects.toThrow(/ENOENT/);

        expect(readFailures()).toHaveLength(1);
        expect(errorLogger).toHaveBeenCalledTimes(1);
        expect(errorLogger.mock.calls[0][0]).toContain(
          'Failed to read types archive from',
        );
        expect(existsSync(join(archivePath, 'old.d.ts'))).toBeTruthy();
        expect(nativeFetchMock).not.toHaveBeenCalled();
      });

      it('should continue without error for a missing file when abortOnError is false', async () => {
        const errorLogger = rs
          .spyOn(logger, 'error')
          .mockImplementation(() => undefined);

        const result = await downloadTypesArchive({
          ...hostOptions,
          abortOnError: false,
        })([
          destinationFolder,
          { path: pathToFileURL(join(sourceFolder, 'missing.zip')).href },
        ]);

        expect(result).toBeUndefined();
        expect(errorLogger).toHaveBeenCalledTimes(1);
        expect(nativeFetchMock).not.toHaveBeenCalled();
      });

      it('should fail once when the file is not a zip', async () => {
        const invalidFile = join(sourceFolder, 'invalid.zip');
        writeFileSync(invalidFile, 'not a valid zip file');
        const errorLogger = rs
          .spyOn(logger, 'error')
          .mockImplementation(() => undefined);

        await expect(() =>
          downloadTypesArchive(hostOptions)([
            destinationFolder,
            { path: invalidFile },
          ]),
        ).rejects.toThrow(/Invalid or unsupported zip format/);

        expect(readFailures()).toHaveLength(1);
        expect(errorLogger).toHaveBeenCalledTimes(1);
        expect(nativeFetchMock).not.toHaveBeenCalled();
      });

      it('preserves existing declarations when extracting a valid archive fails', async () => {
        writeFileSync(join(archivePath, 'old.d.ts'), 'old content');
        const zip = new AdmZip();
        zip.addFile('new.d.ts', Buffer.from('new content'));
        zip.addFile(
          `${'x'.repeat(300)}.d.ts`,
          Buffer.from('cannot be written'),
        );
        zip.writeZip(archiveFile);

        await expect(
          downloadTypesArchive(hostOptions)([
            destinationFolder,
            { path: archiveFile },
          ]),
        ).rejects.toThrow();

        expect(readdirSync(archivePath)).toEqual(['old.d.ts']);
        expect(readFileSync(join(archivePath, 'old.d.ts'), 'utf-8')).toBe(
          'old content',
        );
      });

      it('restores the previous declarations when installing the staged directory fails', async () => {
        writeFileSync(join(archivePath, 'old.d.ts'), 'old content');
        const originalContents = readdirSync(tmpDir).sort();

        await expect(
          downloadTypesArchive(hostOptions, async (stagingPath) => {
            expect(readTree(stagingPath)).toEqual(expectedTree);
            rmSync(stagingPath, { recursive: true });
          })([destinationFolder, { path: archiveFile }]),
        ).rejects.toThrow(/ENOENT/);

        expect(readFileSync(join(archivePath, 'old.d.ts'), 'utf-8')).toBe(
          'old content',
        );
        expect(readdirSync(tmpDir).sort()).toEqual(originalContents);
      });
    });
  });
});
