import AdmZip from 'adm-zip';
import { lstatSync, renameSync } from 'fs';
import { cp, mkdir, mkdtemp, readFile, rm } from 'fs/promises';
import { basename, dirname, resolve, join } from 'path';

import { HostOptions } from '../interfaces/HostOptions';
import { RemoteOptions } from '../interfaces/RemoteOptions';
import { retrieveMfTypesPath } from './typeScriptCompiler';
import { fileLog } from '../../server';
import { nativeFetch, resolveLocalTypesPath, type TypesSource } from './utils';
import { TsConfigJson } from '../interfaces/TsConfigJson';
import { logger } from '../../server';

const TYPES_ARCHIVE_WORKSPACE_PREFIX = '.mf-types-stage-';

export const isTypesArchiveWorkspace = (source: string) => {
  const name = basename(source);
  return (
    name.startsWith(TYPES_ARCHIVE_WORKSPACE_PREFIX) &&
    /^[a-z0-9]{6}$/i.test(name.slice(TYPES_ARCHIVE_WORKSPACE_PREFIX.length))
  );
};

export const retrieveTypesZipPath = (
  mfTypesPath: string,
  remoteOptions: Required<RemoteOptions>,
) =>
  join(
    mfTypesPath.replace(remoteOptions.typesFolder, ''),
    `${remoteOptions.typesFolder}.zip`,
  );

export const createTypesArchive = async (
  tsConfig: TsConfigJson,
  remoteOptions: Required<RemoteOptions>,
) => {
  const mfTypesPath = retrieveMfTypesPath(tsConfig, remoteOptions);

  const zip = new AdmZip();
  zip.addLocalFolder(mfTypesPath);
  return zip.writeZipPromise(retrieveTypesZipPath(mfTypesPath, remoteOptions));
};

const downloadErrorLogger =
  (destinationFolder: string, fileToDownload: string) => (reason: Error) => {
    throw {
      ...reason,
      message: `Network error: Unable to download federated mocks for '${destinationFolder}' from '${fileToDownload}' because '${reason.message}'`,
    };
  };

export const retrieveTypesArchiveDestinationPath = (
  hostOptions: Required<HostOptions>,
  destinationFolder: string,
) => {
  return resolve(
    hostOptions.context,
    hostOptions.typesFolder,
    destinationFolder,
  );
};

const extractTypesArchive = async (
  hostOptions: Required<HostOptions>,
  destinationPath: string,
  archive: Buffer,
  source: string,
  prepareTypes?: (stagingPath: string) => Promise<void>,
) => {
  const parent = dirname(destinationPath);
  await mkdir(parent, { recursive: true });
  const workspace = await mkdtemp(join(parent, TYPES_ARCHIVE_WORKSPACE_PREFIX));
  const stagedPath = join(workspace, 'types');
  const backupPath = join(workspace, 'previous');
  let preserveBackup = false;
  try {
    await mkdir(stagedPath);
    new AdmZip(archive).extractAllTo(stagedPath, true);
    if (prepareTypes) {
      try {
        await prepareTypes(stagedPath);
      } catch (error) {
        throw new TypesArchivePreparationError(error);
      }
    }

    let installPath = stagedPath;
    if (
      !hostOptions.deleteTypesFolder &&
      lstatSync(destinationPath, { throwIfNoEntry: false })
    ) {
      installPath = join(workspace, 'merged');
      const copyOptions = {
        recursive: true,
        preserveTimestamps: true,
        verbatimSymlinks: true,
      };
      await cp(destinationPath, installPath, copyOptions);
      await cp(stagedPath, installPath, copyOptions);
    }

    // Keep publication and rollback in the same turn as moving the live tree.
    const hadPrevious = Boolean(
      lstatSync(destinationPath, { throwIfNoEntry: false }),
    );
    if (hadPrevious) {
      renameSync(destinationPath, backupPath);
    }
    try {
      renameSync(installPath, destinationPath);
    } catch (error) {
      if (hadPrevious) {
        try {
          renameSync(backupPath, destinationPath);
        } catch (rollbackError) {
          preserveBackup = true;
          throw new AggregateError(
            [error, rollbackError],
            `Unable to restore the previous types from "${backupPath}"`,
          );
        }
      }
      throw error;
    }
    fileLog(
      `zip.extractAllTo success destinationPath: ${destinationPath}; url: ${source}`,
      'downloadTypesArchive',
      'info',
    );
  } finally {
    // A failed rollback leaves the only copy of the previous declarations here.
    if (!preserveBackup) {
      await rm(workspace, { recursive: true, force: true }).catch((error) => {
        fileLog(
          `Unable to remove the types staging directory, ${error}`,
          'downloadTypesArchive',
          'error',
        );
      });
    }
  }
};

export class TypesArchivePreparationError extends Error {
  constructor(readonly originalError: unknown) {
    super(
      originalError instanceof Error
        ? originalError.message
        : String(originalError),
    );
  }
}

export class LocalTypesArchiveError extends Error {
  constructor(readonly originalError: unknown) {
    super(
      originalError instanceof Error
        ? originalError.message
        : String(originalError),
    );
  }
}

async function readLocalTypesArchive(
  hostOptions: Required<HostOptions>,
  destinationFolder: string,
  destinationPath: string,
  source: string,
  prepareTypes?: (stagingPath: string) => Promise<void>,
): Promise<[string, string] | undefined> {
  try {
    const localPath = resolveLocalTypesPath(source, hostOptions.context);
    await extractTypesArchive(
      hostOptions,
      destinationPath,
      await readFile(localPath),
      localPath,
      prepareTypes,
    );
    return [destinationFolder, destinationPath];
  } catch (error) {
    if (error instanceof TypesArchivePreparationError) {
      if (hostOptions.abortOnError !== false) throw error;
      return undefined;
    }
    const failure = new LocalTypesArchiveError(error);
    fileLog(
      `Error during types archive read: ${failure.message}`,
      'downloadTypesArchive',
      'error',
    );
    logger.error(
      `Failed to read types archive from "${source}". Set FEDERATION_DEBUG=true for details.`,
    );
    if (hostOptions.abortOnError !== false) throw failure;
    return undefined;
  }
}

export const downloadTypesArchive = (
  hostOptions: Required<HostOptions>,
  prepareTypes?: (stagingPath: string) => Promise<void>,
) => {
  let retries = 0;
  return async ([destinationFolder, fileToDownload]: [
    string,
    TypesSource,
  ]): Promise<[string, string] | undefined> => {
    const destinationPath = retrieveTypesArchiveDestinationPath(
      hostOptions,
      destinationFolder,
    );

    if (typeof fileToDownload !== 'string') {
      return readLocalTypesArchive(
        hostOptions,
        destinationFolder,
        destinationPath,
        fileToDownload.path,
        prepareTypes,
      );
    }

    while (retries++ < hostOptions.maxRetries) {
      try {
        const url = new URL(fileToDownload).href;
        const response = await nativeFetch(url, {
          responseType: 'arraybuffer',
          timeout: hostOptions.timeout,
          family: hostOptions.family,
        }).catch(downloadErrorLogger(destinationFolder, url));
        if (
          typeof response.headers?.['content-type'] === 'string' &&
          response.headers['content-type'].includes('text/html')
        ) {
          throw new Error(
            `${url} receives invalid content-type: ${response.headers['content-type']}`,
          );
        }

        await extractTypesArchive(
          hostOptions,
          destinationPath,
          Buffer.from(response.data),
          url,
          prepareTypes,
        );
        return [destinationFolder, destinationPath];
      } catch (error: any) {
        if (error instanceof TypesArchivePreparationError) {
          if (hostOptions.abortOnError !== false) throw error;
          return undefined;
        }
        fileLog(
          `Error during types archive download: ${
            error?.message || 'unknown error'
          }`,
          'downloadTypesArchive',
          'error',
        );
        if (retries >= hostOptions.maxRetries) {
          logger.error(
            `Failed to download types archive from "${fileToDownload}". Set FEDERATION_DEBUG=true for details.`,
          );
          if (hostOptions.abortOnError !== false) {
            throw error;
          }
          return undefined;
        }
      }
    }
  };
};
