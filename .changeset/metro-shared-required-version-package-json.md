---
'@module-federation/metro': patch
'@module-federation/sdk': patch
'@module-federation/enhanced': patch
---

Read the default shared `requiredVersion` from `package.json` the way webpack does. Metro now checks `optionalDependencies` and `peerDependencies` as well as `dependencies` and `devDependencies`, takes the version from a git dependency's `#semver:` hash, and treats a range that is not a version, such as `workspace:*`, as any version. Before, Metro passed `workspace:*` through unchanged, so with `strictVersion: true` no version could satisfy it. A `requiredVersion` that is neither a string nor `false` is now a config error.

The range parser moves from `@module-federation/enhanced` to `@module-federation/sdk` as `getRequiredVersionFromDescriptionFile` and `normalizeVersion`, so webpack and Metro share one implementation.
