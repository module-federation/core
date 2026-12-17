/*
  MIT License http://www.opensource.org/licenses/mit-license.php
  Author Tobias Koppers @sokra
*/

import {
  getRequiredVersionFromDescriptionFile,
  normalizeVersion,
} from '@module-federation/sdk';
import type { ConsumeOptions } from '@module-federation/sdk';
import { normalizeWebpackPath } from '@module-federation/sdk/normalize-webpack-path';
import type { InputFileSystem } from 'webpack/lib/fs/fs';
import type { Compilation } from 'webpack';

const { join, dirname, readJson } = require(
  normalizeWebpackPath('webpack/lib/util/fs'),
) as typeof import('webpack/lib/fs/fs');

const { WebpackError } = require(
  normalizeWebpackPath('webpack'),
) as typeof import('webpack');

export { getRequiredVersionFromDescriptionFile, normalizeVersion };

/** @typedef {{ data: Record<string, any>, path: string }} DescriptionFile */

interface DescriptionFile {
  data: Record<string, any>;
  path: string;
}

/**
 *
 * @param {InputFileSystem} fs file system
 * @param {string} directory directory to start looking into
 * @param {string[]} descriptionFiles possible description filenames
 * @param {function((Error | null)=, {data?: DescriptionFile, path?: string}=, (checkedDescriptionFilePaths: string[])=): void} callback callback
 * @param {function({data: DescriptionFile}=): boolean} satisfiesDescriptionFileData file data compliance check
 * @param {Set<string>} [checkedFilePaths] optional set to track checked file paths
 */
function getDescriptionFile(
  fs: InputFileSystem,
  directory: string,
  descriptionFiles: string[],
  callback: (
    err: Error | null,
    data?: DescriptionFile,
    checkedDescriptionFilePaths?: string[],
  ) => void,
  satisfiesDescriptionFileData?: (data?: DescriptionFile) => boolean,
  checkedFilePaths: Set<string> = new Set<string>(), // Default to a new Set if not provided
) {
  let i = 0;

  // Create an object to hold the function and the shared checkedFilePaths
  const satisfiesDescriptionFileDataInternal = {
    check: satisfiesDescriptionFileData,
    checkedFilePaths: checkedFilePaths, // Use the passed Set instance
  };

  const tryLoadCurrent = () => {
    if (i >= descriptionFiles.length) {
      const parentDirectory = dirname(fs, directory);
      if (!parentDirectory || parentDirectory === directory) {
        return callback(
          null,
          undefined,
          Array.from(satisfiesDescriptionFileDataInternal.checkedFilePaths),
        );
      }
      return getDescriptionFile(
        fs,
        parentDirectory,
        descriptionFiles,
        callback,
        satisfiesDescriptionFileDataInternal.check,
        satisfiesDescriptionFileDataInternal.checkedFilePaths, // Pass the same Set
      );
    }
    const filePath = join(fs, directory, descriptionFiles[i]);
    readJson(fs, filePath, (err, data?: Record<string, any>) => {
      if (err) {
        if ('code' in err && err.code === 'ENOENT') {
          i++;
          return tryLoadCurrent();
        }
        return callback(err);
      }
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        return callback(
          new Error(`Description file ${filePath} is not an object`),
        );
      }
      if (
        typeof satisfiesDescriptionFileDataInternal.check === 'function' &&
        !satisfiesDescriptionFileDataInternal.check({ data, path: filePath })
      ) {
        i++;
        satisfiesDescriptionFileDataInternal.checkedFilePaths.add(filePath);
        return tryLoadCurrent();
      }
      callback(null, { data, path: filePath });
    });
  };
  tryLoadCurrent();
}
export { getDescriptionFile };
export function normalizeConsumeShareOptions(consumeOptions: ConsumeOptions) {
  const {
    requiredVersion = false,
    strictVersion,
    singleton = false,
    eager,
    shareKey,
    shareScope,
    layer,
    treeShakingMode,
  } = consumeOptions;
  return {
    shareConfig: {
      fixedDependencies: false,
      requiredVersion,
      strictVersion,
      singleton,
      eager,
      layer,
    },
    shareScope,
    shareKey,
    treeShakingMode,
  };
}

export function addSingletonFilterWarning(
  compilation: Compilation,
  shareKey: string, // The shareKey or a relevant identifier for the shared module
  filterType: 'include' | 'exclude',
  filterProperty: 'request' | 'version',
  filterValue: string | RegExp,
  moduleRequest: string, // original request that led to this shared module
  moduleResource?: string, // resolved path of the module
): void {
  if (typeof compilation.warnings.push !== 'function') {
    return;
  }
  const filterValueStr =
    filterValue instanceof RegExp ? filterValue.toString() : `"${filterValue}"`;
  const warningMessage = `"singleton: true" is used together with "${filterType}.${filterProperty}: ${filterValueStr}". This might lead to multiple instances of the shared module "${shareKey}" in the shared scope.`;
  const warning = new WebpackError(warningMessage);

  if (moduleResource) {
    warning.file = `shared module ${moduleRequest} -> ${moduleResource}`;
  } else {
    warning.file = `shared module ${moduleRequest}`; // Fallback if resource is not available
  }
  compilation.warnings.push(warning);
}

export function testRequestFilters(
  remainder: string,
  includeRequest?: string | RegExp,
  excludeRequest?: string | RegExp,
): boolean {
  if (
    includeRequest &&
    !(includeRequest instanceof RegExp
      ? includeRequest.test(remainder)
      : remainder === includeRequest)
  ) {
    return false; // Skip if include doesn't match
  }

  if (
    excludeRequest &&
    (excludeRequest instanceof RegExp
      ? excludeRequest.test(remainder)
      : remainder === excludeRequest)
  ) {
    return false; // Skip if exclude matches
  }

  return true; // Process if no filters skip it
}

export function createLookupKeyForSharing(
  request: string,
  layer?: string | null,
): string {
  if (layer) {
    return `(${layer})${request}`;
  }
  return request;
}

export function extractPathAfterNodeModules(filePath: string): string | null {
  // Fast check for 'node_modules' substring
  if (~filePath.indexOf('node_modules')) {
    const nodeModulesIndex = filePath.lastIndexOf('node_modules');
    const result = filePath.substring(nodeModulesIndex + 13); // 13 = 'node_modules/'.length
    return result;
  }
  return null;
}
