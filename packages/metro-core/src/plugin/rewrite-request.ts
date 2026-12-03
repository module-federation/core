import path from 'node:path';
import type { ConfigT } from 'metro-config';
import { MANIFEST_FILENAME } from './constants';
import { removeExtension, toPosixPath } from './helpers';

type CreateRewriteRequestOptions = {
  config: ConfigT;
  originalEntryFilename: string;
  remoteEntryFilename: string;
  manifestPath: string;
  tmpDirPath: string;
  getDtsAssetNames?: () => {
    zipName?: string;
    apiFileName?: string;
  };
};

export function createRewriteRequest({
  config,
  originalEntryFilename,
  remoteEntryFilename,
  manifestPath,
  tmpDirPath,
  getDtsAssetNames,
}: CreateRewriteRequestOptions) {
  const hostEntryName = removeExtension(originalEntryFilename);
  const remoteEntryName = removeExtension(remoteEntryFilename);
  const serverRoot = config.server.unstable_serverRoot ?? config.projectRoot;
  const relativeTmpDirPath = toPosixPath(path.relative(serverRoot, tmpDirPath));
  const projectDir = toPosixPath(path.relative(serverRoot, config.projectRoot));
  const entryRoutes = new Map<string, string>();
  for (const name of [hostEntryName, remoteEntryName]) {
    for (const suffix of ['.bundle', '.js.bundle']) {
      const entry = name + suffix;
      const target = `/${relativeTmpDirPath}/${entry}`;
      entryRoutes.set(`/${entry}`, target);
      if (projectDir) entryRoutes.set(`/${projectDir}/${entry}`, target);
    }
  }

  function rewriteFederationRequest(url: string): string | undefined {
    const root = config.projectRoot;
    const { pathname } = new URL(url, 'protocol://host');
    const entry = entryRoutes.get(pathname);
    if (entry !== undefined)
      return replaceInPath(url, pathname.slice(1), entry.slice(1));
    if (pathname === `/${MANIFEST_FILENAME}`) {
      const target = toPosixPath(manifestPath.replace(root, '[metro-project]'));
      return replaceInPath(url, MANIFEST_FILENAME, target);
    }
    // rewrite /@mf-types.zip and /@mf-types.d.ts -> /<tmp-dir>/<type-asset>
    const dtsAssets = getDtsAssetNames?.();
    const dtsAssetName = [dtsAssets?.zipName, dtsAssets?.apiFileName]
      .filter((value): value is string => Boolean(value))
      .find((value) => pathname === `/${value}`);
    if (dtsAssetName) {
      const target = `${relativeTmpDirPath}/${dtsAssetName}`;
      return replaceInPath(url, dtsAssetName, target);
    }
  }

  return function rewriteRequest(url: string) {
    // Keep direct Federation routes ahead of the configured rewrite hook.
    const federationUrl = rewriteFederationRequest(url);
    if (federationUrl !== undefined) {
      return federationUrl;
    }
    // Expo resolves its native virtual entry to the app entry here. Metro
    // rewrites each request only once, so map that result before returning it.
    if (config.server.rewriteRequestUrl) {
      const rewrittenUrl = config.server.rewriteRequestUrl(url);
      return rewriteFederationRequest(rewrittenUrl) ?? rewrittenUrl;
    }
    return url;
  };
}

// Metro passes request URLs as paths (/index.bundle?platform=ios), but HMR
// entry points and stack frames to symbolicate as full URLs
// (http://localhost:8081/index.bundle?platform=ios). The origin has to be left
// alone: an entry named `host` is also found in `localhost`.
const URL_ORIGIN_REGEX = /^(?:[a-z][a-z\d+.-]*:)?\/\/[^/?#]*/i;

function replaceInPath(url: string, searchValue: string, replaceValue: string) {
  const origin = url.match(URL_ORIGIN_REGEX)?.[0] ?? '';
  return (
    origin + url.slice(origin.length).replace(searchValue, () => replaceValue)
  );
}
