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

    let pendingRefresh:
      | {
          state: Federation['__NATIVE__'][string];
          load: { provider: string };
          loads: { provider: string }[];
        }
      | undefined;
    try {
      if (__DEV__) {
        const native = (globalThis.__FEDERATION__.__NATIVE__ ??= {});
        // Entry preludes overwrite the global Metro prefix. Keep the actual
        // renderer owner before evaluating a remote, including nested remotes.
        // The adapter itself is read lazily because InitializeCore may still
        // be installing it when remote loading starts.
        const remote = (native[entryGlobalName] ??=
          {} as Federation['__NATIVE__'][string]);
        if (!remote.exports) {
          const provider = native[origin.name]?.refreshProvider ?? origin.name;
          const load = { provider };
          const loads = (remote.refreshLoads ??= []);
          loads.push(load);
          remote.refreshProvider ??= provider;
          pendingRefresh = { state: remote, load, loads };
        }
      }

      const entryUrl = buildUrlForEntryBundle(entry);
      await loadBundleAsync(entryUrl);

      if (!globalThis.__FEDERATION__.__NATIVE__[entryGlobalName]?.exports) {
        throw new Error(`Remote entry ${entryGlobalName} failed to register.`);
      }

      // The first completed acquisition chooses the renderer before exposed
      // modules execute. Later aliases cannot replace that committed owner.
      if (
        pendingRefresh &&
        pendingRefresh.state.refreshLoads === pendingRefresh.loads
      ) {
        pendingRefresh.state.refreshProvider = pendingRefresh.load.provider;
        delete pendingRefresh.state.refreshLoads;
      }

      globalThis.__FEDERATION__.__NATIVE__[entryGlobalName].origin = entryUrl;

      return globalThis.__FEDERATION__.__NATIVE__[entryGlobalName].exports;
    } catch (error) {
      throw new Error(
        `Failed to load remote entry: ${entryGlobalName}. Reason: ${error}`,
      );
    } finally {
      if (pendingRefresh) {
        const { state, load, loads } = pendingRefresh;
        loads.splice(loads.indexOf(load), 1);
        // Runtime acquisition is keyed by name + URL, while native registries
        // are keyed by entryGlobalName. A failed alias must not discard another
        // alias's pending owner or replace an already registered renderer.
        if (state.refreshLoads === loads) {
          if (!state.exports) {
            if (loads.length) state.refreshProvider = loads[0].provider;
            else delete state.refreshProvider;
          }
          if (!loads.length) delete state.refreshLoads;
        }
      }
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
