// internal module names
export const INIT_HOST = 'mf:init-host';
export const ASYNC_REQUIRE = 'mf:async-require';
export const REMOTE_MODULE_REGISTRY = 'mf:remote-module-registry';
export const REMOTE_HMR_SETUP = 'mf:remote-hmr';
export const EXPO_VIRTUAL_ENV = 'expo/virtual/env';

export const PLUGIN_IDENTIFIER = '[ Module Federation Metro ]';

// defaults
export const DEFAULT_ENTRY_FILENAME = 'remoteEntry.bundle';

// internal React Native modules
export const GET_DEV_SERVER_REGEX =
  /react-native\/Libraries\/Core\/Devtools\/getDevServer\.js$/;
export const HMR_CLIENT_REGEX =
  /react-native\/Libraries\/Utilities\/HMRClient\.js$/;

// internal Expo modules
export const EXPO_GET_DEV_SERVER_REGEX =
  /(?:^|\/)expo\/(?:src|build)\/utils\/getDevServer\.native\.(?:ts|js)$/;

// other
export const TMP_DIR_NAME = '.mf-metro';
export const MANIFEST_FILENAME = 'mf-manifest.json';
