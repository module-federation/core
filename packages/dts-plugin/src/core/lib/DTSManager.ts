import path from 'path';
import { cp, mkdir, readFile, rm } from 'fs/promises';
import fs from 'fs';
import {
  MANIFEST_EXT,
  Manifest,
  inferAutoPublicPath,
} from '@module-federation/sdk';
import { ThirdPartyExtractor } from '@module-federation/third-party-dts-extractor';

import { retrieveRemoteConfig } from '../configurations/remotePlugin';
import {
  createTypesArchive,
  downloadTypesArchive,
  isTypesArchiveWorkspace,
  LocalTypesArchiveError,
  retrieveTypesArchiveDestinationPath,
  TypesArchivePreparationError,
} from './archiveHandler';
import {
  compileTs,
  retrieveMfAPITypesPath,
  retrieveMfTypesPath,
} from './typeScriptCompiler';
import {
  retrieveHostConfig,
  retrieveRemoteInfo,
} from '../configurations/hostPlugin';
import { DTSManagerOptions } from '../interfaces/DTSManagerOptions';
import { HostOptions, RemoteInfo } from '../interfaces/HostOptions';
import {
  REMOTE_API_TYPES_FILE_NAME,
  REMOTE_ALIAS_IDENTIFIER,
  HOST_API_TYPES_FILE_NAME,
} from '../constant';
import { fileLog, logger } from '../../server';
import {
  nativeFetch,
  cloneDeepOptions,
  isDebugMode,
  getTypesSource,
  resolveLocalTypesPath,
  withDefaultProtocol,
} from './utils';
import { UpdateMode } from '../../server/constant';

export const MODULE_DTS_MANAGER_IDENTIFIER = 'MF DTS Manager';

// CommonJS and ESM consumers can publish to the same directory.
const refreshQueueKey = Symbol.for(
  'module-federation.dts.pendingTypeRefreshes',
);
const dtsGlobal = globalThis as typeof globalThis & {
  [refreshQueueKey]?: Map<string, Promise<unknown>>;
};
const pendingTypeRefreshes = (dtsGlobal[refreshQueueKey] ??= new Map());

interface UpdateTypesOptions {
  updateMode: UpdateMode;
  remoteName?: string;
  remoteTarPath?: string;
  remoteInfo?: RemoteInfo;
  once?: boolean;
}

class DTSManager {
  options: DTSManagerOptions;
  runtimePkgs: string[];
  remoteAliasMap: Record<string, Required<RemoteInfo>>;
  loadedRemoteAPIAlias: Set<string>;
  extraOptions: Record<string, any>;
  updatedRemoteInfos: Record<string, Required<RemoteInfo>>;
  constructor(options: DTSManagerOptions) {
    this.options = cloneDeepOptions(options);
    this.runtimePkgs = [
      '@module-federation/runtime',
      '@module-federation/enhanced/runtime',
      '@module-federation/runtime-tools',
    ];
    this.loadedRemoteAPIAlias = new Set();
    this.remoteAliasMap = {};
    this.extraOptions = options?.extraOptions || {};
    this.updatedRemoteInfos = {};
  }

  generateAPITypes(mapComponentsToExpose: Record<string, string>) {
    const exposePaths: Set<string> = new Set();
    const packageType = Object.keys(mapComponentsToExpose).reduce(
      (sum: string, exposeKey: string) => {
        const exposePath = path
          .join(REMOTE_ALIAS_IDENTIFIER, exposeKey)
          .split(path.sep) // Windows platform-specific file system path fix
          .join('/');
        exposePaths.add(`'${exposePath}'`);
        const curType = `T extends '${exposePath}' ? typeof import('${exposePath}') :`;
        sum = curType + sum;
        return sum;
      },
      'any;',
    );
    const exposePathKeys = [...exposePaths].join(' | ');

    return `
    export type RemoteKeys = ${exposePathKeys};
    type PackageType<T> = ${packageType}`;
  }

  async extractRemoteTypes(options: ReturnType<typeof retrieveRemoteConfig>) {
    const { remoteOptions, tsConfig } = options;

    if (!remoteOptions.extractRemoteTypes) {
      return;
    }

    let hasRemotes = false;
    const remotes = remoteOptions.moduleFederationConfig.remotes;
    if (remotes) {
      if (Array.isArray(remotes)) {
        hasRemotes = Boolean(remotes.length);
      } else if (typeof remotes === 'object') {
        hasRemotes = Boolean(Object.keys(remotes).length);
      }
    }

    const mfTypesPath = retrieveMfTypesPath(tsConfig, remoteOptions);

    if (hasRemotes && this.options.host) {
      try {
        const { hostOptions } = retrieveHostConfig(this.options.host);
        const remoteTypesFolder = path.resolve(
          hostOptions.context,
          hostOptions.typesFolder,
        );

        const targetDir = path.join(mfTypesPath, 'node_modules');
        if (fs.existsSync(remoteTypesFolder)) {
          const targetFolder = path.resolve(remoteOptions.context, targetDir);
          await mkdir(targetFolder, { recursive: true });
          await cp(remoteTypesFolder, targetFolder, {
            recursive: true,
            force: true,
            filter: (source) =>
              source === remoteTypesFolder || !isTypesArchiveWorkspace(source),
          });
        }
      } catch (err) {
        if (this.options.host?.abortOnError === false) {
          fileLog(
            `Unable to copy remote types, ${err}`,
            'extractRemoteTypes',
            'error',
          );
        } else {
          throw err;
        }
      }
    }
  }

  // it must execute after consumeTypes
  async generateTypes() {
    try {
      const { options } = this;
      if (!options.remote) {
        throw new Error(
          'options.remote is required if you want to generateTypes',
        );
      }

      const { remoteOptions, tsConfig, mapComponentsToExpose } =
        retrieveRemoteConfig(options.remote);

      if (!Object.keys(mapComponentsToExpose).length) {
        return;
      }

      if (!tsConfig.files?.length) {
        logger.info('No type files to compile, skip');
        return;
      }

      if (tsConfig.compilerOptions.tsBuildInfoFile) {
        try {
          const tsBuildInfoFile = path.resolve(
            remoteOptions.context,
            tsConfig.compilerOptions.tsBuildInfoFile,
          );
          const mfTypesPath = retrieveMfTypesPath(tsConfig, remoteOptions);
          if (!fs.existsSync(mfTypesPath)) {
            fs.rmSync(tsBuildInfoFile, { force: true });
          }
        } catch (e) {
          //noop
        }
      }

      await this.extractRemoteTypes({
        remoteOptions,
        tsConfig,
        mapComponentsToExpose,
      });

      await compileTs(mapComponentsToExpose, tsConfig, remoteOptions);

      await createTypesArchive(tsConfig, remoteOptions);

      let apiTypesPath = '';
      if (remoteOptions.generateAPITypes) {
        const apiTypes = this.generateAPITypes(mapComponentsToExpose);
        apiTypesPath = retrieveMfAPITypesPath(tsConfig, remoteOptions);
        fs.writeFileSync(apiTypesPath, apiTypes);
      }
      try {
        if (remoteOptions.deleteTypesFolder) {
          await rm(retrieveMfTypesPath(tsConfig, remoteOptions), {
            recursive: true,
            force: true,
          });
        }
      } catch (err) {
        if (isDebugMode()) {
          console.error(err);
        }
      }
      logger.success('Federated types created correctly');
    } catch (error) {
      if (this.options.remote?.abortOnError === false) {
        if (this.options.displayErrorInTerminal) {
          logger.error(error);
        }
      } else {
        throw error;
      }
    }
  }

  async requestRemoteManifest(
    remoteInfo: RemoteInfo,
    hostOptions: Required<HostOptions>,
  ): Promise<Required<RemoteInfo>> {
    try {
      if (!remoteInfo.url.includes(MANIFEST_EXT)) {
        return remoteInfo as Required<RemoteInfo>;
      }
      if (remoteInfo.zipUrl) {
        return remoteInfo as Required<RemoteInfo>;
      }
      const url = withDefaultProtocol(remoteInfo.url);
      const res = await nativeFetch(url, {
        timeout: hostOptions.timeout,
        family: hostOptions.family,
      });
      const manifestJson = res.data as unknown as Manifest;
      if (!manifestJson.metaData.types.zip) {
        throw new Error(`Can not get ${remoteInfo.name}'s types archive url!`);
      }
      let publicPath;

      if ('publicPath' in manifestJson.metaData) {
        publicPath = manifestJson.metaData.publicPath;
      } else {
        const getPublicPath = new Function(manifestJson.metaData.getPublicPath);

        if (manifestJson.metaData.getPublicPath.startsWith('function')) {
          publicPath = getPublicPath()();
        } else {
          publicPath = getPublicPath();
        }
      }

      if (publicPath === 'auto') {
        publicPath = inferAutoPublicPath(url);
      }

      const base = withDefaultProtocol(publicPath);
      const normalizedPublicPath = base.endsWith('/') ? base : `${base}/`;

      remoteInfo.zipUrl = new URL(
        manifestJson.metaData.types.zip,
        normalizedPublicPath,
      ).href;
      if (remoteInfo.apiTypeUrl) {
        return remoteInfo as Required<RemoteInfo>;
      }
      if (!manifestJson.metaData.types.api) {
        console.warn(`Can not get ${remoteInfo.name}'s api types url!`);
        remoteInfo.apiTypeUrl = '';
        return remoteInfo as Required<RemoteInfo>;
      }
      remoteInfo.apiTypeUrl = new URL(
        manifestJson.metaData.types.api,
        normalizedPublicPath,
      ).href;
      return remoteInfo as Required<RemoteInfo>;
    } catch (_err) {
      fileLog(
        `fetch manifest failed, ${_err}, ${remoteInfo.name} will be ignored`,
        'requestRemoteManifest',
        'error',
      );
      return remoteInfo as Required<RemoteInfo>;
    }
  }

  async consumeTargetRemotes(
    hostOptions: Required<HostOptions>,
    remoteInfo: Required<RemoteInfo>,
    prepareTypes?: (stagingPath: string) => Promise<void>,
  ) {
    if (!remoteInfo.zipUrl) {
      throw new Error(`Can not get ${remoteInfo.name}'s types archive url!`);
    }
    const typesDownloader = downloadTypesArchive(hostOptions, prepareTypes);
    return typesDownloader([
      remoteInfo.alias,
      getTypesSource(hostOptions, remoteInfo.name, 'zip', remoteInfo.zipUrl),
    ]);
  }

  async downloadAPITypes(
    remoteInfo: Required<RemoteInfo>,
    destinationPath: string,
    hostOptions: Required<HostOptions>,
    staging = false,
  ) {
    const { apiTypeUrl } = remoteInfo;
    if (!apiTypeUrl) {
      return;
    }
    const logFailure = (error: unknown) => {
      fileLog(
        `Unable to download "${remoteInfo.name}" api types, ${error}`,
        'downloadAPITypes',
        'error',
      );
    };
    let apiTypes: string;
    try {
      apiTypes = await this.fetchAPITypes(remoteInfo, hostOptions);
    } catch (error) {
      logFailure(error);
      const remoteTypeUrls = hostOptions?.remoteTypeUrls;
      if (
        staging &&
        typeof remoteTypeUrls === 'object' &&
        remoteTypeUrls?.[remoteInfo.name]?.api === apiTypeUrl
      ) {
        throw error;
      }
      return;
    }
    try {
      const filePath = path.join(destinationPath, REMOTE_API_TYPES_FILE_NAME);
      if (staging) {
        fs.rmSync(filePath, { force: true });
        fs.writeFileSync(filePath, apiTypes, { flag: 'wx' });
      } else {
        fs.writeFileSync(filePath, apiTypes);
      }
      const existed = this.loadedRemoteAPIAlias.has(remoteInfo.alias);
      if (!staging) {
        this.loadedRemoteAPIAlias.add(remoteInfo.alias);
      }
      fileLog(`success`, 'downloadAPITypes', 'info');
      return existed;
    } catch (error) {
      logFailure(error);
      if (staging) {
        throw error;
      }
    }
  }

  private async fetchAPITypes(
    remoteInfo: Required<RemoteInfo>,
    hostOptions: Required<HostOptions>,
  ) {
    const source = getTypesSource(
      hostOptions,
      remoteInfo.name,
      'api',
      remoteInfo.apiTypeUrl,
    );
    let apiTypes: string;
    if (typeof source === 'string') {
      const response = await nativeFetch(source, {
        timeout: hostOptions.timeout,
        family: hostOptions.family,
      });
      apiTypes = response.data as string;
    } else {
      apiTypes = await readFile(
        resolveLocalTypesPath(source.path, hostOptions.context),
        'utf-8',
      );
    }
    return apiTypes.replaceAll(REMOTE_ALIAS_IDENTIFIER, remoteInfo.alias);
  }

  consumeAPITypes(hostOptions: Required<HostOptions>) {
    const typesPath = path.resolve(
      hostOptions.context,
      hostOptions.typesFolder,
    );
    const apiTypeFileName = path.join(typesPath, HOST_API_TYPES_FILE_NAME);
    const apiImportSuffix = `/${REMOTE_API_TYPES_FILE_NAME}`;
    let hasGeneratedImports = false;
    try {
      const existedFile = fs.readFileSync(apiTypeFileName, 'utf-8');
      const existedImports = new ThirdPartyExtractor({
        destDir: '',
      }).collectTypeImports(existedFile);
      existedImports.forEach((existedImport) => {
        if (
          existedImport.startsWith('./') &&
          existedImport.endsWith(apiImportSuffix)
        ) {
          hasGeneratedImports = true;
          this.loadedRemoteAPIAlias.add(
            existedImport.slice(2, -apiImportSuffix.length),
          );
        }
      });
    } catch (err) {
      //noop
    }
    for (const alias of this.loadedRemoteAPIAlias) {
      if (
        !fs.existsSync(path.join(typesPath, alias, REMOTE_API_TYPES_FILE_NAME))
      ) {
        this.loadedRemoteAPIAlias.delete(alias);
      }
    }
    if (!this.loadedRemoteAPIAlias.size) {
      if (hasGeneratedImports) {
        fs.rmSync(apiTypeFileName, { force: true });
      }
      return;
    }
    const packageTypes: string[] = [];
    const remoteKeys: string[] = [];

    const importTypeStr = [...this.loadedRemoteAPIAlias]
      .sort()
      .map((alias, index) => {
        const remoteKey = `RemoteKeys_${index}`;
        const packageType = `PackageType_${index}`;
        packageTypes.push(`T extends ${remoteKey} ? ${packageType}<T>`);
        remoteKeys.push(remoteKey);
        return `import type { PackageType as ${packageType},RemoteKeys as ${remoteKey} } from './${alias}/apis.d.ts';`;
      })
      .join('\n');
    const remoteKeysStr = `type RemoteKeys = ${remoteKeys.join(' | ')};`;
    const packageTypesStr = `type PackageType<T, Y=any> = ${[
      ...packageTypes,
      'Y',
    ].join(' :\n')} ;`;

    const runtimePkgs: Set<string> = new Set();
    [...this.runtimePkgs, ...hostOptions.runtimePkgs].forEach((pkg) => {
      runtimePkgs.add(pkg);
    });

    const pkgsDeclareStr = [...runtimePkgs]
      .map((pkg) => {
        return `declare module "${pkg}" {
      ${remoteKeysStr}
      ${packageTypesStr}
      export function loadRemote<T extends RemoteKeys,Y>(packageName: T): Promise<PackageType<T, Y>>;
      export function loadRemote<T extends string,Y>(packageName: T): Promise<PackageType<T, Y>>;
    }`;
      })
      .join('\n');

    const fileStr = `${importTypeStr}
    ${pkgsDeclareStr}
    `;

    fs.writeFileSync(apiTypeFileName, fileStr);
  }

  private queueTypeRefresh<T>(
    hostOptions: Required<HostOptions>,
    alias: string,
    refresh: () => Promise<T>,
  ): Promise<T> {
    const destination = retrieveTypesArchiveDestinationPath(hostOptions, alias);
    const previous = pendingTypeRefreshes.get(destination);
    const current = (
      previous ? previous.catch(() => undefined) : Promise.resolve()
    ).then(refresh);
    pendingTypeRefreshes.set(destination, current);
    return current.finally(() => {
      if (pendingTypeRefreshes.get(destination) === current) {
        pendingTypeRefreshes.delete(destination);
      }
    });
  }

  private async resolveConfiguredRemote(
    remoteInfo: RemoteInfo,
    hostOptions: Required<HostOptions>,
  ) {
    const cached = this.remoteAliasMap[remoteInfo.alias];
    if (cached?.zipUrl) {
      return cached;
    }
    const resolved = await this.requestRemoteManifest(remoteInfo, hostOptions);
    if (resolved.zipUrl) {
      this.remoteAliasMap[remoteInfo.alias] = resolved;
    }
    return resolved;
  }

  private async refreshRemoteTypes(
    hostOptions: Required<HostOptions>,
    remoteInfo: Required<RemoteInfo>,
    consumeAPI: boolean,
    remoteTarPath?: string,
  ) {
    let preparedAPI = false;
    const prepareTypes =
      consumeAPI && remoteInfo.apiTypeUrl
        ? async (stagingPath: string) => {
            const existed = await this.downloadAPITypes(
              remoteInfo,
              stagingPath,
              hostOptions,
              true,
            );
            preparedAPI = existed !== undefined;
          }
        : undefined;

    const result = remoteTarPath
      ? await downloadTypesArchive(
          hostOptions,
          prepareTypes,
        )([remoteInfo.alias, remoteTarPath])
      : await this.consumeTargetRemotes(hostOptions, remoteInfo, prepareTypes);
    if (result && preparedAPI) {
      this.loadedRemoteAPIAlias.add(remoteInfo.alias);
    }
    return result;
  }

  async consumeArchiveTypes(options: HostOptions, includeAPI = false) {
    const { hostOptions, mapRemotesToDownload } = retrieveHostConfig(options);

    const downloadPromises = Object.values(mapRemotesToDownload).map(
      (remoteInfo) =>
        this.queueTypeRefresh(hostOptions, remoteInfo.alias, async () => {
          const resolved = await this.resolveConfiguredRemote(
            remoteInfo,
            hostOptions,
          );
          return this.refreshRemoteTypes(
            hostOptions,
            resolved,
            includeAPI && hostOptions.consumeAPITypes,
          );
        }),
    );

    const downloadPromisesResult = await Promise.allSettled(downloadPromises);
    return {
      hostOptions,
      downloadPromisesResult,
    };
  }

  async consumeTypes() {
    try {
      const { options } = this;
      if (!options.host) {
        throw new Error('options.host is required if you want to consumeTypes');
      }
      const { mapRemotesToDownload } = retrieveHostConfig(options.host);
      if (!Object.keys(mapRemotesToDownload).length) {
        return;
      }
      const { downloadPromisesResult, hostOptions } =
        await this.consumeArchiveTypes(options.host, true);

      if (hostOptions.consumeAPITypes) {
        this.consumeAPITypes(hostOptions);
      }

      for (const result of downloadPromisesResult) {
        if (
          result.status === 'rejected' &&
          (result.reason instanceof LocalTypesArchiveError ||
            result.reason instanceof TypesArchivePreparationError)
        ) {
          throw result.reason.originalError;
        }
      }
      logger.success('Federated types extraction completed');
    } catch (err) {
      if (this.options.host?.abortOnError === false) {
        fileLog(
          `Unable to consume federated types, ${err}`,
          'consumeTypes',
          'error',
        );
      } else {
        throw err;
      }
    }
  }

  async updateTypes(options: UpdateTypesOptions): Promise<void> {
    try {
      const {
        remoteName,
        updateMode,
        remoteTarPath,
        remoteInfo: updatedRemoteInfo,
        once,
      } = options;
      const hostName = this.options?.host?.moduleFederationConfig?.name;
      fileLog(
        `options: ${JSON.stringify(options, null, 2)};\nhostName: ${hostName}`,
        'updateTypes',
        'info',
      );
      if (updateMode === UpdateMode.POSITIVE && remoteName === hostName) {
        if (!this.options.remote) {
          return;
        }
        await this.generateTypes();
        return;
      }
      if (!this.options.host) {
        return;
      }
      const { hostOptions, mapRemotesToDownload } = retrieveHostConfig(
        this.options.host,
      );
      const refresh = async (remoteInfo: Required<RemoteInfo>) => {
        const result = await this.refreshRemoteTypes(
          hostOptions,
          remoteInfo,
          hostOptions.consumeAPITypes,
          remoteTarPath,
        );
        if (result && hostOptions.consumeAPITypes) {
          this.consumeAPITypes(hostOptions);
        }
        return result;
      };

      const remoteInfo =
        Object.values(this.remoteAliasMap).find(
          (info) => info.name === remoteName,
        ) ??
        Object.values(mapRemotesToDownload).find(
          (info) => info.name === remoteName,
        );
      if (remoteInfo) {
        await this.queueTypeRefresh(hostOptions, remoteInfo.alias, async () => {
          await refresh(
            await this.resolveConfiguredRemote(remoteInfo, hostOptions),
          );
        });
      } else if (updatedRemoteInfo) {
        const { name, url } = updatedRemoteInfo;
        const alias = updatedRemoteInfo.alias || name;
        await this.queueTypeRefresh(hostOptions, alias, async () => {
          const parsed = retrieveRemoteInfo({
            hostOptions,
            remoteAlias: alias,
            remote: url,
          });
          const cached = this.updatedRemoteInfos[alias];
          const installed =
            cached?.alias === alias &&
            cached.name === parsed.name &&
            cached.url === parsed.url
              ? cached
              : undefined;
          if (installed && once) {
            return;
          }
          const resolved = installed?.zipUrl
            ? installed
            : await this.requestRemoteManifest(parsed, hostOptions);
          if (await refresh(resolved)) {
            this.updatedRemoteInfos[alias] = resolved;
          }
        });
      }
    } catch (err) {
      fileLog(`updateTypes fail, ${err}`, 'updateTypes', 'error');
    }
  }
}

export { DTSManager };
