import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ConfigT } from 'metro-config';
import type { CustomResolver } from 'metro-resolver';

// The bundle commands run in React Native's CLI. In an Expo app they take the
// place of `expo export:embed`. Before it bundles, that Expo CLI command loads
// the app's `.env` files and adds to the app's Metro config. This module adds
// the parts of that work that the bundle commands depend on. It does not make
// them equivalent to Expo CLI.
//
// The functions take the root of the app, the directory that React Native's
// CLI runs in. Whether it is an Expo app does not depend on Metro's
// `projectRoot`, which a workspace can point elsewhere.

/** Packages whose dependencies Expo CLI resolves for the whole app. */
const EXPO_ORIGIN_PACKAGES = ['expo', 'expo-router'];

/**
 * Dependencies of the origin packages that Expo CLI does not resolve through
 * them, because they only run in Node, in scripts and config plugins.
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
  version?: string;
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

/** Reads a flag the way Expo CLI reads its boolean variables. */
function isEnabled(name: string) {
  const value = process.env[name]?.toLowerCase();
  return value === 'true' || value === '1';
}

/**
 * Returns the directory of `expo` if the app is an Expo app. An Expo app
 * declares `expo` in its own `package.json`, as Expo requires of an app in a
 * workspace too. An app that can only resolve `expo` from a workspace root
 * is not one.
 */
function resolveExpoDir(appRoot: string): string | undefined {
  const pkg = readPackageJson(appRoot);
  if (!pkg?.dependencies?.expo && !pkg?.devDependencies?.expo) {
    return undefined;
  }
  return resolvePackageDir('expo', appRoot);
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
 * Loads the app's `.env` files like Expo CLI does before it bundles, so that
 * Expo's transformer inlines `EXPO_PUBLIC_*` variables. It keeps variables
 * that are already set, except those that a parent Expo CLI loaded from env
 * files. It does nothing outside an Expo app.
 *
 * It first sets `NODE_ENV` to the mode that is bundled. The env files and the
 * Metro config can refer to `NODE_ENV`, and React Native's CLI only sets it
 * once it bundles.
 *
 * Call it before the Metro config is loaded, so that the config sees the
 * variables too.
 */
export function loadExpoEnv(appRoot: string, dev: boolean) {
  const expoDir = resolveExpoDir(appRoot);
  if (!expoDir) {
    return;
  }
  // the `@expo/env` of the Expo CLI that the app would bundle with
  const cliDir = resolvePackageDir('@expo/cli', expoDir);
  const envDir = cliDir && resolvePackageDir('@expo/env', cliDir);
  const expoEnv = envDir ? (require(envDir) as ExpoEnv) : undefined;
  // Expo CLI drops what a parent process loaded from env files first, which
  // would otherwise keep the env files of this mode from being loaded
  if (expoEnv?.getOriginalEnv) {
    replaceProcessEnv(expoEnv.getOriginalEnv());
  }
  const mode = dev ? 'development' : 'production';
  process.env.NODE_ENV = mode;
  expoEnv?.loadProjectEnv(appRoot, { mode });
}

/**
 * Returns the bundle options that Expo CLI derives from the environment.
 * `EXPO_NO_CLIENT_ENV_VARS` keeps the reads of `process.env.EXPO_PUBLIC_*` in
 * a production bundle instead of inlining their values.
 */
export function getExpoBundleOptions(appRoot: string, dev: boolean) {
  return !dev && isEnabled('EXPO_NO_CLIENT_ENV_VARS') && resolveExpoDir(appRoot)
    ? { customTransformOptions: { preserveEnvVars: true } }
    : {};
}

/**
 * Returns whether Metro found no package for a module specifier. Metro throws the
 * error from the copy of `metro-resolver` that it runs with, which
 * `instanceof` can't match from here. Expo CLI recognizes it the same way.
 */
function isMissingModuleError(error: unknown) {
  return (
    error instanceof Error &&
    'extraPaths' in error &&
    error.constructor.name === 'FailedToResolveNameError'
  );
}

/**
 * Resolves the dependencies of `expo` and `expo-router` from those packages
 * when the app cannot resolve them itself, which is the case with isolated
 * installs such as pnpm's. Expo apps rely on it, for example for
 * `@babel/runtime`.
 *
 * Like Expo CLI's fallback, it runs after Metro's own resolution, which is
 * what the app's resolver delegates to. It therefore gets the specifier that
 * the app's resolver asked for, and it runs only when Metro found no package.
 * It rethrows any other failure, such as a package with a broken `main`.
 */
function createExpoFallbackResolver(
  appRoot: string,
  resolveRequest: CustomResolver | null | undefined,
): CustomResolver {
  const origins = EXPO_ORIGIN_PACKAGES.flatMap((name) => {
    const dir = resolvePackageDir(name, appRoot);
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

  // `context.resolveRequest` is Metro's own resolution here
  const resolveWithFallback: CustomResolver = (
    context,
    moduleName,
    platform,
  ) => {
    try {
      return context.resolveRequest(context, moduleName, platform);
    } catch (error) {
      // `expo/AppEntry.js` imports the app as `../../App`, which only works
      // when `expo` is installed in the app's own node_modules
      if (
        moduleName === '../../App' &&
        EXPO_APP_ENTRY_RE.test(context.originModulePath)
      ) {
        return context.resolveRequest(
          {
            ...context,
            nodeModulesPaths: [],
            originModulePath: path.join(appRoot, 'index.js'),
          },
          './App',
          platform,
        );
      }
      const packageName = getPackageName(moduleName);
      const origin = isMissingModuleError(error)
        ? origins.find(({ dependencies }) => dependencies.has(packageName))
        : undefined;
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

  return (context, moduleName, platform) => {
    if (!resolveRequest) {
      return resolveWithFallback(context, moduleName, platform);
    }
    const resolveMetroRequest = context.resolveRequest;
    return resolveRequest(
      {
        ...context,
        resolveRequest: (delegated, delegatedName, delegatedPlatform) =>
          resolveWithFallback(
            { ...delegated, resolveRequest: resolveMetroRequest },
            delegatedName,
            delegatedPlatform,
          ),
      },
      moduleName,
      platform,
    );
  };
}

/** Hashes the names and values of the variables that Expo's transformer inlines. */
function hashPublicEnv() {
  const hash = createHash('sha1');
  for (const name of Object.keys(process.env).sort()) {
    if (name.startsWith('EXPO_PUBLIC_')) {
      hash.update(`${name}=${process.env[name]}\0`);
    }
  }
  return hash.digest('hex');
}

/**
 * Returns the source of the module that a bundle command serves in place of
 * `expo/virtual/env`, with the `EXPO_PUBLIC_*` variables that are set now.
 *
 * Expo's transformer reads those variables from that module in a development
 * bundle. The module is `process.env`, which Expo CLI fills with a script
 * that it adds to the bundle. That script is shared by everything that runs
 * in the app, so a remote would read the values of its host. A module is
 * part of one bundle. Production bundles do not import it, because there
 * the transformer inlines the values.
 *
 * Returns `undefined` when no such variable is set or the app opts out with
 * `EXPO_NO_CLIENT_ENV_VARS`, which also keeps Expo CLI from adding its script.
 */
export function getExpoEnvModuleCode(): string | undefined {
  const publicEnv: Record<string, string | undefined> = {};
  // sorted, so that the same variables give the same module and cache entry
  for (const name of Object.keys(process.env).sort()) {
    if (name.startsWith('EXPO_PUBLIC_')) {
      publicEnv[name] = process.env[name];
    }
  }
  return isEnabled('EXPO_NO_CLIENT_ENV_VARS') ||
    Object.keys(publicEnv).length === 0
    ? undefined
    : `module.exports = { env: ${JSON.stringify(publicEnv)} };`;
}

/**
 * Keeps a transform that inlined an `EXPO_PUBLIC_*` value from being reused
 * after the value changed. Metro's cache key does not include the values.
 *
 * Since SDK 58, Expo's transformer records the values it inlines in a
 * transform result, and the `VaryingCacheStore` of Expo's Metro config misses
 * when they changed. Expo CLI wraps the cache stores with it, and so does
 * this function. Before SDK 58 nothing records them, so the cache version
 * includes all of the public variables.
 */
function withCacheVary(
  expoDir: string,
  { cacheStores, cacheVersion }: ConfigT,
): Pick<ConfigT, 'cacheStores' | 'cacheVersion'> {
  if (isEnabled('EXPO_NO_CACHE_VARY')) {
    return { cacheStores, cacheVersion };
  }
  const metroConfigDir = resolvePackageDir('@expo/metro-config', expoDir);
  const storePath =
    metroConfigDir &&
    path.join(metroConfigDir, 'build/cache-vary/VaryingCacheStore.js');
  if (!storePath || !fs.existsSync(storePath)) {
    return {
      cacheStores,
      cacheVersion: `${cacheVersion}:expo-public-env:${hashPublicEnv()}`,
    };
  }
  const { VaryingCacheStore } = require(storePath) as {
    VaryingCacheStore: new (store: CacheStore) => CacheStore;
  };
  return {
    cacheStores: cacheStores.map((store) =>
      store instanceof VaryingCacheStore ? store : new VaryingCacheStore(store),
    ),
    cacheVersion,
  };
}

/**
 * Applies what Expo CLI adds to the Metro config of an Expo app and both
 * bundle commands depend on. Returns the config as is for any other app.
 */
export function withExpoCliDefaults(config: ConfigT, appRoot: string): ConfigT {
  const expoDir = resolveExpoDir(appRoot);
  if (!expoDir) {
    return config;
  }

  return {
    ...config,
    ...withCacheVary(expoDir, config),
    resolver: {
      ...config.resolver,
      resolveRequest: createExpoFallbackResolver(
        appRoot,
        config.resolver.resolveRequest,
      ),
    },
    server: {
      ...config.server,
      // Expo's Metro config serves a workspace from its root, and Expo CLI
      // exports assets accordingly. React Native's CLI saves them relative to
      // the server root, while the bundle refers to them relative to Metro's
      // project root, so both have to be the same directory.
      unstable_serverRoot: config.projectRoot,
    },
  };
}

/**
 * Adds Expo's streams polyfill to the bundle of a host, like Expo CLI does on
 * native platforms. Expo's global `fetch` reads responses with
 * `ReadableStream`. Remotes run on the globals of their host.
 *
 * `@expo/metro-config` 0.20.8 and 0.20.9, which `expo` 53.0.0 and 53.0.1
 * install, add a `require` of Babel's `defineProperty` helper to this script.
 * A script cannot `require`, so the Federation transformer replaces the
 * `require` with Babel's inline copy of the helper.
 */
export function withExpoStreamsPolyfill(
  config: ConfigT,
  appRoot: string,
): ConfigT {
  const expoDir = resolveExpoDir(appRoot);
  const streamsPolyfill = expoDir && path.join(expoDir, 'virtual/streams.js');
  if (!streamsPolyfill || !fs.existsSync(streamsPolyfill)) {
    return config;
  }

  return {
    ...config,
    serializer: {
      ...config.serializer,
      getPolyfills: (options) => {
        const polyfills = config.serializer.getPolyfills(options);
        return polyfills.includes(streamsPolyfill)
          ? polyfills
          : [...polyfills, streamsPolyfill];
      },
    },
  };
}
