import AdmZip from 'adm-zip';
import { resolve, join } from 'path';
import { readFile, rm } from 'fs/promises';

import { HostOptions } from '../interfaces/HostOptions';
import { RemoteOptions } from '../interfaces/RemoteOptions';
import { retrieveMfTypesPath } from './typeScriptCompiler';
import { fileLog } from '../../server';
import { nativeFetch, resolveLocalTypesPath, type TypesSource } from './utils';
import { TsConfigJson } from '../interfaces/TsConfigJson';
import { logger } from '../../server';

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
  archive: Buffer | AdmZip,
  source: string,
) => {
  try {
    if (hostOptions.deleteTypesFolder) {
      await rm(destinationPath, {
        recursive: true,
        force: true,
      });
    }
  } catch (error) {
    fileLog(
      `Unable to remove types folder, ${error}`,
      'downloadTypesArchive',
      'error',
    );
  }

  const zip = Buffer.isBuffer(archive) ? new AdmZip(archive) : archive;
  zip.extractAllTo(destinationPath, true);
  fileLog(
    `zip.extractAllTo success destinationPath: ${destinationPath}; url: ${source}`,
    'downloadTypesArchive',
    'info',
  );
};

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
): Promise<[string, string] | undefined> {
  try {
    const localPath = resolveLocalTypesPath(source, hostOptions.context);
    const archive = new AdmZip(await readFile(localPath));
    if (!archive.test()) {
      throw new Error(`Invalid entry in types archive "${localPath}"`);
    }
    await extractTypesArchive(hostOptions, destinationPath, archive, localPath);
    return [destinationFolder, destinationPath];
  } catch (error) {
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

export const downloadTypesArchive = (hostOptions: Required<HostOptions>) => {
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
        );
        return [destinationFolder, destinationPath];
      } catch (error: any) {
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
