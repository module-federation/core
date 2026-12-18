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
  const relativeTmpDirPath = encodePath(path.relative(serverRoot, tmpDirPath));
  const projectDir = encodePath(path.relative(serverRoot, config.projectRoot));
  const entryRoutes = new Map<string, string>();
  for (const name of [hostEntryName, remoteEntryName]) {
    for (const suffix of ['.bundle', '.js.bundle']) {
      const entry = encodePath(name) + suffix;
      const target = `/${relativeTmpDirPath}/${entry}`;
      entryRoutes.set(`/${entry}`, target);
      if (projectDir) entryRoutes.set(`/${projectDir}/${entry}`, target);
    }
  }

  function rewriteEntry(url: string, pathname: string) {
    const entry = entryRoutes.get(pathname);
    if (entry !== undefined) return replacePath(url, entry);
  }

  return function rewriteRequest(url: string) {
    const { pathname } = new URL(url, 'protocol://host');
    const entry = rewriteEntry(url, pathname);
    if (entry !== undefined) return entry;
    if (pathname === `/${MANIFEST_FILENAME}`) {
      const target = toPosixPath(
        manifestPath.replace(config.projectRoot, '[metro-project]'),
      );
      return replacePath(url, '/' + target);
    }
    // rewrite /@mf-types.zip and /@mf-types.d.ts -> /<tmp-dir>/<type-asset>
    const dtsAssets = getDtsAssetNames?.();
    const dtsAssetName = [dtsAssets?.zipName, dtsAssets?.apiFileName]
      .filter((value): value is string => Boolean(value))
      .find((value) => pathname === `/${value}`);
    if (dtsAssetName) {
      const target = `${relativeTmpDirPath}/${dtsAssetName}`;
      return replacePath(url, '/' + target);
    }

    // Expo resolves its native virtual entry to the app entry here. Metro
    // rewrites each request only once, so map that result before returning it.
    if (config.server.rewriteRequestUrl) {
      const rewrittenUrl = config.server.rewriteRequestUrl(url);
      if (rewrittenUrl === url) return url;
      const rewrittenPath = new URL(rewrittenUrl, 'protocol://host').pathname;
      return rewriteEntry(rewrittenUrl, rewrittenPath) ?? rewrittenUrl;
    }
    return url;
  };
}

function encodePath(filePath: string) {
  return encodeURI(toPosixPath(filePath))
    .replaceAll('#', '%23')
    .replaceAll('?', '%3F');
}

// Keep the origin, query and fragment exactly as the configured hook returned them.
function replacePath(url: string, pathname: string) {
  return url.replace(
    /^((?:[a-z][a-z\d+.-]*:)?\/\/[^/?#]*)?[^?#]*/i,
    (_, origin = '') => origin + pathname,
  );
}
