import path from 'node:path';

type ResolveFn = typeof require.resolve;

const isUnavailable = (error: unknown) =>
  error !== null &&
  typeof error === 'object' &&
  'code' in error &&
  (error.code === 'MODULE_NOT_FOUND' ||
    error.code === 'ERR_PACKAGE_PATH_NOT_EXPORTED');

// The native plugin has already selected its entry before this lookup runs.
// Keep its historical root and recognize its newer public-entry preference.
// Optional probes must not reject an older native runtime's usable root.
export function resolveNativeRuntimeEntries(
  request: string,
  legacyEntry: string,
  implementation: string,
  resolve: ResolveFn = require.resolve,
): string[] {
  const options = { paths: [implementation] };
  let packageRoot: string;
  try {
    packageRoot =
      path.dirname(resolve(request + '/package.json', options)) + path.sep;
  } catch {
    return [legacyEntry];
  }
  if (!legacyEntry.startsWith(packageRoot)) return [legacyEntry];

  const subpaths = [
    ...(request === '@module-federation/runtime' ? ['bundler-interop'] : []),
    'bundler',
    'dist/index.js',
  ];
  for (const subpath of subpaths) {
    try {
      const entry = resolve(request + '/' + subpath, options);
      if (entry.startsWith(packageRoot)) {
        return entry === legacyEntry ? [legacyEntry] : [legacyEntry, entry];
      }
    } catch (error) {
      // A malformed optional export must not change an older native compiler's
      // usable root, or authorize a different fallback entry. Newer natives
      // report their own resolution error before this plugin is installed.
      if (!isUnavailable(error)) return [legacyEntry];
    }
  }
  return [legacyEntry];
}
