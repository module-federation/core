---
'@module-federation/metro': patch
'@module-federation/sdk': patch
'@module-federation/enhanced': patch
---

Read the default shared `requiredVersion` from `package.json` the way webpack does. Metro now checks `optionalDependencies` and `peerDependencies` as well as `dependencies` and `devDependencies`, takes the version from a git dependency's `#semver:` hash, and treats a range that is not a version, such as `workspace:*`, as any version. Before, Metro passed `workspace:*` through unchanged, so with `strictVersion: true` no version could satisfy it. A `requiredVersion` that is neither a string nor `false` is now a config error.

The range parser moves from `@module-federation/enhanced` to `@module-federation/sdk` as `getRequiredVersionFromDescriptionFile` and `normalizeVersion`, so webpack and Metro share one implementation.

Metro normalizes Git branches and commits in dependency URL fragments to an unconstrained requirement instead of an impossible package version, and preserves case-sensitive prerelease identifiers in version tags and explicit `#semver:` ranges. GitHub `owner/repo` shorthand, with or without a fragment, follows the same rules even when the owner begins with `v` or a digit. These corrections are local to Metro; SDK and enhanced parsing behavior and the core runtime remain unchanged. The extracted SDK helper explicitly returns `undefined` when no dependency is found, and SDK build-flag access uses index-signature syntax to satisfy its TypeScript settings without changing emitted JavaScript.
