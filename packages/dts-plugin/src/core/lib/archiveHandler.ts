import AdmZip from 'adm-zip';
import { resolve, join } from 'path';
import { readFile, rm } from 'fs/promises';

import { HostOptions } from '../interfaces/HostOptions';
import { RemoteOptions } from '../interfaces/RemoteOptions';
import { retrieveMfTypesPath } from './typeScriptCompiler';
import { fileLog } from '../../server';
import {
  isLocalTypesSource,
  nativeFetch,
  resolveLocalTypesPath,
} from './utils';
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
  archive: Buffer,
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

  const zip = new AdmZip(archive);
  zip.extractAllTo(destinationPath, true);
  fileLog(
    `zip.extractAllTo success destinationPath: ${destinationPath}; url: ${source}`,
    'downloadTypesArchive',
    'info',
  );
};

export const downloadTypesArchive = (hostOptions: Required<HostOptions>) => {
  let retries = 0;
  return async ([destinationFolder, fileToDownload]: string[]): Promise<
    [string, string] | undefined
  > => {
    const destinationPath = retrieveTypesArchiveDestinationPath(
      hostOptions,
      destinationFolder,
    );

    // A local archive is read once: retries, the timeout and the
    // content-type check only apply to a network response.
    if (isLocalTypesSource(fileToDownload)) {
      try {
        const localPath = resolveLocalTypesPath(
          fileToDownload,
          hostOptions.context,
        );
        const archive = await readFile(localPath);
        await extractTypesArchive(
          hostOptions,
          destinationPath,
          archive,
          localPath,
        );
        return [destinationFolder, destinationPath];
      } catch (error: any) {
        fileLog(
          `Error during types archive read: ${
            error?.message || 'unknown error'
          }`,
          'downloadTypesArchive',
          'error',
        );
        logger.error(
          `Failed to read types archive from "${fileToDownload}". Set FEDERATION_DEBUG=true for details.`,
        );
        if (hostOptions.abortOnError !== false) {
          throw error;
        }
        return undefined;
      }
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
