import fs from 'node:fs';
import path from 'node:path';
import type { ConfigT } from 'metro-config';
import type { CustomResolver } from 'metro-resolver';

// The bundle commands run in React Native's CLI. In an Expo app that replaces
// Expo CLI (`expo export:embed`), which loads the project's `.env` files and
// extends the project's Metro config before it bundles. This module does the
// same for the bundle commands, so their bundles run like the ones Expo CLI
// builds.

/** Packages whose dependencies Expo CLI resolves for the whole project. */
const EXPO_ORIGIN_PACKAGES = ['expo', 'expo-router'];

interface PackageJson {
  dependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
}

function resolvePackageDir(name: string, from: string): string | undefined {
  try {
    return path.dirname(
      require.resolve(`${name}/package.json`, { paths: [from] }),
    );
  } catch {
    return undefined;
  }
}

function getPackageName(moduleName: string) {
  const segments = moduleName.split('/');
  return moduleName.startsWith('@')
    ? segments.slice(0, 2).join('/')
    : segments[0];
}

/**
 * Loads the project's `.env` files like Expo CLI does before it bundles, so
 * that `EXPO_PUBLIC_*` variables are inlined. Variables that are already set
 * are kept. Does nothing outside an Expo project.
 */
export function loadExpoEnv(projectRoot: string, dev: boolean) {
  const expoDir = resolvePackageDir('expo', projectRoot);
  if (!expoDir) {
    return;
  }
  // a dependency of `expo` or, in older SDKs, only of its CLI
  const envDir =
    resolvePackageDir('@expo/env', expoDir) ??
    resolvePackageDir(
      '@expo/env',
      resolvePackageDir('@expo/cli', expoDir) ?? expoDir,
    );
  if (!envDir) {
    return;
  }
  const expoEnv = require(envDir) as {
    loadProjectEnv: (projectRoot: string, options: { mode: string }) => unknown;
  };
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
    if (!dir) {
      return [];
    }
    const pkg = JSON.parse(
      fs.readFileSync(path.join(dir, 'package.json'), 'utf-8'),
    ) as PackageJson;
    const optionalPeers = Object.entries(pkg.peerDependenciesMeta ?? {})
      .filter(([, meta]) => meta.optional)
      .map(([peerName]) => peerName);
    return [
      {
        dir,
        dependencies: new Set([
          ...Object.keys(pkg.dependencies ?? {}),
          ...optionalPeers,
        ]),
      },
    ];
  });

  return (context, moduleName, platform) => {
    try {
      return resolveRequest
        ? resolveRequest(context, moduleName, platform)
        : context.resolveRequest(context, moduleName, platform);
    } catch (error) {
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
 * Applies what Expo CLI adds to the project's Metro config and the bundle
 * commands depend on. Returns the config as is outside an Expo project.
 */
export function withExpoCliDefaults(config: ConfigT): ConfigT {
  const expoDir = resolvePackageDir('expo', config.projectRoot);
  if (!expoDir) {
    return config;
  }

  // Expo's global `fetch` reads responses with ReadableStream, which Expo CLI
  // polyfills on native platforms.
  const streamsPolyfill = path.join(expoDir, 'virtual/streams.js');
  const hasStreamsPolyfill = fs.existsSync(streamsPolyfill);

  return {
    ...config,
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
