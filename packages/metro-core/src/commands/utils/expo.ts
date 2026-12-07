import fs from 'node:fs';
import path from 'node:path';
import type { ConfigT } from 'metro-config';
import type { CustomResolver } from 'metro-resolver';

// The bundle commands run in React Native's CLI. In an Expo app that replaces
// Expo CLI (`expo export:embed`), which loads the project's `.env` files and
// adds to the project's Metro config before it bundles. This module adds the
// parts of it that the bundle commands depend on; it does not make them
// equivalent to Expo CLI.

/** Packages whose dependencies Expo CLI resolves for the whole project. */
const EXPO_ORIGIN_PACKAGES = ['expo', 'expo-router'];

/**
 * Dependencies of the origin packages that Expo CLI does not resolve through
 * them: they only run in Node, in scripts and config plugins.
 */
const EXCLUDED_ORIGIN_DEPENDENCIES: Record<string, true> = {
  '@expo/config': true,
  '@expo/config-plugins': true,
  'schema-utils': true,
  semver: true,
};

/** Matches the module that requires `../../App` from inside `expo`. */
const EXPO_APP_ENTRY_RE = /[/\\]node_modules[/\\]expo[/\\]AppEntry\.js$/;

interface PackageJson {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
}

interface ExpoEnv {
  loadProjectEnv: (projectRoot: string, options: { mode: string }) => unknown;
  /** Not in `@expo/env` 1.0 and 2.0. */
  getOriginalEnv?: () => NodeJS.ProcessEnv;
}

type CacheStores = ConfigT['cacheStores'];
type CacheStore = CacheStores[number];

function resolvePackageDir(name: string, from: string): string | undefined {
  try {
    return path.dirname(
      require.resolve(`${name}/package.json`, { paths: [from] }),
    );
  } catch {
    return undefined;
  }
}

function readPackageJson(dir: string): PackageJson | undefined {
  const filePath = path.join(dir, 'package.json');
  if (!fs.existsSync(filePath)) {
    return undefined;
  }
  return JSON.parse(fs.readFileSync(filePath, 'utf-8')) as PackageJson;
}

function getPackageName(moduleName: string) {
  const segments = moduleName.split('/');
  return moduleName.startsWith('@')
    ? segments.slice(0, 2).join('/')
    : segments[0];
}

/**
 * Returns the directory of `expo` if the project is an Expo app: one that
 * declares `expo` in its own `package.json`, as Expo requires of an app in a
 * workspace too. A project that can only resolve `expo` from a workspace root
 * is not one.
 */
function resolveExpoDir(projectRoot: string): string | undefined {
  const pkg = readPackageJson(projectRoot);
  if (!pkg?.dependencies?.expo && !pkg?.devDependencies?.expo) {
    return undefined;
  }
  return resolvePackageDir('expo', projectRoot);
}

/** Replaces the variables of `process.env`, which stays the same object. */
function replaceProcessEnv(env: NodeJS.ProcessEnv) {
  for (const key of Object.keys(process.env)) {
    if (!(key in env)) {
      delete process.env[key];
    }
  }
  Object.assign(process.env, env);
}

/**
 * Loads the project's `.env` files like Expo CLI does before it bundles, so
 * that `EXPO_PUBLIC_*` variables are inlined. Variables that are already set
 * are kept, except those that a parent Expo CLI loaded from env files. Does
 * nothing outside an Expo project.
 *
 * Call it before the Metro config is loaded, so that the config sees the
 * variables too.
 */
export function loadExpoEnv(projectRoot: string, dev: boolean) {
  const expoDir = resolveExpoDir(projectRoot);
  if (!expoDir) {
    return;
  }
  // the `@expo/env` of the Expo CLI that the project would bundle with
  const cliDir = resolvePackageDir('@expo/cli', expoDir);
  const envDir = cliDir && resolvePackageDir('@expo/env', cliDir);
  if (!envDir) {
    return;
  }
  const expoEnv = require(envDir) as ExpoEnv;
  // Expo CLI drops what a parent process loaded from env files first, which
  // would otherwise keep the env files of this mode from being loaded
  if (expoEnv.getOriginalEnv) {
    replaceProcessEnv(expoEnv.getOriginalEnv());
  }
  expoEnv.loadProjectEnv(projectRoot, {
    mode: dev ? 'development' : 'production',
  });
}

/**
 * Resolves the dependencies of `expo` and `expo-router` from those packages
 * when the project cannot resolve them itself, which is the case with isolated
 * installs (pnpm). Expo apps rely on it, for example for `@babel/runtime`.
 */
function createExpoFallbackResolver(
  projectRoot: string,
  resolveRequest: CustomResolver | null | undefined,
): CustomResolver {
  const origins = EXPO_ORIGIN_PACKAGES.flatMap((name) => {
    const dir = resolvePackageDir(name, projectRoot);
    const pkg = dir && readPackageJson(dir);
    if (!dir || !pkg) {
      return [];
    }
    const optionalPeers = Object.entries(pkg.peerDependenciesMeta ?? {})
      .filter(([, meta]) => meta.optional)
      .map(([peerName]) => peerName);
    const dependencies = [
      ...Object.keys(pkg.dependencies ?? {}),
      ...optionalPeers,
    ].filter((dependency) => EXCLUDED_ORIGIN_DEPENDENCIES[dependency] !== true);
    return [{ dir, dependencies: new Set(dependencies) }];
  });

  return (context, moduleName, platform) => {
    try {
      return resolveRequest
        ? resolveRequest(context, moduleName, platform)
        : context.resolveRequest(context, moduleName, platform);
    } catch (error) {
      // `expo/AppEntry.js` imports the app as `../../App`, which only works
      // when `expo` is installed in the project's own node_modules
      if (
        moduleName === '../../App' &&
        EXPO_APP_ENTRY_RE.test(context.originModulePath)
      ) {
        return context.resolveRequest(
          {
            ...context,
            nodeModulesPaths: [],
            originModulePath: path.join(projectRoot, 'index.js'),
          },
          './App',
          platform,
        );
      }
      const packageName = getPackageName(moduleName);
      const origin = origins.find(({ dependencies }) =>
        dependencies.has(packageName),
      );
      if (!origin) {
        throw error;
      }
      try {
        // resolve as if the origin package had imported the module
        return context.resolveRequest(
          {
            ...context,
            nodeModulesPaths: [],
            originModulePath: path.join(origin.dir, 'index.js'),
          },
          moduleName,
          platform,
        );
      } catch {
        throw error;
      }
    }
  };
}

/**
 * Wraps the cache stores with the `VaryingCacheStore` of Expo's Metro config,
 * like Expo CLI does. Expo's transformer records the values it inlines (such
 * as `EXPO_PUBLIC_*` variables) in a transform result, and the store misses
 * when they changed. Metro's cache key does not include them.
 */
function withCacheVary(expoDir: string, cacheStores: CacheStores) {
  const noCacheVary = process.env.EXPO_NO_CACHE_VARY;
  if (noCacheVary?.toLowerCase() === 'true' || noCacheVary === '1') {
    return cacheStores;
  }
  const metroConfigDir = resolvePackageDir('@expo/metro-config', expoDir);
  const storePath =
    metroConfigDir &&
    path.join(metroConfigDir, 'build/cache-vary/VaryingCacheStore.js');
  // added in SDK 58
  if (!storePath || !fs.existsSync(storePath)) {
    return cacheStores;
  }
  const { VaryingCacheStore } = require(storePath) as {
    VaryingCacheStore: new (store: CacheStore) => CacheStore;
  };
  return cacheStores.map((store) =>
    store instanceof VaryingCacheStore ? store : new VaryingCacheStore(store),
  );
}

/**
 * Applies what Expo CLI adds to the project's Metro config and the bundle
 * commands depend on. Returns the config as is outside an Expo project.
 */
export function withExpoCliDefaults(config: ConfigT): ConfigT {
  const expoDir = resolveExpoDir(config.projectRoot);
  if (!expoDir) {
    return config;
  }

  // Expo's global `fetch` reads responses with ReadableStream, which Expo CLI
  // polyfills on native platforms.
  const streamsPolyfill = path.join(expoDir, 'virtual/streams.js');
  const hasStreamsPolyfill = fs.existsSync(streamsPolyfill);

  return {
    ...config,
    cacheStores: withCacheVary(expoDir, config.cacheStores),
    resolver: {
      ...config.resolver,
      resolveRequest: createExpoFallbackResolver(
        config.projectRoot,
        config.resolver.resolveRequest,
      ),
    },
    serializer: {
      ...config.serializer,
      getPolyfills: (options) => {
        const polyfills = config.serializer.getPolyfills(options);
        // a remote has no polyfills: it runs on the globals of its host
        return !hasStreamsPolyfill ||
          polyfills.length === 0 ||
          polyfills.includes(streamsPolyfill)
          ? polyfills
          : [...polyfills, streamsPolyfill];
      },
    },
    server: {
      ...config.server,
      // Expo's Metro config serves a workspace from its root, and Expo CLI
      // exports assets accordingly. React Native's CLI saves them relative to
      // the server root, while the bundle refers to them relative to the
      // project, so both have to be the same directory.
      unstable_serverRoot: config.projectRoot,
    },
  };
}
