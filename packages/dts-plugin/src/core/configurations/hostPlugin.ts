import {
  parseEntry,
  ENCODE_NAME_PREFIX,
  decodeName,
  MANIFEST_EXT,
} from '@module-federation/sdk';
import { utils } from '@module-federation/managers';
import { HostOptions, RemoteInfo } from '../interfaces/HostOptions';
import { validateOptions, withDefaultProtocol } from '../lib/utils';

const defaultOptions = {
  typesFolder: '@mf-types',
  remoteTypesFolder: '@mf-types',
  deleteTypesFolder: true,
  maxRetries: 3,
  implementation: '',
  context: process.cwd(),
  abortOnError: true,
  consumeAPITypes: false,
  runtimePkgs: [],
  remoteTypeUrls: {},
  timeout: 60000,
  typesOnBuild: false,
  family: 0,
} satisfies Partial<HostOptions>;

const buildZipUrl = (hostOptions: Required<HostOptions>, url: string) => {
  const remoteUrl = new URL(url, 'file:');

  const pathnameWithoutEntry = remoteUrl.pathname
    .split('/')
    .slice(0, -1)
    .join('/');
  remoteUrl.pathname = `${pathnameWithoutEntry}/${hostOptions.remoteTypesFolder}.zip`;

  return remoteUrl.protocol === 'file:' ? remoteUrl.pathname : remoteUrl.href;
};

const buildApiTypeUrl = (zipUrl: string) => zipUrl.replace('.zip', '.d.ts');

export const retrieveRemoteInfo = (options: {
  hostOptions: Required<HostOptions>;
  remoteAlias: string;
  remote: string;
}): RemoteInfo => {
  const { hostOptions, remoteAlias, remote } = options;
  const { remoteTypeUrls } = hostOptions;
  let decodedRemote = remote;
  if (decodedRemote.startsWith(ENCODE_NAME_PREFIX)) {
    decodedRemote = decodeName(decodedRemote, ENCODE_NAME_PREFIX);
  }

  const parsedInfo = parseEntry(decodedRemote, undefined, '@');

  const entry =
    'entry' in parsedInfo
      ? parsedInfo.entry
      : parsedInfo.version.startsWith('//')
        ? parsedInfo.version
        : undefined;
  const url = withDefaultProtocol(
    entry ?? (parsedInfo.name === decodedRemote ? decodedRemote : ''),
  );

  let zipUrl = '';
  let apiTypeUrl = '';
  const name = parsedInfo.name || remoteAlias;
  const remoteTypeUrl =
    typeof remoteTypeUrls === 'object' && remoteTypeUrls[name];

  // for updated remote
  if (remoteTypeUrl) {
    zipUrl = remoteTypeUrl.zip;
    apiTypeUrl = remoteTypeUrl.api;
  }

  const shouldResolveTypeUrlsByConvention = Boolean(
    url && !url.includes(MANIFEST_EXT),
  );

  if (!zipUrl && shouldResolveTypeUrlsByConvention) {
    zipUrl = buildZipUrl(hostOptions, url);
  }

  if (
    !apiTypeUrl &&
    zipUrl &&
    (remoteTypeUrl || shouldResolveTypeUrlsByConvention)
  ) {
    apiTypeUrl = buildApiTypeUrl(zipUrl);
  }

  return {
    name,
    url: url,
    zipUrl,
    apiTypeUrl,
    alias: remoteAlias,
  };
};

const resolveRemotes = (hostOptions: Required<HostOptions>) => {
  const configuredRemotes = utils
    .parseOptions(
      hostOptions.moduleFederationConfig.remotes || {},
      (item) => (Array.isArray(item) ? item[0] : item),
      (item) =>
        Array.isArray(item.external) ? item.external[0] : item.external,
    )
    .map(([remoteAlias, remote]) =>
      retrieveRemoteInfo({ hostOptions, remoteAlias, remote }),
    );

  const remoteTypeUrls = hostOptions.remoteTypeUrls ?? {};
  if (typeof remoteTypeUrls !== 'object') {
    throw new Error('remoteTypeUrls must be consumed before resolveRemotes');
  }
  const remoteInfos = Object.keys(remoteTypeUrls).reduce(
    (sum, remoteName) => {
      const { zip, api, alias } = remoteTypeUrls[remoteName];
      if (!alias && configuredRemotes.some(({ name }) => name === remoteName)) {
        return sum;
      }
      const remoteAlias = alias || remoteName;
      sum[remoteAlias] = {
        name: remoteName,
        url: '',
        zipUrl: zip,
        apiTypeUrl: api,
        alias: remoteAlias,
      };
      return sum;
    },
    {} as Record<string, RemoteInfo>,
  );

  return configuredRemotes.reduce((accumulator, remote) => {
    const { alias } = remote;
    const override = accumulator[alias];
    accumulator[alias] = override
      ? {
          ...override,
          url: remote.url,
          zipUrl: override.zipUrl || remote.zipUrl,
          apiTypeUrl: override.apiTypeUrl || remote.apiTypeUrl,
        }
      : remote;
    return accumulator;
  }, remoteInfos);
};

export const retrieveHostConfig = (options: HostOptions) => {
  validateOptions(options);

  const hostOptions: Required<HostOptions> = { ...defaultOptions, ...options };
  const mapRemotesToDownload = resolveRemotes(hostOptions);

  return {
    hostOptions,
    mapRemotesToDownload,
  };
};
