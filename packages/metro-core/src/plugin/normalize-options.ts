import fs from 'node:fs';
import path from 'node:path';
import { validRange } from 'semver';
import {
  getRequiredVersionFromDescriptionFile,
  normalizeVersion,
} from '@module-federation/sdk';
import type {
  ModuleFederationConfig,
  ModuleFederationConfigNormalized,
  ShareObject,
} from '../types';
import { DEFAULT_ENTRY_FILENAME } from './constants';
import { toPosixPath } from './helpers';

interface ProjectConfig {
  projectRoot: string;
  tmpDirPath: string;
}

export function normalizeOptions(
  options: ModuleFederationConfig,
  { projectRoot, tmpDirPath }: ProjectConfig,
): ModuleFederationConfigNormalized {
  const shared = getNormalizedShared(options, projectRoot);
  const remotes = getNormalizedRemotes(options);
  const exposes = getNormalizedExposes(options);
  const shareStrategy = getNormalizedShareStrategy(options);
  const plugins = getNormalizedPlugins(options, tmpDirPath, projectRoot);

  return {
    // validated in validateOptions before normalization
    name: options.name as string,
    filename: options.filename ?? DEFAULT_ENTRY_FILENAME,
    remotes,
    exposes,
    shared,
    shareStrategy,
    plugins,
    dts: options.dts ?? false,
  };
}

function getNormalizedRemotes(
  options: ModuleFederationConfig,
): Record<string, string> {
  return { ...((options.remotes ?? {}) as Record<string, string>) };
}

function getNormalizedExposes(
  options: ModuleFederationConfig,
): Record<string, string> {
  return { ...((options.exposes ?? {}) as Record<string, string>) };
}

function getNormalizedShared(
  options: ModuleFederationConfig,
  projectRoot: string,
): ShareObject {
  const pkg = getProjectPackageJson(projectRoot);
  const sharedInput = options.shared ?? {};
  const shared = Object.entries(sharedInput).reduce(
    (acc, [sharedName, config]) => {
      if (typeof config === 'string') {
        return acc;
      }

      const metroSharedConfig = {
        ...(config as ShareObject[string]),
      };
      acc[sharedName] = metroSharedConfig;
      return acc;
    },
    {} as ShareObject,
  );

  // force all shared modules in host to be eager
  if (!options.exposes) {
    for (const sharedName of Object.keys(shared)) {
      shared[sharedName].eager = true;
    }
  }

  // default requiredVersion, read from package.json the way webpack does
  for (const sharedName of Object.keys(shared)) {
    if (shared[sharedName].requiredVersion === undefined) {
      shared[sharedName].requiredVersion = getNormalizedRequiredVersion(
        pkg,
        sharedName,
      );
    }
  }

  // auto-include `react-native/Libraries/Network/RCTNetworking`
  if (!shared['react-native/Libraries/Network/RCTNetworking']) {
    const reactNativeSharedConfig = shared['react-native'];
    // use the same config as `react-native`
    shared['react-native/Libraries/Network/RCTNetworking'] =
      reactNativeSharedConfig;
  }

  return shared;
}

function getNormalizedRequiredVersion(
  pkg: Record<string, any>,
  sharedName: string,
): string | undefined {
  let inferred = getRequiredVersionFromDescriptionFile(pkg, sharedName);
  if (!inferred) return inferred;

  const field = [
    'optionalDependencies',
    'dependencies',
    'peerDependencies',
    'devDependencies',
  ].find(
    (field) =>
      pkg[field] && typeof pkg[field] === 'object' && sharedName in pkg[field],
  );
  const dependency = field ? pkg[field][sharedName] : undefined;
  if (typeof dependency !== 'string') return inferred;
  let request = dependency.trim();

  // The SDK treats a leading "v" or digit as a range before parsing Git URLs.
  // Give GitHub shorthand an explicit protocol so names such as vercel/next.js
  // still reach its Git parser, without changing that shared SDK behavior.
  if (
    inferred === request &&
    /^[a-z\d][a-z\d-]*\/[a-z\d_.-]+(?:#|$)/i.test(request)
  ) {
    request = `github:${request}`;
    inferred = normalizeVersion(request);
  }

  const hash = request.indexOf('#');
  if (hash === -1) return inferred;
  // Some supported URLs derive the requirement from the path (for example,
  // GitHub /tree/version). Leave those results with the SDK's parser.
  if (normalizeVersion(request.slice(0, hash))) return inferred;

  const rawRef = request.slice(hash + 1).trim();
  let ref: string;
  try {
    ref = decodeURIComponent(rawRef);
  } catch {
    return inferred;
  }

  const withoutSemverPrefix = (value: string) =>
    value.slice(0, 7).toLowerCase() === 'semver:' && value.length > 7
      ? value.slice(7)
      : value;
  // The SDK already recognizes the Git URL. Its legacy parser decodes full
  // URLs but leaves shorthand fragments encoded, and lowercases their text.
  // Only adjust a fragment that accounts for that parser's actual result.
  if (
    ![rawRef, ref].some(
      (value) =>
        withoutSemverPrefix(value).toLowerCase() === inferred.toLowerCase(),
    )
  ) {
    return inferred;
  }

  if (ref.slice(0, 7).toLowerCase() === 'semver:') {
    // An explicit declaration belongs to the consumer's range validation.
    // In particular, an empty/invalid declaration must not become a wildcard.
    return ref.slice(7).trim() || inferred;
  }

  const tag = ref.trim();
  const range = tag.startsWith('V') ? `v${tag.slice(1)}` : tag;
  // Unmarked numeric refs can be Git commits even though semver treats them
  // as major-version ranges. Branch names and other commits imply no range.
  return /^\d+$/.test(range) || !validRange(range) ? '' : range;
}

function getNormalizedShareStrategy(options: ModuleFederationConfig) {
  // this is different from the default share strategy in mf-core
  // it makes more sense to have loaded-first as default on mobile
  // in order to avoid longer TTI upon app startup
  return options.shareStrategy ?? 'loaded-first';
}

function getNormalizedPlugins(
  options: ModuleFederationConfig,
  tmpDirPath: string,
  projectRoot: string,
) {
  const runtimePlugins = getNormalizedRuntimePlugins(options);
  const plugins = options.plugins ?? [];

  // auto-inject 'metro-core-plugin' runtime plugin
  const allPlugins = [
    require.resolve('../modules/metroCorePlugin.ts'),
    ...runtimePlugins,
    ...plugins,
  ];

  const deduplicatedPlugins = Array.from(new Set(allPlugins));

  // make local file paths relative to the tmp dir; keep package specifiers unchanged
  return deduplicatedPlugins.map((pluginPath) => {
    if (!isLocalPluginPath(pluginPath, projectRoot)) {
      return pluginPath;
    }
    const resolvedPluginPath = path.isAbsolute(pluginPath)
      ? pluginPath
      : path.resolve(projectRoot, pluginPath);
    return toPosixPath(path.relative(tmpDirPath, resolvedPluginPath));
  });
}

function isLocalPluginPath(pluginPath: string, projectRoot: string) {
  if (path.isAbsolute(pluginPath)) {
    return true;
  }
  if (pluginPath.startsWith('./') || pluginPath.startsWith('../')) {
    return true;
  }
  return fs.existsSync(path.resolve(projectRoot, pluginPath));
}

function getNormalizedRuntimePlugins(
  options: ModuleFederationConfig,
): string[] {
  const runtimePlugins = options.runtimePlugins ?? [];
  const normalizedRuntimePlugins: string[] = [];

  runtimePlugins.forEach((runtimePlugin) => {
    if (typeof runtimePlugin === 'string') {
      normalizedRuntimePlugins.push(runtimePlugin);
      return;
    }

    if (Array.isArray(runtimePlugin)) {
      const [pluginPath] = runtimePlugin;
      if (typeof pluginPath === 'string') {
        normalizedRuntimePlugins.push(pluginPath);
      }
    }
  });

  return normalizedRuntimePlugins;
}

function getProjectPackageJson(projectRoot: string): Record<string, any> {
  const packageJsonPath = path.join(projectRoot, 'package.json');
  return JSON.parse(fs.readFileSync(packageJsonPath, 'utf-8'));
}
