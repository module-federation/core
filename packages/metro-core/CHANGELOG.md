# @module-federation/metro

## 2.9.7

### Patch Changes

- @module-federation/runtime@2.9.7
- @module-federation/sdk@2.9.7
- @module-federation/dts-plugin@2.9.7

## 2.9.6

### Patch Changes

- d429b9c: Handle remote HMR URLs with implicit or default ports and IPv6 hosts without relying on the native URL polyfill. Compare the server scheme, hostname, and effective port in the React Native compatibility client, so a different port or an origin embedded in a path cannot register a foreign graph.
- 9a8aaf3: Keep host split imports on the host's loader after a remote entry runs. The Federation transformer uses the prefix Metro supplies for each bundle instead of reading the last entry's prefix at runtime.
- 6076909: fix(metro): load only the shared modules a remote declares in its `init`. A remote no longer fails to initialize with `#RUNTIME-015` (`TypeError: undefined is not a function`) when the share scope it is given holds a package that it doesn't declare.
- ab0840f: Keep Fast Refresh working in Metro and Expo remotes after another bundle loads. A remote uses its own Refresh adapter if it has one. Otherwise, it looks up the renderer that loaded it. Nested remotes inherit that renderer, and a failed load does not prevent a retry from using the right adapter.
- Updated dependencies [057acf3]
  - @module-federation/dts-plugin@2.9.6
  - @module-federation/runtime@2.9.6
  - @module-federation/sdk@2.9.6

## 2.9.5

### Patch Changes

- 2d0f786: fix(metro): find `@react-native/community-cli-plugin` when `react-native` is a symlink. `bundle-mf-host` no longer fails with "Community CLI plugin is not installed." for React Native Community CLI projects installed with pnpm.
- 7ed1f3f: fix(metro): load an eager shared module synchronously when it is required before its async load finishes. A host entry that imports a shared package other than `react` or `react-native` no longer gets an empty object at startup.
- 89d5987: fix(metro): keep the federation bundle loader installed under Expo. Expo's own loader no longer replaces it in a host, and a remote that does not bundle `expo` no longer fails its first split bundle with "undefined is not a function".
- ce6960a: fix(metro): replace Expo's `getDevServer` in a remote, as is already done for React Native's. Under Expo CLI a remote's HMR client registered the host's entry with the remote's dev server, and the app reloaded in a loop. The replacement module now also returns `bundleLoadedFromServer: true`, as React Native's and Expo's `getDevServer` do.
- e40b11f: fix(metro): prefix the require globals in Expo CLI's require runtime. A host or remote served by Expo CLI no longer fails with "Property '<name>\_\_r' doesn't exist".
- 3342314: fix(metro): rewrite only the path of dev server URLs. An entry whose name is also part of the server's host, such as a remote named `host` served from `localhost`, no longer breaks HMR registration and symbolication.
- Updated dependencies [394619a]
- Updated dependencies [5c54699]
- Updated dependencies [394619a]
  - @module-federation/sdk@2.9.5
  - @module-federation/runtime@2.9.5
  - @module-federation/dts-plugin@2.9.5

## 2.9.4

### Patch Changes

- Updated dependencies [28187fb]
  - @module-federation/sdk@2.9.4
  - @module-federation/dts-plugin@2.9.4
  - @module-federation/runtime@2.9.4

## 2.9.3

### Patch Changes

- Updated dependencies [9135b23]
  - @module-federation/runtime@2.9.3
  - @module-federation/sdk@2.9.3
  - @module-federation/dts-plugin@2.9.3

## 2.9.2

### Patch Changes

- Updated dependencies [000f3fa]
- Updated dependencies [7f0ac8b]
  - @module-federation/dts-plugin@2.9.2
  - @module-federation/runtime@2.9.2
  - @module-federation/sdk@2.9.2

## 2.9.1

### Patch Changes

- Updated dependencies [796d6ad]
  - @module-federation/dts-plugin@2.9.1
  - @module-federation/runtime@2.9.1
  - @module-federation/sdk@2.9.1

## 2.9.0

### Patch Changes

- Updated dependencies [df8b40f]
- Updated dependencies [df8b40f]
  - @module-federation/runtime@2.9.0
  - @module-federation/dts-plugin@2.9.0
  - @module-federation/sdk@2.9.0

## 2.8.2

### Patch Changes

- @module-federation/runtime@2.8.2
- @module-federation/dts-plugin@2.8.2
- @module-federation/sdk@2.8.2

## 2.8.1

### Patch Changes

- 1ed404a: fix(metro): normalize Windows separators before encoding parent directory segments in split-bundle URLs.
- Updated dependencies [d901e2c]
- Updated dependencies [641a0b6]
  - @module-federation/sdk@2.8.1
  - @module-federation/dts-plugin@2.8.1
  - @module-federation/runtime@2.8.1

## 2.8.0

### Patch Changes

- 2dc9a40: chore: bump Rock dependencies to 0.14.1
- d4da7fb: fix: normalize Metro paths on Windows
- 7c4ac9f: Support TypeScript 7 in Metro projects.
- Updated dependencies [ea490ae]
- Updated dependencies [6ee67dc]
- Updated dependencies [681e5d2]
  - @module-federation/sdk@2.8.0
  - @module-federation/dts-plugin@2.8.0
  - @module-federation/runtime@2.8.0

## 2.7.0

### Patch Changes

- 61fe85d: chore(deps): upgrade `@rslib/core` to 0.23.2, `@rsbuild/core` to 2.1.4, and `@rsbuild/plugin-react`/`plugin-vue`/`plugin-sass` to their 2.x latest across dev dependencies. `create-module-federation` templates are updated so newly scaffolded projects pick up the same versions. `@module-federation/modern-js-v3` is realigned to `@modern-js/* 3.5.0` (which uses `@rsbuild/core 2.1.0`) to resolve a `Rspack` type mismatch between the upgraded `@module-federation/rsbuild-plugin` and modern-js's own rsbuild embedding. Peer dependency ranges are untouched.
- Updated dependencies [a7351f3]
- Updated dependencies [dcc640b]
- Updated dependencies [9958086]
  - @module-federation/dts-plugin@2.7.0
  - @module-federation/sdk@2.7.0
  - @module-federation/runtime@2.7.0

## 2.6.0

### Patch Changes

- Updated dependencies [2a7f724]
  - @module-federation/dts-plugin@2.6.0
  - @module-federation/runtime@2.6.0
  - @module-federation/sdk@2.6.0

## 2.5.1

### Patch Changes

- Updated dependencies [b79ba22]
- Updated dependencies [b553153]
- Updated dependencies [b9b3b8c]
  - @module-federation/dts-plugin@2.5.1
  - @module-federation/sdk@2.5.1
  - @module-federation/runtime@2.5.1

## 2.5.0

### Minor Changes

- 5d4095d: feat(metro): add manifest SHA-256 bundle hashes and optional cache layer integration for bundle loading.

  Credit: originally contributed by @zhongwuzw in #4576.

### Patch Changes

- 6c9d2ee: feat(metro): support manifest hashes in dev builds to enable testing federated module caching during development
- Updated dependencies [5d4095d]
- Updated dependencies [d433ec9]
- Updated dependencies [0716c11]
- Updated dependencies [13dce52]
- Updated dependencies [41281f4]
  - @module-federation/sdk@2.5.0
  - @module-federation/runtime@2.5.0
  - @module-federation/dts-plugin@2.5.0

## 2.4.0

### Patch Changes

- Updated dependencies [5eba770]
- Updated dependencies [3a3414c]
- Updated dependencies [13b1e84]
  - @module-federation/sdk@2.4.0
  - @module-federation/runtime@2.4.0
  - @module-federation/dts-plugin@2.4.0

## 2.3.3

### Patch Changes

- Updated dependencies [6d33275]
  - @module-federation/dts-plugin@2.3.3
  - @module-federation/runtime@2.3.3
  - @module-federation/sdk@2.3.3

## 2.3.2

### Patch Changes

- Updated dependencies [1c02710]
  - @module-federation/dts-plugin@2.3.2
  - @module-federation/runtime@2.3.2
  - @module-federation/sdk@2.3.2

## 2.3.1

### Patch Changes

- @module-federation/runtime@2.3.1
- @module-federation/sdk@2.3.1
- @module-federation/dts-plugin@2.3.1

## 2.3.0

### Patch Changes

- Updated dependencies [eb26065]
- Updated dependencies [8f2ec9b]
  - @module-federation/dts-plugin@2.3.0
  - @module-federation/sdk@2.3.0
  - @module-federation/runtime@2.3.0

## 2.2.3

### Patch Changes

- @module-federation/runtime@2.2.3
- @module-federation/sdk@2.2.3
- @module-federation/dts-plugin@2.2.3

## 2.2.2

### Patch Changes

- Updated dependencies [95282ac]
  - @module-federation/dts-plugin@2.2.2
  - @module-federation/runtime@2.2.2
  - @module-federation/sdk@2.2.2

## 2.2.1

### Patch Changes

- @module-federation/runtime@2.2.1
- @module-federation/sdk@2.2.1
- @module-federation/dts-plugin@2.2.1

## 2.2.0

### Patch Changes

- Updated dependencies [c856ec1]
- Updated dependencies [12240bb]
- Updated dependencies [e5dd6ef]
- Updated dependencies [079aecd]
  - @module-federation/sdk@2.2.0
  - @module-federation/dts-plugin@2.2.0
  - @module-federation/runtime@2.2.0

## 2.1.0

### Patch Changes

- 11d4af3: ci: add Metro e2e coverage to local CI and reuse the same Metro e2e runner in both local CI and GitHub Actions.
- 5eef805: fix Metro Windows compatibility by normalizing path handling and source URL generation across absolute and relative entry paths, and tighten expose key resolution to avoid incorrect extension fallback matches.
- 374f5c2: refactor and harden Metro module federation config handling by deduplicating normalized runtime plugins, tightening option validation, and improving warnings for unsupported/deprecated options, including deprecating `plugins` in favor of `runtimePlugins`.
- e1970eb: Add optional dts-plugin support for Metro remotes. When `dts` is enabled in `withModuleFederation` config, both `bundle-mf-remote` and remote `start` mode can generate `@mf-types.zip` / `@mf-types.d.ts`, populate `mf-manifest.json` `metaData.types`, and serve the generated type assets from the Metro temp directory in development.
- Updated dependencies [6235711]
- Updated dependencies [918294f]
- Updated dependencies [5954fe7]
- Updated dependencies [918294f]
  - @module-federation/dts-plugin@2.1.0
  - @module-federation/runtime@2.1.0
  - @module-federation/sdk@2.1.0

## 2.0.1

### Patch Changes

- 28a2db4: Add Metro 0.83 compatibility layer. Metro 0.83 introduced a restrictive `exports` field that only allows `metro/private/*` paths instead of direct `metro/src/*` imports. This adds a `metro-compat` utility that dynamically resolves the correct import path, ensuring compatibility with both Metro 0.82 and 0.83+.
  - @module-federation/runtime@2.0.1
  - @module-federation/sdk@2.0.1

## 2.0.0

### Patch Changes

- @module-federation/runtime@2.0.0
- @module-federation/sdk@2.0.0

## 0.24.1

### Patch Changes

- @module-federation/runtime@0.24.1
- @module-federation/sdk@0.24.1

## 0.24.0

### Patch Changes

- @module-federation/runtime@0.24.0
- @module-federation/sdk@0.24.0

## 0.23.0

### Patch Changes

- @module-federation/runtime@0.23.0
- @module-federation/sdk@0.23.0

## 0.22.1

### Patch Changes

- @module-federation/runtime@0.22.1
- @module-federation/sdk@0.22.1

## 0.22.0

### Patch Changes

- @module-federation/runtime@0.22.0
- @module-federation/sdk@0.22.0

## 0.21.6

### Patch Changes

- @module-federation/runtime@0.21.6
- @module-federation/sdk@0.21.6

## 0.21.5

### Patch Changes

- Updated dependencies [94d8868]
  - @module-federation/sdk@0.21.5
  - @module-federation/runtime@0.21.5

## 0.21.4

### Patch Changes

- Updated dependencies [a50e068]
  - @module-federation/sdk@0.21.4
  - @module-federation/runtime@0.21.4

## 0.21.3

### Patch Changes

- @module-federation/runtime@0.21.3
- @module-federation/sdk@0.21.3

## 0.21.2

### Patch Changes

- @module-federation/runtime@0.21.2
- @module-federation/sdk@0.21.2

## 0.21.1

### Patch Changes

- @module-federation/runtime@0.21.1
- @module-federation/sdk@0.21.1

## 0.21.0

### Patch Changes

- Updated dependencies [d1e90a4]
  - @module-federation/sdk@0.21.0
  - @module-federation/runtime@0.21.0

## 0.20.0

### Patch Changes

- Updated dependencies [e89e972]
- Updated dependencies [37346d4]
- Updated dependencies [639a83b]
  - @module-federation/runtime@0.20.0
  - @module-federation/sdk@0.20.0

## 0.19.1

### Patch Changes

- Updated dependencies
  - @module-federation/sdk@0.19.1
  - @module-federation/runtime@0.19.1

## 0.19.0

### Patch Changes

- @module-federation/runtime@0.19.0
- @module-federation/sdk@0.19.0

## 0.18.4

### Patch Changes

- 14e0c78: Initial Release of Metro package
- Updated dependencies [8061f8c]
  - @module-federation/runtime@0.18.4
  - @module-federation/sdk@0.18.4
