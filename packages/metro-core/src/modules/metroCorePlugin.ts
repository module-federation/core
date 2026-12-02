import type {
  Federation,
  ModuleFederationRuntimePlugin,
} from '@module-federation/runtime';

declare global {
  // eslint-disable-next-line no-var
  var __DEV__: boolean;
  // eslint-disable-next-line no-var
  var __METRO_GLOBAL_PREFIX__: string;
  // eslint-disable-next-line no-var
  var __FUSEBOX_HAS_FULL_CONSOLE_SUPPORT__: boolean;
  // eslint-disable-next-line no-var
  var __loadBundleAsync: (entry: string) => Promise<void>;
  // eslint-disable-next-line no-var
  var __FEDERATION__: Federation;
}

const getQueryParams = () => {
  const isFuseboxEnabled = !!globalThis.__FUSEBOX_HAS_FULL_CONSOLE_SUPPORT__;
  const queryParams: Record<string, string> = {
    platform: require('react-native').Platform.OS,
    dev: 'true',
    lazy: 'true',
    minify: 'false',
    runModule: 'true',
    modulesOnly: 'false',
  };

  if (isFuseboxEnabled) {
    queryParams.excludeSource = 'true';
    queryParams.sourcePaths = 'url-server';
  }

  return new URLSearchParams(queryParams);
};

const buildUrlForEntryBundle = (entry: string) => {
  if (__DEV__) {
    return `${entry}?${getQueryParams().toString()}`;
  }
  return entry;
};

const MetroCorePlugin: () => ModuleFederationRuntimePlugin = () => ({
  name: 'metro-core-plugin',
  loadEntry: async ({ origin, remoteInfo }) => {
    const { entry, entryGlobalName } = remoteInfo;

    const __loadBundleAsync =
      globalThis[`${__METRO_GLOBAL_PREFIX__ ?? ''}__loadBundleAsync`];

    const loadBundleAsync =
      __loadBundleAsync as typeof globalThis.__loadBundleAsync;

    if (!loadBundleAsync) {
      throw new Error('loadBundleAsync is not defined');
    }

    try {
      if (__DEV__) {
        const native = (globalThis.__FEDERATION__.__NATIVE__ ??= {});
        // React Native installs the one Refresh adapter under the host's
        // prefix, and every entry prelude overwrites the global prefix. Record
        // the host before the remote evaluates so its require runtime can find
        // the adapter; nested remotes inherit it from the remote loading them.
        (native[entryGlobalName] ??=
          {} as Federation['__NATIVE__'][string]).refreshProvider ??=
          native[origin.name]?.refreshProvider ?? origin.name;
      }

      const entryUrl = buildUrlForEntryBundle(entry);
      await loadBundleAsync(entryUrl);

      if (!globalThis.__FEDERATION__.__NATIVE__[entryGlobalName]?.exports) {
        throw new Error(`Remote entry ${entryGlobalName} failed to register.`);
      }

      globalThis.__FEDERATION__.__NATIVE__[entryGlobalName].origin = entryUrl;

      return globalThis.__FEDERATION__.__NATIVE__[entryGlobalName].exports;
    } catch (error) {
      throw new Error(
        `Failed to load remote entry: ${entryGlobalName}. Reason: ${error}`,
      );
    }
  },
  generatePreloadAssets: async () => {
    // noop for compatibility
    return Promise.resolve({
      cssAssets: [],
      jsAssetsWithoutEntry: [],
      entryAssets: [],
    });
  },
});

export default MetroCorePlugin;
