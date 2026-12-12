import type { Rspack } from '@rsbuild/core';

import { NODE_RUNTIME_PLUGIN } from './runtime-plugin';

const DATA_JAVASCRIPT_REQUEST = /!=!data:text\/javascript(?:;|,)/i;
// Rspack's native plugin imports this path, and the rspack wrapper aliases it to a virtual module.
const BUNDLER_RUNTIME_REQUEST =
  /[\\/]webpack-bundler-runtime[\\/]dist[\\/]index\.c?js$/;

const isFederationRemoteRequest = (
  request: string,
  remoteNames: Set<string>,
): boolean => {
  for (const remoteName of remoteNames) {
    if (request === remoteName) {
      return true;
    }

    if (!request.startsWith(remoteName)) {
      continue;
    }

    const separator = request[remoteName.length];
    if (separator === '/' || separator === '@') {
      return true;
    }
  }

  return false;
};

export const shouldKeepBundledForFederation = (
  request: string,
  remoteNames?: Set<string>,
  composedRuntime = false,
): boolean => {
  if (DATA_JAVASCRIPT_REQUEST.test(request)) {
    return true;
  }

  if (request === NODE_RUNTIME_PLUGIN) {
    return true;
  }

  if (composedRuntime && BUNDLER_RUNTIME_REQUEST.test(request)) {
    return true;
  }

  if (request.startsWith('@module-federation/')) {
    return true;
  }

  if (
    request.startsWith('webpack/container/reference/') ||
    request.startsWith('rspack/container/reference/')
  ) {
    return true;
  }

  return remoteNames ? isFederationRemoteRequest(request, remoteNames) : false;
};

export const createFederationExternalBypass = (
  getRemoteNames: () => Set<string>,
  composedRuntime = false,
): ((
  data: Rspack.ExternalItemFunctionData,
  callback: (
    err?: Error,
    result?: Rspack.ExternalItemValue,
    type?: Rspack.ExternalsType,
  ) => void,
) => void) => {
  return function federationExternalBypass({ request }, callback) {
    if (
      !request ||
      !shouldKeepBundledForFederation(
        request,
        getRemoteNames(),
        composedRuntime,
      )
    ) {
      return callback();
    }

    return callback(undefined, false);
  };
};
