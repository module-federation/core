import {
  createLink,
  createScript,
  safeToString,
} from '@module-federation/sdk/core';
import {
  PreloadAssets,
  PreloadAssetResult,
  PreloadConfig,
  PreloadOptions,
  PreloadRemoteArgs,
  Platform,
  Remote,
  RemoteInfo,
  ResourceLoadContext,
  ResourceLoadType,
  depsPreloadArg,
} from '../type';
import { matchRemote } from './manifest';
import { assert } from './logger';
import type { ModuleFederation } from '../index';
import { getRemoteEntry, isEsmRemoteType } from './load';
import { getPreloadedAsset, setPreloadedAsset } from '../global';

export function defaultPreloadArgs(
  preloadConfig: PreloadRemoteArgs | depsPreloadArg,
): PreloadConfig {
  return {
    resourceCategory: 'sync',
    share: true,
    depsRemote: true,
    recordPreloadedAssets: true,
    ...preloadConfig,
  } as PreloadConfig;
}

export function formatPreloadArgs(
  remotes: Array<Remote>,
  preloadArgs: Array<PreloadRemoteArgs>,
): PreloadOptions {
  return preloadArgs.map((args) => {
    const remoteInfo = matchRemote(remotes, args.nameOrAlias);
    assert(
      remoteInfo,
      `Unable to preload ${args.nameOrAlias} as it is not included in ${
        !remoteInfo &&
        safeToString({
          remoteInfo,
          remotes,
        })
      }`,
    );
    return {
      remote: remoteInfo,
      preloadConfig: defaultPreloadArgs(args),
    };
  });
}

export function normalizePreloadExposes(exposes?: string[]): string[] {
  if (!exposes) {
    return [];
  }

  return exposes.map((expose) => {
    if (expose === '.') {
      return expose;
    }
    if (expose.startsWith('./')) {
      return expose.replace('./', '');
    }
    return expose;
  });
}

function isTimeoutError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  return error.message.includes('timed out') || error.name.includes('Timeout');
}

function createAssetResult(
  context: ResourceLoadContext,
  url: string,
  status: PreloadAssetResult['status'],
  error?: unknown,
): PreloadAssetResult {
  return {
    url,
    status,
    resourceType: context.resourceType,
    initiator: context.initiator,
    id: context.id,
    error,
  };
}

function preloadAssetOnce(
  context: ResourceLoadContext,
  url: string,
  recordPreloadedAssets: boolean,
  preload: () => Promise<PreloadAssetResult>,
): Promise<PreloadAssetResult> {
  if (!recordPreloadedAssets) {
    return preload();
  }

  if (getPreloadedAsset(url)) {
    return Promise.resolve(createAssetResult(context, url, 'cached'));
  }

  setPreloadedAsset(url);
  return preload();
}

async function waitForRemoteEntryPreload(
  host: ModuleFederation,
  remoteInfo: RemoteInfo,
  entryRemoteInfo: RemoteInfo,
  context: ResourceLoadContext,
  fallbackPlatform?: Platform,
): Promise<PreloadAssetResult> {
  const cachedRemote = host.moduleCache.get(entryRemoteInfo.name);
  const url = entryRemoteInfo.entry;
  if (cachedRemote?.remoteEntryExports) {
    return createAssetResult(context, url, 'cached');
  }

  try {
    const remoteEntryExports = await getRemoteEntry({
      origin: host,
      fallbackPlatform,
      remoteInfo: entryRemoteInfo,
      remoteEntryExports: cachedRemote?.remoteEntryExports,
      resourceContext: {
        ...context,
        url,
      },
    });
    if (!remoteEntryExports) {
      throw new Error(`Failed to load remoteEntry "${url}".`);
    }
    return createAssetResult(context, url, 'success');
  } catch (error) {
    return createAssetResult(
      context,
      url,
      isTimeoutError(error) ? 'timeout' : 'error',
      error,
    );
  }
}

function waitForAssetPreload(
  {
    host,
    remoteInfo,
    url,
    attrs,
    context,
    needDeleteLink,
  }: {
    host: ModuleFederation;
    remoteInfo: RemoteInfo;
    url: string;
    attrs: Record<string, string>;
    context: ResourceLoadContext;
    needDeleteLink?: boolean;
  },
  type: 'link' | 'script',
): Promise<PreloadAssetResult> {
  return new Promise((resolve) => {
    const options = {
      url,
      cb: () => {
        resolve(
          createAssetResult(context, url, needAttach ? 'success' : 'cached'),
        );
      },
      onErrorCallback: (error: Error) => {
        resolve(
          createAssetResult(
            context,
            url,
            isTimeoutError(error) ? 'timeout' : 'error',
            error,
          ),
        );
      },
      attrs,
    };
    const createHook = (hookUrl: string, hookAttrs: Record<string, any>) => {
      const res = host.loaderHook.lifecycle[
        type === 'link' ? 'createLink' : 'createScript'
      ].emit({
        url: hookUrl,
        attrs: hookAttrs,
        remoteInfo,
        resourceContext: {
          ...context,
          url: hookUrl,
        },
      });
      if (
        res instanceof (type === 'link' ? HTMLLinkElement : HTMLScriptElement)
      ) {
        return res;
      }
      return res;
    };
    const asset =
      type === 'link'
        ? createLink({
            ...options,
            createLinkHook: createHook as Parameters<
              typeof createLink
            >[0]['createLinkHook'],
            needDeleteLink,
          })
        : createScript({
            ...options,
            createScriptHook: createHook as Parameters<
              typeof createScript
            >[0]['createScriptHook'],
            needDeleteScript: true,
          });

    const { needAttach } = asset;
    if (needAttach) {
      document.head.appendChild(
        type === 'link'
          ? (asset as ReturnType<typeof createLink>).link
          : (asset as ReturnType<typeof createScript>).script,
      );
    }
  });
}

function createResourceContext(
  baseContext: Omit<ResourceLoadContext, 'resourceType'>,
  resourceType: ResourceLoadType,
): ResourceLoadContext {
  return {
    ...baseContext,
    resourceType,
  };
}

export function preloadAssetsWithPlatform(
  fallbackPlatform: Platform | undefined,
  remoteInfo: RemoteInfo,
  host: ModuleFederation,
  assets: PreloadAssets,
  // It is used to distinguish preload from load remote parallel loading
  useLinkPreload = true,
  baseContext: Omit<ResourceLoadContext, 'resourceType'> = {
    initiator: 'preloadRemote',
    id: remoteInfo.name,
  },
  recordPreloadedAssets = true,
): Promise<PreloadAssetResult[]> {
  const { cssAssets, jsAssetsWithoutEntry, entryAssets } = assets;
  const results: Array<Promise<PreloadAssetResult>> = [];

  if (host.options.inBrowser) {
    entryAssets.forEach((asset) => {
      const { moduleInfo: entryRemoteInfo } = asset;
      results.push(
        waitForRemoteEntryPreload(
          host,
          remoteInfo,
          entryRemoteInfo,
          createResourceContext(baseContext, 'remoteEntry'),
          fallbackPlatform,
        ),
      );
    });

    const cssAttrs: Record<string, string> = useLinkPreload
      ? { rel: 'preload', as: 'style' }
      : { rel: 'stylesheet', type: 'text/css' };
    cssAssets.forEach((cssUrl) => {
      const context = createResourceContext(baseContext, 'css');
      results.push(
        preloadAssetOnce(context, cssUrl, recordPreloadedAssets, () =>
          waitForAssetPreload(
            {
              host,
              remoteInfo,
              url: cssUrl,
              attrs: cssAttrs,
              needDeleteLink: useLinkPreload ? undefined : false,
              context,
            },
            'link',
          ),
        ),
      );
    });

    let jsType: 'link' | 'script' = 'script';
    let defaultAttrs: Record<string, string> = {
      fetchpriority: 'high',
      type: 'text/javascript',
    };

    if (useLinkPreload) {
      jsType = 'link';
      defaultAttrs = {
        rel: 'preload',
        as: 'script',
      };
    } else if (isEsmRemoteType(remoteInfo.type)) {
      jsType = 'link';
      defaultAttrs = {
        rel: 'modulepreload',
        fetchpriority: 'high',
      };
    }

    jsAssetsWithoutEntry.forEach((jsUrl) => {
      const context = createResourceContext(baseContext, 'js');
      results.push(
        preloadAssetOnce(context, jsUrl, recordPreloadedAssets, () =>
          waitForAssetPreload(
            {
              host,
              remoteInfo,
              url: jsUrl,
              attrs: defaultAttrs,
              context,
            },
            jsType,
          ),
        ),
      );
    });
  }

  return Promise.all(results);
}

export const preloadAssets = preloadAssetsWithPlatform.bind(null, undefined);
