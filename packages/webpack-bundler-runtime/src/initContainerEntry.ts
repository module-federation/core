import { getDeclaredShareScopes } from './getDeclaredShareScopes';
import { InitContainerEntryOptions, WebpackRequire } from './types';

export function initContainerEntry(
  options: InitContainerEntryOptions,
): WebpackRequire['I'] | void {
  const {
    webpackRequire,
    shareScope,
    initScope,
    shareScopeKey,
    remoteEntryInitOptions,
  } = options;
  if (!webpackRequire.S) return;
  if (
    !webpackRequire.federation ||
    !webpackRequire.federation.instance ||
    !webpackRequire.federation.initOptions
  )
    return;

  const federationInstance = webpackRequire.federation.instance;

  federationInstance.initOptions({
    name: webpackRequire.federation.initOptions.name,
    remotes: [],
    ...remoteEntryInitOptions,
  });

  const hostShareScopeKeys = remoteEntryInitOptions?.shareScopeKeys;
  const hostShareScopeMap = remoteEntryInitOptions?.shareScopeMap;
  const ownsArray = Array.isArray(shareScopeKey);
  const hostArray = Array.isArray(hostShareScopeKeys);
  const bindScope = (key: string, fromHostMap: boolean) => {
    if (fromHostMap && !hostShareScopeMap![key]) {
      hostShareScopeMap![key] = {};
    }
    federationInstance.initShareScopeMap(
      key,
      fromHostMap ? hostShareScopeMap![key] : shareScope,
      { hostShareScopeMap: hostShareScopeMap || {} },
    );
  };

  // Array owners bind their declared names. A scalar owner accepts every name
  // in an array host request; scalar-to-scalar keeps the supplied scope alias.
  const primaryKeys = ownsArray
    ? shareScopeKey
    : hostArray
      ? hostShareScopeKeys
      : [shareScopeKey || 'default'];
  const fromHostMap = ownsArray
    ? Boolean(hostShareScopeKeys && hostShareScopeMap)
    : hostArray;
  primaryKeys.forEach((key) => bindScope(key, fromHostMap));

  const declaredShareScopes = getDeclaredShareScopes(webpackRequire.federation);
  const additionalScopes: string[] = [];
  if (hostShareScopeMap && declaredShareScopes?.length) {
    for (const key of declaredShareScopes) {
      if (
        ownsArray
          ? shareScopeKey.includes(key)
          : key === (shareScopeKey || 'default')
      ) {
        continue;
      }
      if (hostArray && !hostShareScopeKeys.includes(key)) continue;
      // A scalar container already binds every name from an array request.
      if (!hostArray || ownsArray) {
        bindScope(key, true);
      }
      additionalScopes.push(key);
    }
  }

  if (webpackRequire.federation.attachShareScopeMap) {
    webpackRequire.federation.attachShareScopeMap(webpackRequire);
  }

  const primary = !Array.isArray(shareScopeKey)
    ? webpackRequire.I(shareScopeKey || 'default', initScope)
    : webpackRequire.federation.initOptions.shared
      ? webpackRequire.I(shareScopeKey, initScope)
      : Promise.all(
          shareScopeKey.map((key) => webpackRequire.I(key, initScope)),
        ).then(() => true);

  if (!additionalScopes.length) return primary as WebpackRequire['I'] | void;

  const initializeAdditionalScopes = () =>
    Promise.all(
      additionalScopes.flatMap((scope) =>
        federationInstance.initializeSharing(scope, {
          from: 'build',
          strategy: federationInstance.options.shareStrategy,
          initScope,
          context: { shareScopeDispatch: 'declared' },
        }),
      ),
    ).then(() => true);
  const ready =
    primary &&
    typeof primary !== 'boolean' &&
    typeof primary.then === 'function'
      ? Promise.resolve(primary).then(initializeAdditionalScopes)
      : initializeAdditionalScopes();
  return ready as unknown as WebpackRequire['I'];
}
