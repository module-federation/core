# @module-federation/sdk

## 2.9.7

## 2.9.6

## 2.9.5

### Patch Changes

- 394619a: Preserve same-scope, same-version shared layer variants during runtime registration, selection, remote replacement, and snapshot asset matching. Keep unlayered share-scope entries compatible with older runtimes; layered requests prefer an exact layer and use an unlayered provider only when the requested layer is absent.

  Keep shared-scope initialization compatible with the native Lynx bytecode parser.

  Register packages and versions as own entries without reusing inherited properties on share scopes.

- 5c54699: Preserve same-version shared implementations in different scalar share scopes during Webpack runtime registration and manifest generation. Keep each scope’s assets separate while retaining legacy public shared IDs. Resolve aliased shared configuration by share key, scope, and layer, and preserve disabled version requirements. Emit the public share key in `mf-stats.json` and `mf-manifest.json` even when `disableAssetsAnalyze` is enabled.

  Shares without their own scope inherit the plugin's scope. Both manifest readers use the matching prefix's options for subpath shares in default and custom scopes.

- 394619a: Preserve shared and exposed module layers when reading Rspack and webpack stats or regenerating manifests. Keep public expose aliases, resolved imports, requirements, and chunk assets associated, including multi-import exposes and disabled asset analysis.

  Support named expose layers in enhanced Webpack. Preserve module-rule precedence and assets for merged expose chunks, and accept the same layer configuration with manifests enabled or disabled.

  Resolve relative shared requests and fallbacks with an explicit issuer layer from the importing module's directory.

## 2.9.4

### Patch Changes

- 28187fb: Support webpack 5.112's relocated internals while preserving older layouts. Resolve each candidate through the caller's resolver and accept it only inside the caller's webpack package.

  Resolve the active compiler in CommonJS and ES modules. `getWebpackPath` returns the entry of the webpack package that contains the compiler, or an empty string for a bundled compiler. Keep the SDK browser entry free of Node-only resolver dependencies.

  Generate output paths with webpack's `chunkRootOutputDir` on 5.110 and later. On older webpack, use the real chunk filename so hashes containing `/` have the correct depth. This applies to the federation runtime and the Node chunk loading and public path runtime modules.

  For async startup with ESM output, check `output.module` instead of `experiments.outputModule`, which webpack 5.112 ignores. Detect top-level await from `output.environment.topLevelAwait` on webpack 5.111 and later, and treat it as available on 5.102 to 5.110, where webpack removed `experiments.topLevelAwait`. Use namespace imports in independent shared builds so packages without a default export compile.

## 2.9.3

### Patch Changes

- 9135b23: Emit CommonJS declarations as `.d.cts` and point the `require` types
  condition at them. The CJS and ESM builds previously wrote the same `.d.ts`
  path at the same time, which could leave a torn declaration file.

## 2.9.2

## 2.9.1

## 2.9.0

## 2.8.2

## 2.8.1

### Patch Changes

- d901e2c: Use manifest expose assets for Next.js chunk flushing, including aliased remotes, and derive legacy federated stats compatibility assets without an extra Webpack stats traversal.

## 2.8.0

### Patch Changes

- ea490ae: Allow builds to exclude unused remote consumption and shared capabilities, and automatically omit Webpack container initialization when no exposes are configured.

## 2.7.0

### Minor Changes

- dcc640b: chore(sdk): drop the `node-fetch` fallback and optional peer dependency. Native `fetch` was already preferred everywhere it exists (Node 18+); the fallback only fired on EOL Node versions, where the loader-hook path was broken anyway. Removes up to ~9MB of optional install weight (`web-streams-polyfill` et al).

### Patch Changes

- 9958086: Handle Node.js built-in imports in the Node ESM remote loader.

## 2.6.0

## 2.5.1

### Patch Changes

- b9b3b8c: Fix Windows manifest type URL resolution in dts-plugin consumeTypes and allow the default IP family option to auto-select with `0`.

## 2.5.0

### Patch Changes

- 5d4095d: feat(metro): add manifest SHA-256 bundle hashes and optional cache layer integration for bundle loading.

  Credit: originally contributed by @zhongwuzw in #4576.

- 0716c11: Track preload resource results and expose resource context to loader hooks.

## 2.4.0

### Minor Changes

- 13b1e84: chore: remove the legacy Data Prefetch package and its related configuration, manifest fields, and runtime hooks.

### Patch Changes

- 5eba770: Widen node-fetch peerOptional range from `^3.3.2` to `^2.7.0 || ^3.3.2` to resolve version conflict with `@module-federation/node`.

## 2.3.3

## 2.3.2

## 2.3.1

## 2.3.0

### Minor Changes

- eb26065: feat(dts-plugin): add `dts.generateTypes.afterGenerate` callback

  Allows users to hook into the type generation lifecycle from
  `dts.generateTypes`. The callback runs after each successful type generation in
  both dev and prod modes, making it possible to do follow-up work with the
  generated files.

  ```ts
  new ModuleFederationPlugin({
    dts: {
      generateTypes: {
        afterGenerate: async ({ zipTypesPath, apiTypesPath }) => {
          await analyzeTypesAndGenerateJson({
            zipTypesPath,
            apiTypesPath,
          });
        },
      },
    },
  });
  ```

### Patch Changes

- 8f2ec9b: fix(sdk): capture timeout network error

## 2.2.3

## 2.2.2

## 2.2.1

## 2.2.0

### Minor Changes

- c856ec1: Add `isBrowserEnvValue` as a tree-shakable ENV_TARGET-aware constant while
  preserving the `isBrowserEnv()` function. Internal runtime and bridge callers
  use the constant to enable bundler dead-code elimination without breaking the
  public API.
- 12240bb: feat(dts-plugin): support custom outputDir for DTS type emission

  Expose the `outputDir` option in `DtsRemoteOptions` so users can configure where `@mf-types.zip` and `@mf-types.d.ts` are emitted. Fix `GenerateTypesPlugin` to use `path.relative()` for correct asset placement in subdirectories.

### Patch Changes

- e5dd6ef: feat(runtime-core): enhance error handling for script loading and execution

## 2.1.0

### Patch Changes

- 918294f: Add runtime-safe access helpers for webpack require, webpack share-scope globals, and ignored dynamic imports, and migrate core/node runtime loaders to use these helpers. The helpers are exposed via a standalone `@module-federation/sdk/bundler` entrypoint so they can be built and consumed independently from the SDK main index bundle.

## 2.0.1

## 2.0.0

## 0.24.1

## 0.24.0

## 0.23.0

## 0.22.1

## 0.22.0

## 0.21.6

## 0.21.5

### Patch Changes

- 94d8868: Fix a Typescript TS1170 error with the SDK on Typescript > 5.7.0

## 0.21.4

### Patch Changes

- a50e068: refactor(manifest): collect assets from build hook

## 0.21.3

## 0.21.2

## 0.21.1

## 0.21.0

### Patch Changes

- d1e90a4: feat: add log stack trace in debug mode

## 0.20.0

### Patch Changes

- 37346d4: change NameTransformSymbol to literal type for TS <5.7.0
- 639a83b: use TSC instead of SWC

## 0.19.1

### Patch Changes

- chore: bump

## 0.19.0

## 0.18.4

### Patch Changes

- 8061f8c: add sourcemaps to fix builds

## 0.18.3

## 0.18.2

## 0.18.1

### Patch Changes

- 0bf3a3a: fix(node): prevent infinite recursion in module imports
  - Add import cache to prevent infinite recursion when modules have circular dependencies
  - Cache import promises to ensure each module is only imported once
  - Clear cache on import errors to allow retry attempts
  - Add comprehensive test coverage for recursion scenarios

## 0.18.0

### Minor Changes

- f6381e6: Added `family` option to DTS plugin

## 0.17.1

### Patch Changes

- a7cf276: chore: upgrade NX to 21.2.3, Storybook to 9.0.9, and TypeScript to 5.8.3
  - Upgraded NX from 21.0.3 to 21.2.3 with workspace configuration updates
  - Migrated Storybook from 8.3.5 to 9.0.9 with updated configurations and automigrations
  - Upgraded TypeScript from 5.7.3 to 5.8.3 with compatibility fixes
  - Fixed package exports and type declaration paths across all packages
  - Resolved module resolution issues and TypeScript compatibility problems
  - Updated build configurations and dependencies to support latest versions

## 0.17.0

## 0.16.0

### Minor Changes

- 1485fcf: added flag to fetch types from remote when building in production.

## 0.15.0

## 0.14.3

## 0.14.2

## 0.14.1

## 0.14.0

### Minor Changes

- 82b8cac: Introduced environment-specific handling for `createScriptNode` and `loadScriptNode` functions and added build optimization options.
  - Declared `ENV_TARGET` constant to differentiate between 'web' and 'node' environments.
  - Modified `createScriptNode` and `loadScriptNode` to execute only in Node.js environment.
    - Throws an error if attempted in a non-Node.js environment.
  - Added logging for debugging purposes.
  - Introduced `optimization` options in `ModuleFederationPluginOptions`.
    - Added config for `disableSnapshot` and `target` environment optimizations.

## 0.13.1

## 0.13.0

### Patch Changes

- 38f324f: Disable live bindings on cjs builds of the runtime packages

## 0.12.0

### Minor Changes

- c399b9a: Switch to esm modules by default
- f4fb242: Support share layers and multiple share scopes

### Patch Changes

- ef96c4d: feat(dts-plugin): support exclude extract specify third party dts

## 0.11.4

### Patch Changes

- 64a2bc1: feat(sdk): add ssrPublicPath field
- c14842f: feat(dts-plugin): support tspc

## 0.11.3

## 0.11.2

### Patch Changes

- 047857b: fix(sdk): stricter browser env check

## 0.11.1

## 0.11.0

### Minor Changes

- fce107e: - Removed `federationRuntime` option from `ContainerPluginOptions`'s `experiments`.
  - Removed `federationRuntime` option from `ModuleFederationPluginOptions`'s `experiments`.
  - Added `asyncStartup` option to `ModuleFederationPluginOptions`'s `experiments`.

## 0.10.0

### Patch Changes

- 0f71cbc: fix(sdk): createLink hook error dom attr rel
- 22fcccd: perf(dts-plugin): add fetch timeout and add log

## 0.9.1

### Patch Changes

- 35d925b: feat(dts-plugin): support remoteTypeUrls option which allow user to specify the remote types url
- 35d925b: fix(dts-plugin): support parse @scope@manifest-url.json entry
- 8acd217: chore: remove isomorphic-rslog

## 0.9.0

## 0.8.12

## 0.8.11

## 0.8.10

## 0.8.9

## 0.8.8

## 0.8.7

### Patch Changes

- 835b09c: chore: bump logger
- 336f3d8: fix(enhanced): abort process if not find expose modules
- 4fd33fb: fix: throw RUNTIME-008 Error when script resources load failed

## 0.8.6

## 0.8.5

## 0.8.4

## 0.8.3

### Patch Changes

- 8e172c8: add `cwd` property to generate types

## 0.8.2

## 0.8.1

## 0.8.0

## 0.7.7

## 0.7.6

## 0.7.5

## 0.7.4

## 0.7.3

### Patch Changes

- 4ab9295: disable package json generation during build

## 0.7.2

## 0.7.1

### Patch Changes

- 6db4c5f: fix: remove meaningless log

## 0.7.0

### Minor Changes

- 879ad87: pass all loaderHooks to loadEntry and fetch functions instead of just createScript

### Patch Changes

- 4eb09e7: feat: support disable default alias setting in bridge
- 206b56d: disable hoistTransitiveImports for better tree shake

## 0.6.16

### Patch Changes

- f779188: update rslog package version to resolve type error
- 024df60: disable hoistTransitiveImports for better tree shake

## 0.6.15

## 0.6.14

### Patch Changes

- ad605d2: chore: unified logger

## 0.6.13

## 0.6.12

## 0.6.11

### Patch Changes

- d5a3072: dont set script.src if it is set by createScriptHook

## 0.6.10

### Patch Changes

- 22a3b83: fix(data-prefetch): apply DataPrefetchPlugin on demand

## 0.6.9

## 0.6.8

### Patch Changes

- 32db0ac: Node support for loading esm remote entry

## 0.6.7

### Patch Changes

- 9e32644: Added experimental option for federation runtime in ContainerPluginOptions.
  - Extended `ContainerPluginOptions` to include an `experiments` property.
    - Within `experiments`, added a `federationRuntime` option.
      - `federationRuntime` can be either `false` or `'hoisted'`.

## 0.6.6

## 0.6.5

## 0.6.4

## 0.6.3

## 0.6.2

## 0.6.1

### Patch Changes

- 2855583: externalize swc helpers and add them as a dependency
- 813680f: Remove duplicated util functions and reference central ones in sdk

## 0.6.0

### Minor Changes

- 1d9bb77: Add support for using Virtual Runtime Entrypoints instead of writing a temporary file to disk

## 0.5.2

### Patch Changes

- b90fa7d: feat: add shareStrategy option

## 0.5.1

## 0.5.0

### Patch Changes

- 8378a77: feat(runtime): add loadEntry hook

## 0.4.0

### Patch Changes

- a6e2bed: fix: no add default attrs to the element which is provided by users
- a6e2bed: fix: add attrs option to createLink hook

## 0.3.5

## 0.3.4

## 0.3.3

## 0.3.2

## 0.3.1

## 0.3.0

### Minor Changes

- fa37cc4: feat: support modern.js ssr [#2348](https://github.com/module-federation/core/issues/2348)

## 0.2.8

## 0.2.7

### Patch Changes

- b00ef13: fix(dts-plugin): support compile vue@3 dts

## 0.2.6

### Patch Changes

- 91bf689: pass dynamic import callback to vm

## 0.2.5

### Patch Changes

- 8cce571: fix(runtime): Fixed an issue where script failed to load properly when static resources were set to cross-domain response headers due to the default setting of script crossorigin to anonymous (this issue appeared in next.js)

## 0.2.4

### Patch Changes

- 09b792d: allow createScript to change script attributes
- 09b792d: connect attrs to create script hook

## 0.2.3

### Patch Changes

- 32f26af: allow global fetch override for node
- 32f26af: refactor node fetch functions to call fetch hook from runtime plugin

## 0.2.2

## 0.2.1

### Patch Changes

- 88445e7: Support getPublicPath in compiler plugins

## 0.2.0

## 0.1.21

### Patch Changes

- 88900ad: fix: support decode encode remote name

## 0.1.20

### Patch Changes

- 685c607: feat: support dynamic remote type hints
- e8e0969: fix: The returned properties are used by default when create script and create link hook
- 349c381: fix(sdk): use variable instead of constant

## 0.1.19

### Patch Changes

- 031454d: fix: do not delete link tag if no preload
- b0a31a7: fix: don't modify loaded tag
- a2bfb9b: fix: In load remote, link preload is not used to preload resources, preventing resource reloading

## 0.1.18

### Patch Changes

- 80af3f3: fix: get remoteEntry type from options

## 0.1.17

## 0.1.16

### Patch Changes

- 364f2bc: fix: Resolve the problem that static resource preload is not reused

## 0.1.15

## 0.1.14

### Patch Changes

- 103b2b8: Script timeout options for createScript hook

## 0.1.13

### Patch Changes

- 2e52e51: publicPath: auto support for json manifest remote

## 0.1.12

## 0.1.11

## 0.1.10

## 0.1.9

## 0.1.8

## 0.1.7

## 0.1.6

### Patch Changes

- 72c7b80: chore: fix release tag

## 0.1.5

### Patch Changes

- ca271ab: feat: support config manifest
- 1a9c6e7: feat: support config multiple versions shared

## 0.1.4

### Patch Changes

- 8f3a440: fix: detect whether the project is ts
- 2f697b9: fix: fixed type declaration in pkg

## 0.1.3

## 0.1.2

### Patch Changes

- c8c0ad2: feat: enhance type capability

## 0.1.1

## 0.1.0

### Patch Changes

- df3ef24: chore: adjust add federation init process
- df3ef24: Remove log of container exports in sdk
- df3ef24: chore: redefine prefetch types
- df3ef24: use chunk integration to initalize federation runtime and plugins in runtime bootstrap

## 0.0.17

## 0.0.16

## 0.0.15

### Patch Changes

- 3a45d99: fix: Avoid style loss due to reuse of link without distinguishing purpose
- ba5bedd: feat: support manifest

## 0.0.14

### Patch Changes

- cd8c7bf: fix(sdk): wrong exportedInterface interface in createScriptNode
- 5576c6b: Resolving issue where localstorage is disabled, for cases like android WebView, where it will be null. This wraps localstorage checks in try catch will fallback to see if document is not undefined

## 0.0.13

### Patch Changes

- 804447c: fix(runtime): use link to preload js

## 0.0.12

## 0.0.11

## 0.0.10

## 0.0.9

## 0.0.8

### Patch Changes

- 98eb40d: Support offline remotes recovery in errorLoadRemote. Allows hook to return a Module / factory / fallback mock when a request fails or container cannot be accessed
- 98eb40d: feat: enhanced

## 0.0.7

## 0.0.6

## 0.0.5

### Patch Changes

- 5a79cb3: chore: export sdk simpleJoinRemoteEntry function

## 0.0.4

### Bug Fixes

- **sdk:** correct version ([#1713](https://github.com/module-federation/core/issues/1713)) ([b6edb13](https://github.com/module-federation/core/commit/b6edb130f539f89a3915869214b68c732203c585))
- update lockfile ([de792c7](https://github.com/module-federation/core/commit/de792c7e75b9a390cb8be1dd12b604b9b8d55cd2))
- update publish config ([e913cb1](https://github.com/module-federation/core/commit/e913cb1f23d8e44fd8f57d83192dc2465d0bbd02))

### Features

- **runtime:** add hook for handle preloadRemote module ([#1712](https://github.com/module-federation/core/issues/1712)) ([6efd3b8](https://github.com/module-federation/core/commit/6efd3b85ee7377c20529ff50c22c153962b8e210))
- **runtime:** add runtime license ([6de6468](https://github.com/module-federation/core/commit/6de64687e4507c108e6da8f6552fc383b9ec1c09))
- **sdk:** add sdk license ([56546a5](https://github.com/module-federation/core/commit/56546a5b33940bfa6eca635c00846a171826b922))
- **sdk:** fix version mismatch ([86bae7c](https://github.com/module-federation/core/commit/86bae7c5112b129bda4be232e97d7ff1c7046acf))
- **sdk:** fix version missmatch ([f4ed6f0](https://github.com/module-federation/core/commit/f4ed6f0d40cb2de1cbea4189f2deb1ff2d8cc17d))

# 1.0.0-canary.1 (2023-12-04)

### Bug Fixes

- cannot convert undefined object ([#406](https://github.com/module-federation/core/issues/406)) ([f049bc9](https://github.com/module-federation/core/commit/f049bc93c987f0ba918ecb345d1b3ee824715672))
- deps ([#855](https://github.com/module-federation/core/issues/855)) ([51fd134](https://github.com/module-federation/core/commit/51fd134b6ffe501ac2a69df9ce8025f77900edd1))
- **deps:** update dependency @swc/helpers to ~0.4.0 ([#348](https://github.com/module-federation/core/issues/348)) ([36ee624](https://github.com/module-federation/core/commit/36ee624d4c939ffb9884b776c44887686bfef846))
- **deps:** update dependency antd to v4.24.10 ([#849](https://github.com/module-federation/core/issues/849)) ([6daf946](https://github.com/module-federation/core/commit/6daf946f63632cd0a1734e83b83cce06dae2862c))
- **deps:** update dependency antd to v4.24.11 ([#1004](https://github.com/module-federation/core/issues/1004)) ([e372fc1](https://github.com/module-federation/core/commit/e372fc15dddec483f63714802e7aa91ef7dca916))
- **deps:** update dependency antd to v4.24.11 ([#1029](https://github.com/module-federation/core/issues/1029)) ([f9e64c0](https://github.com/module-federation/core/commit/f9e64c04aa1e5802fdc0cdc8f07f2ee728c3ff1c))
- **deps:** update dependency antd to v4.24.12 ([#1074](https://github.com/module-federation/core/issues/1074)) ([46c25e0](https://github.com/module-federation/core/commit/46c25e0a873ada88d2888a4e995bfa7133c01953))
- **deps:** update dependency antd to v4.24.14 ([#1309](https://github.com/module-federation/core/issues/1309)) ([d0a2314](https://github.com/module-federation/core/commit/d0a231470e37dbad85a11df1f12695657ba3b984))
- **deps:** update dependency antd to v4.24.15 ([de857c4](https://github.com/module-federation/core/commit/de857c45af92b3a2584cd3319263417a36f9977a))
- **deps:** update dependency antd to v4.24.7 ([#426](https://github.com/module-federation/core/issues/426)) ([fbd3faa](https://github.com/module-federation/core/commit/fbd3faa961032d22e86d12e86ce3f751d8f962e6))
- **deps:** update dependency antd to v4.24.8 ([#586](https://github.com/module-federation/core/issues/586)) ([5099896](https://github.com/module-federation/core/commit/509989632bbdccd4b0945a04b43fa9dfb73bb476))
- **deps:** update dependency antd to v4.24.9 ([#765](https://github.com/module-federation/core/issues/765)) ([eabe2ec](https://github.com/module-federation/core/commit/eabe2ec55c61123c26b0c94503973621a1efaa7b))
- **deps:** update dependency antd to v4.24.9 ([#779](https://github.com/module-federation/core/issues/779)) ([7b6de1b](https://github.com/module-federation/core/commit/7b6de1b4e17e3ad97e6910e870e68fcd505e25d3))
- **deps:** update dependency axios to v1 ([#534](https://github.com/module-federation/core/issues/534)) ([ae5b885](https://github.com/module-federation/core/commit/ae5b8858825546376551a775be3a31748e9adeef))
- **deps:** update dependency axios to v1.3.5 ([#736](https://github.com/module-federation/core/issues/736)) ([ad9a463](https://github.com/module-federation/core/commit/ad9a463ea26af133fc145404e3351a5c04d5077f))
- **deps:** update dependency axios to v1.3.6 ([#762](https://github.com/module-federation/core/issues/762)) ([b72d2c7](https://github.com/module-federation/core/commit/b72d2c7b536b6c08ef663e1a13db7c996b84753e))
- **deps:** update dependency axios to v1.4.0 ([#821](https://github.com/module-federation/core/issues/821)) ([c5e1546](https://github.com/module-federation/core/commit/c5e154697e83ee457a17dafaaea67b6f7239ac92))
- **deps:** update dependency axios to v1.5.0 ([#1275](https://github.com/module-federation/core/issues/1275)) ([f163df1](https://github.com/module-federation/core/commit/f163df1073740bf4218bb35ba57cea5dc409fe43))
- **deps:** update dependency axios to v1.5.1 ([ae9a06a](https://github.com/module-federation/core/commit/ae9a06a0cc35fad27a0b493a25370b92617c39fb))
- **deps:** update dependency axios to v1.6.0 [security] ([71bd7be](https://github.com/module-federation/core/commit/71bd7becbc201d69b11f0975d5a56548facb3242))
- **deps:** update dependency core-js to v3.29.1 ([#643](https://github.com/module-federation/core/issues/643)) ([cf4dada](https://github.com/module-federation/core/commit/cf4dada8c62074e52f972ae3aceace7fde360b5a))
- **deps:** update dependency core-js to v3.30.1 ([#754](https://github.com/module-federation/core/issues/754)) ([252549a](https://github.com/module-federation/core/commit/252549af57b0288aba43eecb120effa502748375))
- **deps:** update dependency core-js to v3.31.0 ([#1048](https://github.com/module-federation/core/issues/1048)) ([96a99f2](https://github.com/module-federation/core/commit/96a99f2f531b165f14aa36c73eef0691abe3f12c))
- **deps:** update dependency core-js to v3.32.2 ([18d2746](https://github.com/module-federation/core/commit/18d2746763f38fe295a14df3f1bcd4218fade5b8))
- **deps:** update dependency core-js to v3.33.0 ([30894ca](https://github.com/module-federation/core/commit/30894cafbe5dea4350dc7c633548038d7ec5f8a8))
- **deps:** update dependency core-js to v3.33.3 ([6100431](https://github.com/module-federation/core/commit/6100431155a53c6e34092baf6c0e4d5dd578a53d))
- **deps:** update dependency fast-glob to v3.3.0 ([#1078](https://github.com/module-federation/core/issues/1078)) ([14bb0b5](https://github.com/module-federation/core/commit/14bb0b5e7ca6a72190fa9d9df817b57586221b66))
- **deps:** update dependency fast-glob to v3.3.1 ([#1197](https://github.com/module-federation/core/issues/1197)) ([5743543](https://github.com/module-federation/core/commit/57435430bd0912e3bf370ce08b46f610b12d00e3))
- **deps:** update dependency js-cookie to v3.0.4 ([#773](https://github.com/module-federation/core/issues/773)) ([f26af6d](https://github.com/module-federation/core/commit/f26af6db494726a2728b9dd1d0b1e677177c1bf0))
- **deps:** update dependency js-cookie to v3.0.5 ([#1005](https://github.com/module-federation/core/issues/1005)) ([345da70](https://github.com/module-federation/core/commit/345da70b4ec46d955d64e8e7efc13daa24b73f0a))
- **deps:** update dependency react-router-dom to v6.10.0 ([#755](https://github.com/module-federation/core/issues/755)) ([bd22cbe](https://github.com/module-federation/core/commit/bd22cbee9be6dd3b301fbcb2b464b0c697d65689))
- **deps:** update dependency react-router-dom to v6.11.0 ([#830](https://github.com/module-federation/core/issues/830)) ([d9366bf](https://github.com/module-federation/core/commit/d9366bf58f255918c97784960f99a828c3e665e0))
- **deps:** update dependency react-router-dom to v6.11.1 ([#846](https://github.com/module-federation/core/issues/846)) ([299cb0d](https://github.com/module-federation/core/commit/299cb0d0351f1a9cb7c03279eb6a62deb4a3f2d6))
- **deps:** update dependency react-router-dom to v6.11.2 ([#889](https://github.com/module-federation/core/issues/889)) ([a191608](https://github.com/module-federation/core/commit/a19160805ce7da8cad4642f6f8e08762acb74947))
- **deps:** update dependency react-router-dom to v6.14.0 ([#1049](https://github.com/module-federation/core/issues/1049)) ([ada4160](https://github.com/module-federation/core/commit/ada416019bbbf589a5a39094b5f608db39a456b2))
- **deps:** update dependency react-router-dom to v6.14.1 ([#1081](https://github.com/module-federation/core/issues/1081)) ([8515c31](https://github.com/module-federation/core/commit/8515c314ae2d6159c25fc0fcdc992b24c1fa1a93))
- **deps:** update dependency react-router-dom to v6.15.0 ([#1276](https://github.com/module-federation/core/issues/1276)) ([850e2fa](https://github.com/module-federation/core/commit/850e2fac60f49b456aef3b5df9827fc3ac5a6006))
- **deps:** update dependency react-router-dom to v6.16.0 ([0618339](https://github.com/module-federation/core/commit/061833912f7e5748011cd60ed679a68c1b659f77))
- **deps:** update dependency react-router-dom to v6.8.0 ([#428](https://github.com/module-federation/core/issues/428)) ([274e713](https://github.com/module-federation/core/commit/274e713104de49485380e2af700afdd63ae50da5))
- **deps:** update dependency react-router-dom to v6.9.0 ([#663](https://github.com/module-federation/core/issues/663)) ([1a934f5](https://github.com/module-federation/core/commit/1a934f55afc40e0efa686dbb2082d426d07b9d32))
- **deps:** update dependency tsup to v7 ([#1042](https://github.com/module-federation/core/issues/1042)) ([f319c8a](https://github.com/module-federation/core/commit/f319c8a8d876e547eeadd59e5bde30dcc367edaf))
- **deps:** update dependency typedoc to ^0.25.0 ([#1277](https://github.com/module-federation/core/issues/1277)) ([8d6a72e](https://github.com/module-federation/core/commit/8d6a72e18a57b69b2f63802621e8b4b479554fed))
- **deps:** update dependency typedoc to v0.25.1 ([#1304](https://github.com/module-federation/core/issues/1304)) ([abf84fe](https://github.com/module-federation/core/commit/abf84fefd5c20b5de7c9a74d1c49235f44d36dc6))
- **deps:** update dependency typedoc to v0.25.2 ([46c6524](https://github.com/module-federation/core/commit/46c65247e187cee9e15625402c1570ac351bb1fe))
- **deps:** update dependency typedoc to v0.25.3 ([10477bf](https://github.com/module-federation/core/commit/10477bf1f16d695b792d97919e83a8920ee15c01))
- **deps:** update dependency undici to v5.24.0 ([573e644](https://github.com/module-federation/core/commit/573e644333da6d24cb4286ce08221a1aa82415e4))
- **deps:** update dependency undici to v5.25.2 ([da3e539](https://github.com/module-federation/core/commit/da3e539a41ed23ccb5086b1dd428fbee0f8d652c))
- **deps:** update dependency undici to v5.25.4 ([1d4f91e](https://github.com/module-federation/core/commit/1d4f91ec93da4326c8a42eef28f150d5d09738bb))
- **deps:** update dependency undici to v5.26.2 [security] ([410a8b8](https://github.com/module-federation/core/commit/410a8b8bd1558dfb5119ae10941d2b3816a0d0e0))
- **deps:** update dependency unplugin to v1.5.0 ([936b3f8](https://github.com/module-federation/core/commit/936b3f8d8061fd9d481d1788fb35b88588928d14))
- **deps:** update dependency unplugin to v1.5.1 ([e2ea98b](https://github.com/module-federation/core/commit/e2ea98b1a8e67c53c79e41dab0398e8a75434362))
- **federatedtypesplugin:** modify remote url used to import remote types ([#496](https://github.com/module-federation/core/issues/496)) ([e91a68a](https://github.com/module-federation/core/commit/e91a68a96bb2c374f3a0e84eba73baeeb2913698)), closes [#495](https://github.com/module-federation/core/issues/495)
- **federation-boundary:** make custom boundary optional ([#570](https://github.com/module-federation/core/issues/570)) ([e43a387](https://github.com/module-federation/core/commit/e43a387f90587d62a78c40584ed9104328202f8e))
- Fix call undefined delegate ([#1149](https://github.com/module-federation/core/issues/1149)) ([87a5896](https://github.com/module-federation/core/commit/87a5896221a726578c3433071755fba3465824f4)), closes [#1151](https://github.com/module-federation/core/issues/1151)
- flush CSS chunks, cache bust remote entry on render ([#269](https://github.com/module-federation/core/issues/269)) ([85a216a](https://github.com/module-federation/core/commit/85a216a8fd34ae849630ff5b42bacb26c855a9ce))
- Improve logic ([#387](https://github.com/module-federation/core/issues/387)) ([0eb7f1b](https://github.com/module-federation/core/commit/0eb7f1bb77ef0a72ad26adeea1b508fbae60656f))
- native federation in readme ([710e685](https://github.com/module-federation/core/commit/710e68575cc8dfbef684c5c72637b539f7b29773))
- override semantic-release-plugin-decorators ([18675de](https://github.com/module-federation/core/commit/18675defef65570d2b3bb6a9caa3fd039badee29))
- **package.json:** fix package export fields for utils ([#285](https://github.com/module-federation/core/issues/285)) ([99d6b77](https://github.com/module-federation/core/commit/99d6b779696b5dbebea9cf3c870a5caa5d9d7c6f))
- remove unused dependencies nx added to typescript package ([#690](https://github.com/module-federation/core/issues/690)) ([c87e7d7](https://github.com/module-federation/core/commit/c87e7d74226f060bbd2aff7e65df691e69f6f82a))
- resolve NX build version issues ([#578](https://github.com/module-federation/core/issues/578)) ([84d3dde](https://github.com/module-federation/core/commit/84d3dde0d3eff37e14c759456f7a56690c776f27))
- safely build url to download type files ([#694](https://github.com/module-federation/core/issues/694)) ([ee5429d](https://github.com/module-federation/core/commit/ee5429dea3469ff1bf020f84d88e96caf1075d07))
- **sdk:** correct version ([#1713](https://github.com/module-federation/core/issues/1713)) ([b6edb13](https://github.com/module-federation/core/commit/b6edb130f539f89a3915869214b68c732203c585))
- set peer dependencies ([#341](https://github.com/module-federation/core/issues/341)) ([fec9608](https://github.com/module-federation/core/commit/fec960813a4e3859a5fb24863bb55e463a2fdfa3))
- support dynamic import of esm modules ([#296](https://github.com/module-federation/core/issues/296)) ([cf28356](https://github.com/module-federation/core/commit/cf28356728354e1f63c0d588035dd115398f8641))
- switch to @goestav/nx-semantic-release ([63a3350](https://github.com/module-federation/core/commit/63a3350a6a1a12235e3c9f1e7c724d54f0476356))
- **typescript:** use node-fetch to download TS types ([#565](https://github.com/module-federation/core/issues/565)) ([f668b1f](https://github.com/module-federation/core/commit/f668b1fa11f05ff5d15e6581c27b5da9ad454ed2))
- update lockfile ([de792c7](https://github.com/module-federation/core/commit/de792c7e75b9a390cb8be1dd12b604b9b8d55cd2))
- update publish config ([e913cb1](https://github.com/module-federation/core/commit/e913cb1f23d8e44fd8f57d83192dc2465d0bbd02))
- Utilities - Remove module side effect ([#488](https://github.com/module-federation/core/issues/488)) ([3554de7](https://github.com/module-federation/core/commit/3554de7912eaf7b379a6a863677c4b01da0ccf2c)), closes [#487](https://github.com/module-federation/core/issues/487) [#500](https://github.com/module-federation/core/issues/500) [#496](https://github.com/module-federation/core/issues/496) [#495](https://github.com/module-federation/core/issues/495) [#492](https://github.com/module-federation/core/issues/492) [#455](https://github.com/module-federation/core/issues/455) [#491](https://github.com/module-federation/core/issues/491) [#496](https://github.com/module-federation/core/issues/496) [#495](https://github.com/module-federation/core/issues/495)

### Features

- Automatic Async boundary loader ([#330](https://github.com/module-federation/core/issues/330)) ([7e3c08c](https://github.com/module-federation/core/commit/7e3c08cf7835c0407bdce7ed6865b864153074a4))
- add automic page-map generation ([#101](https://github.com/module-federation/core/issues/101)) ([87b61a2](https://github.com/module-federation/core/commit/87b61a281d4b8f9eeb65251bc1d8675e2e2b4366)), closes [#102](https://github.com/module-federation/core/issues/102)
- add runtime & sdk ([992f85a](https://github.com/module-federation/core/commit/992f85a81c920050c4fa0fbd7fe1fe5873b7ce3b))
- add runtimeexample ([e44e4a2](https://github.com/module-federation/core/commit/e44e4a26ca9fbff2429c053ca40663927d92c800))
- add storybook addon that supports Module Federation remote containers ([#598](https://github.com/module-federation/core/issues/598)) ([7547b02](https://github.com/module-federation/core/commit/7547b02937fdef2831060d6a7bfd337d2cc3355c))
- Allow Container Utils to work Server Side ([#723](https://github.com/module-federation/core/issues/723)) ([232ba24](https://github.com/module-federation/core/commit/232ba24072f19bd32d1f745d4edf1518e548df50))
- change module sharing strategy ([#469](https://github.com/module-federation/core/issues/469)) ([5fecf86](https://github.com/module-federation/core/commit/5fecf867f34b20e2c7cea3909a1f306d46d92bf3))
- core package for module federation ([#1093](https://github.com/module-federation/core/issues/1093)) ([d460400](https://github.com/module-federation/core/commit/d46040053e9b627321b5fe8e05556c5bb727c238)), closes [#851](https://github.com/module-federation/core/issues/851) [#864](https://github.com/module-federation/core/issues/864) [#835](https://github.com/module-federation/core/issues/835) [#851](https://github.com/module-federation/core/issues/851) [#864](https://github.com/module-federation/core/issues/864) [#871](https://github.com/module-federation/core/issues/871) [#851](https://github.com/module-federation/core/issues/851) [#864](https://github.com/module-federation/core/issues/864) [#872](https://github.com/module-federation/core/issues/872) [#875](https://github.com/module-federation/core/issues/875) [#884](https://github.com/module-federation/core/issues/884) [#887](https://github.com/module-federation/core/issues/887) [#893](https://github.com/module-federation/core/issues/893) [#885](https://github.com/module-federation/core/issues/885) [#899](https://github.com/module-federation/core/issues/899) [#904](https://github.com/module-federation/core/issues/904) [#932](https://github.com/module-federation/core/issues/932) [#936](https://github.com/module-federation/core/issues/936) [#959](https://github.com/module-federation/core/issues/959) [#960](https://github.com/module-federation/core/issues/960) [#969](https://github.com/module-federation/core/issues/969) [#971](https://github.com/module-federation/core/issues/971) [#1234](https://github.com/module-federation/core/issues/1234) [#1235](https://github.com/module-federation/core/issues/1235)
- Delegate Modules ([#509](https://github.com/module-federation/core/issues/509)) ([1a085e7](https://github.com/module-federation/core/commit/1a085e7e03ca0afd5c64389b4b169f3db3382f6b))
- **docs:** add i18n support ([#608](https://github.com/module-federation/core/issues/608)) ([ce3d4b6](https://github.com/module-federation/core/commit/ce3d4b607b75746d8db7d096b8db932922dcb11a))
- **docs:** initial docs ui ([#869](https://github.com/module-federation/core/issues/869)) ([7b1252e](https://github.com/module-federation/core/commit/7b1252eeef1627e0aa59df70ed9c918b8328ed20))
- Dynamic Filesystem ([#1274](https://github.com/module-federation/core/issues/1274)) ([2bec98a](https://github.com/module-federation/core/commit/2bec98a2472b44898a7f14ec6868a2368cfb6d82))
- federated types for Typescript based projects ([#245](https://github.com/module-federation/core/issues/245)) ([4a5e282](https://github.com/module-federation/core/commit/4a5e2824400cc843fa0c0504936a68c6c9f33946)), closes [#244](https://github.com/module-federation/core/issues/244)
- fork module federation ([0ad7430](https://github.com/module-federation/core/commit/0ad7430f6170458a47144be392133b7b2fa1ade0))
- improved async init ([ae3a450](https://github.com/module-federation/core/commit/ae3a4503ff9de86492b13029d6334b281ddd9493))
- Medusa Support in NextFederationPlugin ([#609](https://github.com/module-federation/core/issues/609)) ([0bbba38](https://github.com/module-federation/core/commit/0bbba384c45b7d149b7a6be2dfbe9851b541b528)), closes [#606](https://github.com/module-federation/core/issues/606)
- Move Repo to NX ([#154](https://github.com/module-federation/core/issues/154)) ([d2a4dfa](https://github.com/module-federation/core/commit/d2a4dfac7fcdaa2b6a21e3d2973808d01649da61)), closes [#199](https://github.com/module-federation/core/issues/199) [#205](https://github.com/module-federation/core/issues/205) [#144](https://github.com/module-federation/core/issues/144) [#212](https://github.com/module-federation/core/issues/212)
- native self forming node federation ([#1291](https://github.com/module-federation/core/issues/1291)) ([1dd5ed1](https://github.com/module-federation/core/commit/1dd5ed17c981e036336925e807203e94b58c36d6))
- native-federation-typescript plugin ([#692](https://github.com/module-federation/core/issues/692)) ([b41c5aa](https://github.com/module-federation/core/commit/b41c5aacfeda0fada5b426086658235edfd86cdd))
- new actions, remove gpt integration ([370229e](https://github.com/module-federation/core/commit/370229e02cc352fcfaeaa0f3cf1f9f2d4966d1bb))
- Next Federation 7 ([#726](https://github.com/module-federation/core/issues/726)) ([d50ca1e](https://github.com/module-federation/core/commit/d50ca1e4636c4e0a402190f6e9c3f69ed9ec8eac)), closes [#851](https://github.com/module-federation/core/issues/851) [#864](https://github.com/module-federation/core/issues/864) [#835](https://github.com/module-federation/core/issues/835) [#851](https://github.com/module-federation/core/issues/851) [#864](https://github.com/module-federation/core/issues/864) [#871](https://github.com/module-federation/core/issues/871) [#851](https://github.com/module-federation/core/issues/851) [#864](https://github.com/module-federation/core/issues/864) [#872](https://github.com/module-federation/core/issues/872) [#875](https://github.com/module-federation/core/issues/875) [#884](https://github.com/module-federation/core/issues/884) [#887](https://github.com/module-federation/core/issues/887) [#893](https://github.com/module-federation/core/issues/893) [#885](https://github.com/module-federation/core/issues/885) [#899](https://github.com/module-federation/core/issues/899) [#904](https://github.com/module-federation/core/issues/904) [#932](https://github.com/module-federation/core/issues/932) [#936](https://github.com/module-federation/core/issues/936) [#959](https://github.com/module-federation/core/issues/959) [#960](https://github.com/module-federation/core/issues/960) [#969](https://github.com/module-federation/core/issues/969) [#971](https://github.com/module-federation/core/issues/971) [#974](https://github.com/module-federation/core/issues/974) [#984](https://github.com/module-federation/core/issues/984) [#986](https://github.com/module-federation/core/issues/986) [#1015](https://github.com/module-federation/core/issues/1015) [#1086](https://github.com/module-federation/core/issues/1086) [#1084](https://github.com/module-federation/core/issues/1084)
- **node:** add flag to control logging ([eebab83](https://github.com/module-federation/core/commit/eebab83762a08d82393f04ed03c0af026356653a))
- **node:** node federation demo/testing apps added ([27d545d](https://github.com/module-federation/core/commit/27d545d99095da7134c392dbcd9fb135a170f6ef))
- Remove MF plugin from Typescript plugin ([#607](https://github.com/module-federation/core/issues/607)) ([94e9149](https://github.com/module-federation/core/commit/94e9149c4be12cc3e2627da7d7a9e11289cab894)), closes [#608](https://github.com/module-federation/core/issues/608) [#608](https://github.com/module-federation/core/issues/608)
- **runtime:** add hook for handle preloadRemote module ([#1712](https://github.com/module-federation/core/issues/1712)) ([6efd3b8](https://github.com/module-federation/core/commit/6efd3b85ee7377c20529ff50c22c153962b8e210))
- **runtime:** Adding runtime package ([88c0052](https://github.com/module-federation/core/commit/88c005206d2bcd426c4d5519b281b8b390a3c69c))
- **sdk:** Federation SDK Package ([611755c](https://github.com/module-federation/core/commit/611755cb6dcd5c02fbb392d190d43f3bcb49e238))
- **sdk:** fix version mismatch ([86bae7c](https://github.com/module-federation/core/commit/86bae7c5112b129bda4be232e97d7ff1c7046acf))
- **sdk:** fix version missmatch ([f4ed6f0](https://github.com/module-federation/core/commit/f4ed6f0d40cb2de1cbea4189f2deb1ff2d8cc17d))
- setup docs ([#549](https://github.com/module-federation/core/issues/549)) ([b139d92](https://github.com/module-federation/core/commit/b139d92032226102bb594695865979921d941944))
- test command ([3ade629](https://github.com/module-federation/core/commit/3ade629488f4ea1549314b82b41caef9a046da9f))
- **typedoc-parsetr:** merged main ([cf6e65a](https://github.com/module-federation/core/commit/cf6e65a4aa895d7c2dba8fdbd8ec22ec7bd8f514))
- **typedoc-parsetr:** merged main ([2ff0d5a](https://github.com/module-federation/core/commit/2ff0d5a075df3f241742cc7e516cd0378e8e1b3e))
- **typedoc-parsetr:** python script implementation ([0a533cb](https://github.com/module-federation/core/commit/0a533cb60e0c3ca269ab45df740c1367be175e80))
- **typescript:** excessive recompilation prevention ([#306](https://github.com/module-federation/core/issues/306)) ([6e1967f](https://github.com/module-federation/core/commit/6e1967f019afb25dfbcfe83627b08ae8b1fe97b2))
- **typescript:** support vue typescript compiler ([#542](https://github.com/module-federation/core/issues/542)) ([cde5952](https://github.com/module-federation/core/commit/cde5952c42ec19f87c5bc4dddb8d8be6f97c1c55)), closes [#502](https://github.com/module-federation/core/issues/502)
- update the `next` peer dep in nextjs-mf ([#221](https://github.com/module-federation/core/issues/221)) ([d9b1677](https://github.com/module-federation/core/commit/d9b16776b1c4ed61e6c0e0414ed452d7312c1806))
- **website:** initial version of module federation website ([#751](https://github.com/module-federation/core/issues/751)) ([9b4ec04](https://github.com/module-federation/core/commit/9b4ec048652f0d2237e9401912ead7c5bbe060c4))

### Reverts

- Revert "chore: upgrade nx" (#1064) ([3eadaf6](https://github.com/module-federation/core/commit/3eadaf6f2d8ecc64b45c8e10dbc93f18293f45d5)), closes [#1064](https://github.com/module-federation/core/issues/1064)

### BREAKING CHANGES

- automaticAsyncBoundary option has been removed

- fix: exclude specific pages from page map automatically

- refactor: conslidate codebase

- fix: improve hot reload share recovery

- refactor: remove server jsonp template

- chore: remove dead code from runtime modules

- fix: clean up jsonp getCustomJsonpCode

getting chunk loading global from compiler output options

- feat: adding cleanInitArrays runtime helper

- chore: remove share scope hoist and module hoisting system

- chore: cleanup code

- chore: remove dead code from add module runtime plugin

likely can remove whole plugin in future

- chore: remove logs from delegate modules

- chore: remove old utils

- fix: add warning on auto page stitch

- fix: remove commented out code from InvertedContainerPlugin.ts

- chore: improve logging to see if its local load or remote load

- chore: clean up old custom promises factories

- fix: remove container proxy code

- fix: remove container proxy code
- automaticAsyncBoundary option has been removed

- fix: exclude specific pages from page map automatically

- refactor: conslidate codebase

- fix: improve hot reload share recovery

- refactor: remove server jsonp template

- chore: remove dead code from runtime modules

- fix: clean up jsonp getCustomJsonpCode

getting chunk loading global from compiler output options

- feat: adding cleanInitArrays runtime helper

- chore: remove share scope hoist and module hoisting system

- chore: cleanup code

- chore: remove dead code from add module runtime plugin

likely can remove whole plugin in future

- chore: remove logs from delegate modules

- chore: remove old utils

- fix: add warning on auto page stitch

- fix: remove commented out code from InvertedContainerPlugin.ts

- chore: improve logging to see if its local load or remote load

- chore: clean up old custom promises factories

- fix: remove container proxy code

- fix: remove container proxy code

- chore: fix project.json

- debugging

- fix: resolve backmerge issues with build

- Merge branch 'kill_child_compilers' into fix_backmerge_issues

# Conflicts:

# package-lock.json

# package.json

# packages/nextjs-mf/src/plugins/NextFederationPlugin/index.ts

# packages/nextjs-mf/src/plugins/container/InvertedContainerPlugin.ts

# packages/nextjs-mf/src/plugins/container/InvertedContainerRuntimeModule.ts

- feat: enable eager sharing

- refactor: improve module hooks for eager loading and search

- refactor: cleanup custom jsonp and make es5

- refactor: cleanup inverted container code

- refactor: cleanup inverted container code
- automaticAsyncBoundary option has been removed

- fix: exclude specific pages from page map automatically

- refactor: conslidate codebase

- fix: improve hot reload share recovery

- refactor: remove server jsonp template

- chore: remove dead code from runtime modules

- fix: clean up jsonp getCustomJsonpCode

getting chunk loading global from compiler output options

- feat: adding cleanInitArrays runtime helper

- chore: remove share scope hoist and module hoisting system

- chore: cleanup code

- chore: remove dead code from add module runtime plugin

likely can remove whole plugin in future

- chore: remove logs from delegate modules

- chore: remove old utils

- fix: add warning on auto page stitch

- fix: remove commented out code from InvertedContainerPlugin.ts

- chore: improve logging to see if its local load or remote load

- chore: clean up old custom promises factories

- fix: remove container proxy code

- fix: remove container proxy code

- fix: resolve backmerge issues with build

- Merge branch 'kill_child_compilers' into fix_backmerge_issues

# Conflicts:

# package-lock.json

# package.json

# packages/nextjs-mf/src/plugins/NextFederationPlugin/index.ts

# packages/nextjs-mf/src/plugins/container/InvertedContainerPlugin.ts

# packages/nextjs-mf/src/plugins/container/InvertedContainerRuntimeModule.ts

- feat: enable eager sharing

- refactor: improve module hooks for eager loading and search

- refactor: cleanup custom jsonp and make es5

- refactor: cleanup inverted container code

- refactor: cleanup inverted container code

- ci: fix install step with npm and NX

- test: remove tests for now

- chore(utils): release version 1.7.3-beta.0

- chore(utils): release version 1.7.3

- chore(node): release version 0.14.4-beta.0

- chore(node): release version 0.14.4

- chore(nextjs-mf): release version 6.4.1-beta.4

- fix: remove debugging runtime variable

- chore(nextjs-mf): release version 6.4.1-beta.5
- automaticAsyncBoundary option has been removed

- fix: exclude specific pages from page map automatically

- refactor: conslidate codebase

- fix: improve hot reload share recovery

- refactor: remove server jsonp template

- chore: remove dead code from runtime modules

- fix: clean up jsonp getCustomJsonpCode

getting chunk loading global from compiler output options

- feat: adding cleanInitArrays runtime helper

- chore: remove share scope hoist and module hoisting system

- chore: cleanup code

- chore: remove dead code from add module runtime plugin

likely can remove whole plugin in future

- chore: remove logs from delegate modules

- chore: remove old utils

- fix: add warning on auto page stitch

- fix: remove commented out code from InvertedContainerPlugin.ts

- chore: improve logging to see if its local load or remote load

- chore: clean up old custom promises factories

- fix: remove container proxy code

- fix: remove container proxy code
- automaticAsyncBoundary option has been removed

- fix: exclude specific pages from page map automatically

- refactor: conslidate codebase

- fix: improve hot reload share recovery

- refactor: remove server jsonp template

- chore: remove dead code from runtime modules

- fix: clean up jsonp getCustomJsonpCode

getting chunk loading global from compiler output options

- feat: adding cleanInitArrays runtime helper

- chore: remove share scope hoist and module hoisting system

- chore: cleanup code

- chore: remove dead code from add module runtime plugin

likely can remove whole plugin in future

- chore: remove logs from delegate modules

- chore: remove old utils

- fix: add warning on auto page stitch

- fix: remove commented out code from InvertedContainerPlugin.ts

- chore: improve logging to see if its local load or remote load

- chore: clean up old custom promises factories

- fix: remove container proxy code

- fix: remove container proxy code

- chore: fix project.json

- debugging

- fix: resolve backmerge issues with build

- Merge branch 'kill_child_compilers' into fix_backmerge_issues

# Conflicts:

# package-lock.json

# package.json

# packages/nextjs-mf/src/plugins/NextFederationPlugin/index.ts

# packages/nextjs-mf/src/plugins/container/InvertedContainerPlugin.ts

# packages/nextjs-mf/src/plugins/container/InvertedContainerRuntimeModule.ts

- feat: enable eager sharing

- refactor: improve module hooks for eager loading and search

- refactor: cleanup custom jsonp and make es5

- refactor: cleanup inverted container code

- refactor: cleanup inverted container code
- automaticAsyncBoundary option has been removed

- fix: exclude specific pages from page map automatically

- refactor: conslidate codebase

- fix: improve hot reload share recovery

- refactor: remove server jsonp template

- chore: remove dead code from runtime modules

- fix: clean up jsonp getCustomJsonpCode

getting chunk loading global from compiler output options

- feat: adding cleanInitArrays runtime helper

- chore: remove share scope hoist and module hoisting system

- chore: cleanup code

- chore: remove dead code from add module runtime plugin

likely can remove whole plugin in future

- chore: remove logs from delegate modules

- chore: remove old utils

- fix: add warning on auto page stitch

- fix: remove commented out code from InvertedContainerPlugin.ts

- chore: improve logging to see if its local load or remote load

- chore: clean up old custom promises factories

- fix: remove container proxy code

- fix: remove container proxy code

- fix: resolve backmerge issues with build

- Merge branch 'kill_child_compilers' into fix_backmerge_issues

# Conflicts:

# package-lock.json

# package.json

# packages/nextjs-mf/src/plugins/NextFederationPlugin/index.ts

# packages/nextjs-mf/src/plugins/container/InvertedContainerPlugin.ts

# packages/nextjs-mf/src/plugins/container/InvertedContainerRuntimeModule.ts

- feat: enable eager sharing

- refactor: improve module hooks for eager loading and search

- refactor: cleanup custom jsonp and make es5

- refactor: cleanup inverted container code

- refactor: cleanup inverted container code

- ci: fix install step with npm and NX

- test: remove tests for now

- chore(utils): release version 1.7.3-beta.0

- chore(utils): release version 1.7.3

- chore(node): release version 0.14.4-beta.0

- chore(node): release version 0.14.4

- chore(nextjs-mf): release version 6.4.1-beta.4

- fix: remove debugging runtime variable

- chore(nextjs-mf): release version 6.4.1-beta.5
- Previously, we used to "rekey" all shared packages used in a host in order to prevent eager consumption issues. However, this caused unforeseen issues when trying to share a singleton package, as the package would end up being bundled multiple times per page.

As a result, we have had to stop rekeying shared modules in userland and only do so on internal Next packages themselves.

If you need to dangerously share a package using the old method, you can do so by using the following code:

                 const shared = {
                   fakeLodash: {
                     import: "lodash",
                     shareKey: "lodash",
                   }
                 }

Please note that this method is now considered dangerous and should be used with caution.

- update build release

- update build release
- **typescript:** Reimplemented the whole plugin from round-up to enhance performance, prevent excessive recompilation and other issues.

Some key changes to the plugin includes:

- Downloading remote types before compilation starts.
- Caching remote types for better performance.
- Ability to provide Plugin options.

Please go through plugin `readme.md` file to understand what's changed and how to use the plugin.

# 1.0.0-canary.1 (2023-11-30)

### Bug Fixes

- cannot convert undefined object ([#406](https://github.com/module-federation/core/issues/406)) ([f049bc9](https://github.com/module-federation/core/commit/f049bc93c987f0ba918ecb345d1b3ee824715672))
- deps ([#855](https://github.com/module-federation/core/issues/855)) ([51fd134](https://github.com/module-federation/core/commit/51fd134b6ffe501ac2a69df9ce8025f77900edd1))
- **deps:** update dependency @swc/helpers to ~0.4.0 ([#348](https://github.com/module-federation/core/issues/348)) ([36ee624](https://github.com/module-federation/core/commit/36ee624d4c939ffb9884b776c44887686bfef846))
- **deps:** update dependency antd to v4.24.10 ([#849](https://github.com/module-federation/core/issues/849)) ([6daf946](https://github.com/module-federation/core/commit/6daf946f63632cd0a1734e83b83cce06dae2862c))
- **deps:** update dependency antd to v4.24.11 ([#1004](https://github.com/module-federation/core/issues/1004)) ([e372fc1](https://github.com/module-federation/core/commit/e372fc15dddec483f63714802e7aa91ef7dca916))
- **deps:** update dependency antd to v4.24.11 ([#1029](https://github.com/module-federation/core/issues/1029)) ([f9e64c0](https://github.com/module-federation/core/commit/f9e64c04aa1e5802fdc0cdc8f07f2ee728c3ff1c))
- **deps:** update dependency antd to v4.24.12 ([#1074](https://github.com/module-federation/core/issues/1074)) ([46c25e0](https://github.com/module-federation/core/commit/46c25e0a873ada88d2888a4e995bfa7133c01953))
- **deps:** update dependency antd to v4.24.14 ([#1309](https://github.com/module-federation/core/issues/1309)) ([d0a2314](https://github.com/module-federation/core/commit/d0a231470e37dbad85a11df1f12695657ba3b984))
- **deps:** update dependency antd to v4.24.15 ([de857c4](https://github.com/module-federation/core/commit/de857c45af92b3a2584cd3319263417a36f9977a))
- **deps:** update dependency antd to v4.24.7 ([#426](https://github.com/module-federation/core/issues/426)) ([fbd3faa](https://github.com/module-federation/core/commit/fbd3faa961032d22e86d12e86ce3f751d8f962e6))
- **deps:** update dependency antd to v4.24.8 ([#586](https://github.com/module-federation/core/issues/586)) ([5099896](https://github.com/module-federation/core/commit/509989632bbdccd4b0945a04b43fa9dfb73bb476))
- **deps:** update dependency antd to v4.24.9 ([#765](https://github.com/module-federation/core/issues/765)) ([eabe2ec](https://github.com/module-federation/core/commit/eabe2ec55c61123c26b0c94503973621a1efaa7b))
- **deps:** update dependency antd to v4.24.9 ([#779](https://github.com/module-federation/core/issues/779)) ([7b6de1b](https://github.com/module-federation/core/commit/7b6de1b4e17e3ad97e6910e870e68fcd505e25d3))
- **deps:** update dependency axios to v1 ([#534](https://github.com/module-federation/core/issues/534)) ([ae5b885](https://github.com/module-federation/core/commit/ae5b8858825546376551a775be3a31748e9adeef))
- **deps:** update dependency axios to v1.3.5 ([#736](https://github.com/module-federation/core/issues/736)) ([ad9a463](https://github.com/module-federation/core/commit/ad9a463ea26af133fc145404e3351a5c04d5077f))
- **deps:** update dependency axios to v1.3.6 ([#762](https://github.com/module-federation/core/issues/762)) ([b72d2c7](https://github.com/module-federation/core/commit/b72d2c7b536b6c08ef663e1a13db7c996b84753e))
- **deps:** update dependency axios to v1.4.0 ([#821](https://github.com/module-federation/core/issues/821)) ([c5e1546](https://github.com/module-federation/core/commit/c5e154697e83ee457a17dafaaea67b6f7239ac92))
- **deps:** update dependency axios to v1.5.0 ([#1275](https://github.com/module-federation/core/issues/1275)) ([f163df1](https://github.com/module-federation/core/commit/f163df1073740bf4218bb35ba57cea5dc409fe43))
- **deps:** update dependency axios to v1.5.1 ([ae9a06a](https://github.com/module-federation/core/commit/ae9a06a0cc35fad27a0b493a25370b92617c39fb))
- **deps:** update dependency axios to v1.6.0 [security] ([71bd7be](https://github.com/module-federation/core/commit/71bd7becbc201d69b11f0975d5a56548facb3242))
- **deps:** update dependency core-js to v3.29.1 ([#643](https://github.com/module-federation/core/issues/643)) ([cf4dada](https://github.com/module-federation/core/commit/cf4dada8c62074e52f972ae3aceace7fde360b5a))
- **deps:** update dependency core-js to v3.30.1 ([#754](https://github.com/module-federation/core/issues/754)) ([252549a](https://github.com/module-federation/core/commit/252549af57b0288aba43eecb120effa502748375))
- **deps:** update dependency core-js to v3.31.0 ([#1048](https://github.com/module-federation/core/issues/1048)) ([96a99f2](https://github.com/module-federation/core/commit/96a99f2f531b165f14aa36c73eef0691abe3f12c))
- **deps:** update dependency core-js to v3.32.2 ([18d2746](https://github.com/module-federation/core/commit/18d2746763f38fe295a14df3f1bcd4218fade5b8))
- **deps:** update dependency core-js to v3.33.0 ([30894ca](https://github.com/module-federation/core/commit/30894cafbe5dea4350dc7c633548038d7ec5f8a8))
- **deps:** update dependency core-js to v3.33.3 ([6100431](https://github.com/module-federation/core/commit/6100431155a53c6e34092baf6c0e4d5dd578a53d))
- **deps:** update dependency fast-glob to v3.3.0 ([#1078](https://github.com/module-federation/core/issues/1078)) ([14bb0b5](https://github.com/module-federation/core/commit/14bb0b5e7ca6a72190fa9d9df817b57586221b66))
- **deps:** update dependency fast-glob to v3.3.1 ([#1197](https://github.com/module-federation/core/issues/1197)) ([5743543](https://github.com/module-federation/core/commit/57435430bd0912e3bf370ce08b46f610b12d00e3))
- **deps:** update dependency js-cookie to v3.0.4 ([#773](https://github.com/module-federation/core/issues/773)) ([f26af6d](https://github.com/module-federation/core/commit/f26af6db494726a2728b9dd1d0b1e677177c1bf0))
- **deps:** update dependency js-cookie to v3.0.5 ([#1005](https://github.com/module-federation/core/issues/1005)) ([345da70](https://github.com/module-federation/core/commit/345da70b4ec46d955d64e8e7efc13daa24b73f0a))
- **deps:** update dependency react-router-dom to v6.10.0 ([#755](https://github.com/module-federation/core/issues/755)) ([bd22cbe](https://github.com/module-federation/core/commit/bd22cbee9be6dd3b301fbcb2b464b0c697d65689))
- **deps:** update dependency react-router-dom to v6.11.0 ([#830](https://github.com/module-federation/core/issues/830)) ([d9366bf](https://github.com/module-federation/core/commit/d9366bf58f255918c97784960f99a828c3e665e0))
- **deps:** update dependency react-router-dom to v6.11.1 ([#846](https://github.com/module-federation/core/issues/846)) ([299cb0d](https://github.com/module-federation/core/commit/299cb0d0351f1a9cb7c03279eb6a62deb4a3f2d6))
- **deps:** update dependency react-router-dom to v6.11.2 ([#889](https://github.com/module-federation/core/issues/889)) ([a191608](https://github.com/module-federation/core/commit/a19160805ce7da8cad4642f6f8e08762acb74947))
- **deps:** update dependency react-router-dom to v6.14.0 ([#1049](https://github.com/module-federation/core/issues/1049)) ([ada4160](https://github.com/module-federation/core/commit/ada416019bbbf589a5a39094b5f608db39a456b2))
- **deps:** update dependency react-router-dom to v6.14.1 ([#1081](https://github.com/module-federation/core/issues/1081)) ([8515c31](https://github.com/module-federation/core/commit/8515c314ae2d6159c25fc0fcdc992b24c1fa1a93))
- **deps:** update dependency react-router-dom to v6.15.0 ([#1276](https://github.com/module-federation/core/issues/1276)) ([850e2fa](https://github.com/module-federation/core/commit/850e2fac60f49b456aef3b5df9827fc3ac5a6006))
- **deps:** update dependency react-router-dom to v6.16.0 ([0618339](https://github.com/module-federation/core/commit/061833912f7e5748011cd60ed679a68c1b659f77))
- **deps:** update dependency react-router-dom to v6.8.0 ([#428](https://github.com/module-federation/core/issues/428)) ([274e713](https://github.com/module-federation/core/commit/274e713104de49485380e2af700afdd63ae50da5))
- **deps:** update dependency react-router-dom to v6.9.0 ([#663](https://github.com/module-federation/core/issues/663)) ([1a934f5](https://github.com/module-federation/core/commit/1a934f55afc40e0efa686dbb2082d426d07b9d32))
- **deps:** update dependency tsup to v7 ([#1042](https://github.com/module-federation/core/issues/1042)) ([f319c8a](https://github.com/module-federation/core/commit/f319c8a8d876e547eeadd59e5bde30dcc367edaf))
- **deps:** update dependency typedoc to ^0.25.0 ([#1277](https://github.com/module-federation/core/issues/1277)) ([8d6a72e](https://github.com/module-federation/core/commit/8d6a72e18a57b69b2f63802621e8b4b479554fed))
- **deps:** update dependency typedoc to v0.25.1 ([#1304](https://github.com/module-federation/core/issues/1304)) ([abf84fe](https://github.com/module-federation/core/commit/abf84fefd5c20b5de7c9a74d1c49235f44d36dc6))
- **deps:** update dependency typedoc to v0.25.2 ([46c6524](https://github.com/module-federation/core/commit/46c65247e187cee9e15625402c1570ac351bb1fe))
- **deps:** update dependency typedoc to v0.25.3 ([10477bf](https://github.com/module-federation/core/commit/10477bf1f16d695b792d97919e83a8920ee15c01))
- **deps:** update dependency undici to v5.24.0 ([573e644](https://github.com/module-federation/core/commit/573e644333da6d24cb4286ce08221a1aa82415e4))
- **deps:** update dependency undici to v5.25.2 ([da3e539](https://github.com/module-federation/core/commit/da3e539a41ed23ccb5086b1dd428fbee0f8d652c))
- **deps:** update dependency undici to v5.25.4 ([1d4f91e](https://github.com/module-federation/core/commit/1d4f91ec93da4326c8a42eef28f150d5d09738bb))
- **deps:** update dependency undici to v5.26.2 [security] ([410a8b8](https://github.com/module-federation/core/commit/410a8b8bd1558dfb5119ae10941d2b3816a0d0e0))
- **deps:** update dependency unplugin to v1.5.0 ([936b3f8](https://github.com/module-federation/core/commit/936b3f8d8061fd9d481d1788fb35b88588928d14))
- **deps:** update dependency unplugin to v1.5.1 ([e2ea98b](https://github.com/module-federation/core/commit/e2ea98b1a8e67c53c79e41dab0398e8a75434362))
- **federatedtypesplugin:** modify remote url used to import remote types ([#496](https://github.com/module-federation/core/issues/496)) ([e91a68a](https://github.com/module-federation/core/commit/e91a68a96bb2c374f3a0e84eba73baeeb2913698)), closes [#495](https://github.com/module-federation/core/issues/495)
- **federation-boundary:** make custom boundary optional ([#570](https://github.com/module-federation/core/issues/570)) ([e43a387](https://github.com/module-federation/core/commit/e43a387f90587d62a78c40584ed9104328202f8e))
- Fix call undefined delegate ([#1149](https://github.com/module-federation/core/issues/1149)) ([87a5896](https://github.com/module-federation/core/commit/87a5896221a726578c3433071755fba3465824f4)), closes [#1151](https://github.com/module-federation/core/issues/1151)
- flush CSS chunks, cache bust remote entry on render ([#269](https://github.com/module-federation/core/issues/269)) ([85a216a](https://github.com/module-federation/core/commit/85a216a8fd34ae849630ff5b42bacb26c855a9ce))
- Improve logic ([#387](https://github.com/module-federation/core/issues/387)) ([0eb7f1b](https://github.com/module-federation/core/commit/0eb7f1bb77ef0a72ad26adeea1b508fbae60656f))
- native federation in readme ([710e685](https://github.com/module-federation/core/commit/710e68575cc8dfbef684c5c72637b539f7b29773))
- override semantic-release-plugin-decorators ([18675de](https://github.com/module-federation/core/commit/18675defef65570d2b3bb6a9caa3fd039badee29))
- **package.json:** fix package export fields for utils ([#285](https://github.com/module-federation/core/issues/285)) ([99d6b77](https://github.com/module-federation/core/commit/99d6b779696b5dbebea9cf3c870a5caa5d9d7c6f))
- remove unused dependencies nx added to typescript package ([#690](https://github.com/module-federation/core/issues/690)) ([c87e7d7](https://github.com/module-federation/core/commit/c87e7d74226f060bbd2aff7e65df691e69f6f82a))
- resolve NX build version issues ([#578](https://github.com/module-federation/core/issues/578)) ([84d3dde](https://github.com/module-federation/core/commit/84d3dde0d3eff37e14c759456f7a56690c776f27))
- safely build url to download type files ([#694](https://github.com/module-federation/core/issues/694)) ([ee5429d](https://github.com/module-federation/core/commit/ee5429dea3469ff1bf020f84d88e96caf1075d07))
- **sdk:** correct version ([#1713](https://github.com/module-federation/core/issues/1713)) ([b3b01fc](https://github.com/module-federation/core/commit/b3b01fc9ac65e1fac66405b66f16e24c29fd0549))
- set peer dependencies ([#341](https://github.com/module-federation/core/issues/341)) ([fec9608](https://github.com/module-federation/core/commit/fec960813a4e3859a5fb24863bb55e463a2fdfa3))
- support dynamic import of esm modules ([#296](https://github.com/module-federation/core/issues/296)) ([cf28356](https://github.com/module-federation/core/commit/cf28356728354e1f63c0d588035dd115398f8641))
- switch to @goestav/nx-semantic-release ([63a3350](https://github.com/module-federation/core/commit/63a3350a6a1a12235e3c9f1e7c724d54f0476356))
- **typescript:** use node-fetch to download TS types ([#565](https://github.com/module-federation/core/issues/565)) ([f668b1f](https://github.com/module-federation/core/commit/f668b1fa11f05ff5d15e6581c27b5da9ad454ed2))
- update publish config ([980eeb6](https://github.com/module-federation/core/commit/980eeb6369b7181f898ee75cc7b04dc7e595899a))
- Utilities - Remove module side effect ([#488](https://github.com/module-federation/core/issues/488)) ([3554de7](https://github.com/module-federation/core/commit/3554de7912eaf7b379a6a863677c4b01da0ccf2c)), closes [#487](https://github.com/module-federation/core/issues/487) [#500](https://github.com/module-federation/core/issues/500) [#496](https://github.com/module-federation/core/issues/496) [#495](https://github.com/module-federation/core/issues/495) [#492](https://github.com/module-federation/core/issues/492) [#455](https://github.com/module-federation/core/issues/455) [#491](https://github.com/module-federation/core/issues/491) [#496](https://github.com/module-federation/core/issues/496) [#495](https://github.com/module-federation/core/issues/495)

### Features

- Automatic Async boundary loader ([#330](https://github.com/module-federation/core/issues/330)) ([7e3c08c](https://github.com/module-federation/core/commit/7e3c08cf7835c0407bdce7ed6865b864153074a4))
- add automic page-map generation ([#101](https://github.com/module-federation/core/issues/101)) ([87b61a2](https://github.com/module-federation/core/commit/87b61a281d4b8f9eeb65251bc1d8675e2e2b4366)), closes [#102](https://github.com/module-federation/core/issues/102)
- add runtime & sdk ([3adbfe4](https://github.com/module-federation/core/commit/3adbfe4f95a18653cba2dd3a0023a68cc02f5259))
- add runtimeexample ([eca7479](https://github.com/module-federation/core/commit/eca747910781d9dccc8133cdf3cc4bf842b5b1f8))
- add storybook addon that supports Module Federation remote containers ([#598](https://github.com/module-federation/core/issues/598)) ([7547b02](https://github.com/module-federation/core/commit/7547b02937fdef2831060d6a7bfd337d2cc3355c))
- Allow Container Utils to work Server Side ([#723](https://github.com/module-federation/core/issues/723)) ([232ba24](https://github.com/module-federation/core/commit/232ba24072f19bd32d1f745d4edf1518e548df50))
- change module sharing strategy ([#469](https://github.com/module-federation/core/issues/469)) ([5fecf86](https://github.com/module-federation/core/commit/5fecf867f34b20e2c7cea3909a1f306d46d92bf3))
- core package for module federation ([#1093](https://github.com/module-federation/core/issues/1093)) ([d460400](https://github.com/module-federation/core/commit/d46040053e9b627321b5fe8e05556c5bb727c238)), closes [#851](https://github.com/module-federation/core/issues/851) [#864](https://github.com/module-federation/core/issues/864) [#835](https://github.com/module-federation/core/issues/835) [#851](https://github.com/module-federation/core/issues/851) [#864](https://github.com/module-federation/core/issues/864) [#871](https://github.com/module-federation/core/issues/871) [#851](https://github.com/module-federation/core/issues/851) [#864](https://github.com/module-federation/core/issues/864) [#872](https://github.com/module-federation/core/issues/872) [#875](https://github.com/module-federation/core/issues/875) [#884](https://github.com/module-federation/core/issues/884) [#887](https://github.com/module-federation/core/issues/887) [#893](https://github.com/module-federation/core/issues/893) [#885](https://github.com/module-federation/core/issues/885) [#899](https://github.com/module-federation/core/issues/899) [#904](https://github.com/module-federation/core/issues/904) [#932](https://github.com/module-federation/core/issues/932) [#936](https://github.com/module-federation/core/issues/936) [#959](https://github.com/module-federation/core/issues/959) [#960](https://github.com/module-federation/core/issues/960) [#969](https://github.com/module-federation/core/issues/969) [#971](https://github.com/module-federation/core/issues/971) [#1234](https://github.com/module-federation/core/issues/1234) [#1235](https://github.com/module-federation/core/issues/1235)
- Delegate Modules ([#509](https://github.com/module-federation/core/issues/509)) ([1a085e7](https://github.com/module-federation/core/commit/1a085e7e03ca0afd5c64389b4b169f3db3382f6b))
- **docs:** add i18n support ([#608](https://github.com/module-federation/core/issues/608)) ([ce3d4b6](https://github.com/module-federation/core/commit/ce3d4b607b75746d8db7d096b8db932922dcb11a))
- **docs:** initial docs ui ([#869](https://github.com/module-federation/core/issues/869)) ([7b1252e](https://github.com/module-federation/core/commit/7b1252eeef1627e0aa59df70ed9c918b8328ed20))
- Dynamic Filesystem ([#1274](https://github.com/module-federation/core/issues/1274)) ([2bec98a](https://github.com/module-federation/core/commit/2bec98a2472b44898a7f14ec6868a2368cfb6d82))
- federated types for Typescript based projects ([#245](https://github.com/module-federation/core/issues/245)) ([4a5e282](https://github.com/module-federation/core/commit/4a5e2824400cc843fa0c0504936a68c6c9f33946)), closes [#244](https://github.com/module-federation/core/issues/244)
- fork module federation ([0ad7430](https://github.com/module-federation/core/commit/0ad7430f6170458a47144be392133b7b2fa1ade0))
- improved async init ([ae3a450](https://github.com/module-federation/core/commit/ae3a4503ff9de86492b13029d6334b281ddd9493))
- Medusa Support in NextFederationPlugin ([#609](https://github.com/module-federation/core/issues/609)) ([0bbba38](https://github.com/module-federation/core/commit/0bbba384c45b7d149b7a6be2dfbe9851b541b528)), closes [#606](https://github.com/module-federation/core/issues/606)
- Move Repo to NX ([#154](https://github.com/module-federation/core/issues/154)) ([d2a4dfa](https://github.com/module-federation/core/commit/d2a4dfac7fcdaa2b6a21e3d2973808d01649da61)), closes [#199](https://github.com/module-federation/core/issues/199) [#205](https://github.com/module-federation/core/issues/205) [#144](https://github.com/module-federation/core/issues/144) [#212](https://github.com/module-federation/core/issues/212)
- native self forming node federation ([#1291](https://github.com/module-federation/core/issues/1291)) ([1dd5ed1](https://github.com/module-federation/core/commit/1dd5ed17c981e036336925e807203e94b58c36d6))
- native-federation-typescript plugin ([#692](https://github.com/module-federation/core/issues/692)) ([b41c5aa](https://github.com/module-federation/core/commit/b41c5aacfeda0fada5b426086658235edfd86cdd))
- new actions, remove gpt integration ([370229e](https://github.com/module-federation/core/commit/370229e02cc352fcfaeaa0f3cf1f9f2d4966d1bb))
- Next Federation 7 ([#726](https://github.com/module-federation/core/issues/726)) ([d50ca1e](https://github.com/module-federation/core/commit/d50ca1e4636c4e0a402190f6e9c3f69ed9ec8eac)), closes [#851](https://github.com/module-federation/core/issues/851) [#864](https://github.com/module-federation/core/issues/864) [#835](https://github.com/module-federation/core/issues/835) [#851](https://github.com/module-federation/core/issues/851) [#864](https://github.com/module-federation/core/issues/864) [#871](https://github.com/module-federation/core/issues/871) [#851](https://github.com/module-federation/core/issues/851) [#864](https://github.com/module-federation/core/issues/864) [#872](https://github.com/module-federation/core/issues/872) [#875](https://github.com/module-federation/core/issues/875) [#884](https://github.com/module-federation/core/issues/884) [#887](https://github.com/module-federation/core/issues/887) [#893](https://github.com/module-federation/core/issues/893) [#885](https://github.com/module-federation/core/issues/885) [#899](https://github.com/module-federation/core/issues/899) [#904](https://github.com/module-federation/core/issues/904) [#932](https://github.com/module-federation/core/issues/932) [#936](https://github.com/module-federation/core/issues/936) [#959](https://github.com/module-federation/core/issues/959) [#960](https://github.com/module-federation/core/issues/960) [#969](https://github.com/module-federation/core/issues/969) [#971](https://github.com/module-federation/core/issues/971) [#974](https://github.com/module-federation/core/issues/974) [#984](https://github.com/module-federation/core/issues/984) [#986](https://github.com/module-federation/core/issues/986) [#1015](https://github.com/module-federation/core/issues/1015) [#1086](https://github.com/module-federation/core/issues/1086) [#1084](https://github.com/module-federation/core/issues/1084)
- **node:** add flag to control logging ([eebab83](https://github.com/module-federation/core/commit/eebab83762a08d82393f04ed03c0af026356653a))
- **node:** node federation demo/testing apps added ([27d545d](https://github.com/module-federation/core/commit/27d545d99095da7134c392dbcd9fb135a170f6ef))
- Remove MF plugin from Typescript plugin ([#607](https://github.com/module-federation/core/issues/607)) ([94e9149](https://github.com/module-federation/core/commit/94e9149c4be12cc3e2627da7d7a9e11289cab894)), closes [#608](https://github.com/module-federation/core/issues/608) [#608](https://github.com/module-federation/core/issues/608)
- **runtime:** add hook for handle preloadRemote module ([#1712](https://github.com/module-federation/core/issues/1712)) ([c1fd1f9](https://github.com/module-federation/core/commit/c1fd1f909bb412a8a40f8d1d5e33b80c51de327b))
- **runtime:** Adding runtime package ([7ed8a75](https://github.com/module-federation/core/commit/7ed8a75c046aeac37262ca6d58025d7a31046128))
- **sdk:** Federation SDK Package ([1016b03](https://github.com/module-federation/core/commit/1016b036b92c5d7d5aee761232dfeceb84811f72))
- setup docs ([#549](https://github.com/module-federation/core/issues/549)) ([b139d92](https://github.com/module-federation/core/commit/b139d92032226102bb594695865979921d941944))
- test command ([3ade629](https://github.com/module-federation/core/commit/3ade629488f4ea1549314b82b41caef9a046da9f))
- **typedoc-parsetr:** merged main ([cf6e65a](https://github.com/module-federation/core/commit/cf6e65a4aa895d7c2dba8fdbd8ec22ec7bd8f514))
- **typedoc-parsetr:** merged main ([2ff0d5a](https://github.com/module-federation/core/commit/2ff0d5a075df3f241742cc7e516cd0378e8e1b3e))
- **typedoc-parsetr:** python script implementation ([0a533cb](https://github.com/module-federation/core/commit/0a533cb60e0c3ca269ab45df740c1367be175e80))
- **typescript:** excessive recompilation prevention ([#306](https://github.com/module-federation/core/issues/306)) ([6e1967f](https://github.com/module-federation/core/commit/6e1967f019afb25dfbcfe83627b08ae8b1fe97b2))
- **typescript:** support vue typescript compiler ([#542](https://github.com/module-federation/core/issues/542)) ([cde5952](https://github.com/module-federation/core/commit/cde5952c42ec19f87c5bc4dddb8d8be6f97c1c55)), closes [#502](https://github.com/module-federation/core/issues/502)
- update the `next` peer dep in nextjs-mf ([#221](https://github.com/module-federation/core/issues/221)) ([d9b1677](https://github.com/module-federation/core/commit/d9b16776b1c4ed61e6c0e0414ed452d7312c1806))
- **website:** initial version of module federation website ([#751](https://github.com/module-federation/core/issues/751)) ([9b4ec04](https://github.com/module-federation/core/commit/9b4ec048652f0d2237e9401912ead7c5bbe060c4))

### Reverts

- Revert "chore: upgrade nx" (#1064) ([3eadaf6](https://github.com/module-federation/core/commit/3eadaf6f2d8ecc64b45c8e10dbc93f18293f45d5)), closes [#1064](https://github.com/module-federation/core/issues/1064)

### BREAKING CHANGES

- automaticAsyncBoundary option has been removed

- fix: exclude specific pages from page map automatically

- refactor: conslidate codebase

- fix: improve hot reload share recovery

- refactor: remove server jsonp template

- chore: remove dead code from runtime modules

- fix: clean up jsonp getCustomJsonpCode

getting chunk loading global from compiler output options

- feat: adding cleanInitArrays runtime helper

- chore: remove share scope hoist and module hoisting system

- chore: cleanup code

- chore: remove dead code from add module runtime plugin

likely can remove whole plugin in future

- chore: remove logs from delegate modules

- chore: remove old utils

- fix: add warning on auto page stitch

- fix: remove commented out code from InvertedContainerPlugin.ts

- chore: improve logging to see if its local load or remote load

- chore: clean up old custom promises factories

- fix: remove container proxy code

- fix: remove container proxy code
- automaticAsyncBoundary option has been removed

- fix: exclude specific pages from page map automatically

- refactor: conslidate codebase

- fix: improve hot reload share recovery

- refactor: remove server jsonp template

- chore: remove dead code from runtime modules

- fix: clean up jsonp getCustomJsonpCode

getting chunk loading global from compiler output options

- feat: adding cleanInitArrays runtime helper

- chore: remove share scope hoist and module hoisting system

- chore: cleanup code

- chore: remove dead code from add module runtime plugin

likely can remove whole plugin in future

- chore: remove logs from delegate modules

- chore: remove old utils

- fix: add warning on auto page stitch

- fix: remove commented out code from InvertedContainerPlugin.ts

- chore: improve logging to see if its local load or remote load

- chore: clean up old custom promises factories

- fix: remove container proxy code

- fix: remove container proxy code

- chore: fix project.json

- debugging

- fix: resolve backmerge issues with build

- Merge branch 'kill_child_compilers' into fix_backmerge_issues

# Conflicts:

# package-lock.json

# package.json

# packages/nextjs-mf/src/plugins/NextFederationPlugin/index.ts

# packages/nextjs-mf/src/plugins/container/InvertedContainerPlugin.ts

# packages/nextjs-mf/src/plugins/container/InvertedContainerRuntimeModule.ts

- feat: enable eager sharing

- refactor: improve module hooks for eager loading and search

- refactor: cleanup custom jsonp and make es5

- refactor: cleanup inverted container code

- refactor: cleanup inverted container code
- automaticAsyncBoundary option has been removed

- fix: exclude specific pages from page map automatically

- refactor: conslidate codebase

- fix: improve hot reload share recovery

- refactor: remove server jsonp template

- chore: remove dead code from runtime modules

- fix: clean up jsonp getCustomJsonpCode

getting chunk loading global from compiler output options

- feat: adding cleanInitArrays runtime helper

- chore: remove share scope hoist and module hoisting system

- chore: cleanup code

- chore: remove dead code from add module runtime plugin

likely can remove whole plugin in future

- chore: remove logs from delegate modules

- chore: remove old utils

- fix: add warning on auto page stitch

- fix: remove commented out code from InvertedContainerPlugin.ts

- chore: improve logging to see if its local load or remote load

- chore: clean up old custom promises factories

- fix: remove container proxy code

- fix: remove container proxy code

- fix: resolve backmerge issues with build

- Merge branch 'kill_child_compilers' into fix_backmerge_issues

# Conflicts:

# package-lock.json

# package.json

# packages/nextjs-mf/src/plugins/NextFederationPlugin/index.ts

# packages/nextjs-mf/src/plugins/container/InvertedContainerPlugin.ts

# packages/nextjs-mf/src/plugins/container/InvertedContainerRuntimeModule.ts

- feat: enable eager sharing

- refactor: improve module hooks for eager loading and search

- refactor: cleanup custom jsonp and make es5

- refactor: cleanup inverted container code

- refactor: cleanup inverted container code

- ci: fix install step with npm and NX

- test: remove tests for now

- chore(utils): release version 1.7.3-beta.0

- chore(utils): release version 1.7.3

- chore(node): release version 0.14.4-beta.0

- chore(node): release version 0.14.4

- chore(nextjs-mf): release version 6.4.1-beta.4

- fix: remove debugging runtime variable

- chore(nextjs-mf): release version 6.4.1-beta.5
- automaticAsyncBoundary option has been removed

- fix: exclude specific pages from page map automatically

- refactor: conslidate codebase

- fix: improve hot reload share recovery

- refactor: remove server jsonp template

- chore: remove dead code from runtime modules

- fix: clean up jsonp getCustomJsonpCode

getting chunk loading global from compiler output options

- feat: adding cleanInitArrays runtime helper

- chore: remove share scope hoist and module hoisting system

- chore: cleanup code

- chore: remove dead code from add module runtime plugin

likely can remove whole plugin in future

- chore: remove logs from delegate modules

- chore: remove old utils

- fix: add warning on auto page stitch

- fix: remove commented out code from InvertedContainerPlugin.ts

- chore: improve logging to see if its local load or remote load

- chore: clean up old custom promises factories

- fix: remove container proxy code

- fix: remove container proxy code
- automaticAsyncBoundary option has been removed

- fix: exclude specific pages from page map automatically

- refactor: conslidate codebase

- fix: improve hot reload share recovery

- refactor: remove server jsonp template

- chore: remove dead code from runtime modules

- fix: clean up jsonp getCustomJsonpCode

getting chunk loading global from compiler output options

- feat: adding cleanInitArrays runtime helper

- chore: remove share scope hoist and module hoisting system

- chore: cleanup code

- chore: remove dead code from add module runtime plugin

likely can remove whole plugin in future

- chore: remove logs from delegate modules

- chore: remove old utils

- fix: add warning on auto page stitch

- fix: remove commented out code from InvertedContainerPlugin.ts

- chore: improve logging to see if its local load or remote load

- chore: clean up old custom promises factories

- fix: remove container proxy code

- fix: remove container proxy code

- chore: fix project.json

- debugging

- fix: resolve backmerge issues with build

- Merge branch 'kill_child_compilers' into fix_backmerge_issues

# Conflicts:

# package-lock.json

# package.json

# packages/nextjs-mf/src/plugins/NextFederationPlugin/index.ts

# packages/nextjs-mf/src/plugins/container/InvertedContainerPlugin.ts

# packages/nextjs-mf/src/plugins/container/InvertedContainerRuntimeModule.ts

- feat: enable eager sharing

- refactor: improve module hooks for eager loading and search

- refactor: cleanup custom jsonp and make es5

- refactor: cleanup inverted container code

- refactor: cleanup inverted container code
- automaticAsyncBoundary option has been removed

- fix: exclude specific pages from page map automatically

- refactor: conslidate codebase

- fix: improve hot reload share recovery

- refactor: remove server jsonp template

- chore: remove dead code from runtime modules

- fix: clean up jsonp getCustomJsonpCode

getting chunk loading global from compiler output options

- feat: adding cleanInitArrays runtime helper

- chore: remove share scope hoist and module hoisting system

- chore: cleanup code

- chore: remove dead code from add module runtime plugin

likely can remove whole plugin in future

- chore: remove logs from delegate modules

- chore: remove old utils

- fix: add warning on auto page stitch

- fix: remove commented out code from InvertedContainerPlugin.ts

- chore: improve logging to see if its local load or remote load

- chore: clean up old custom promises factories

- fix: remove container proxy code

- fix: remove container proxy code

- fix: resolve backmerge issues with build

- Merge branch 'kill_child_compilers' into fix_backmerge_issues

# Conflicts:

# package-lock.json

# package.json

# packages/nextjs-mf/src/plugins/NextFederationPlugin/index.ts

# packages/nextjs-mf/src/plugins/container/InvertedContainerPlugin.ts

# packages/nextjs-mf/src/plugins/container/InvertedContainerRuntimeModule.ts

- feat: enable eager sharing

- refactor: improve module hooks for eager loading and search

- refactor: cleanup custom jsonp and make es5

- refactor: cleanup inverted container code

- refactor: cleanup inverted container code

- ci: fix install step with npm and NX

- test: remove tests for now

- chore(utils): release version 1.7.3-beta.0

- chore(utils): release version 1.7.3

- chore(node): release version 0.14.4-beta.0

- chore(node): release version 0.14.4

- chore(nextjs-mf): release version 6.4.1-beta.4

- fix: remove debugging runtime variable

- chore(nextjs-mf): release version 6.4.1-beta.5
- Previously, we used to "rekey" all shared packages used in a host in order to prevent eager consumption issues. However, this caused unforeseen issues when trying to share a singleton package, as the package would end up being bundled multiple times per page.

As a result, we have had to stop rekeying shared modules in userland and only do so on internal Next packages themselves.

If you need to dangerously share a package using the old method, you can do so by using the following code:

                 const shared = {
                   fakeLodash: {
                     import: "lodash",
                     shareKey: "lodash",
                   }
                 }

Please note that this method is now considered dangerous and should be used with caution.

- update build release

- update build release
- **typescript:** Reimplemented the whole plugin from round-up to enhance performance, prevent excessive recompilation and other issues.

Some key changes to the plugin includes:

- Downloading remote types before compilation starts.
- Caching remote types for better performance.
- Ability to provide Plugin options.

Please go through plugin `readme.md` file to understand what's changed and how to use the plugin.

# 1.0.0-canary.1 (2023-11-30)

### Bug Fixes

- cannot convert undefined object ([#406](https://github.com/module-federation/core/issues/406)) ([f049bc9](https://github.com/module-federation/core/commit/f049bc93c987f0ba918ecb345d1b3ee824715672))
- deps ([#855](https://github.com/module-federation/core/issues/855)) ([51fd134](https://github.com/module-federation/core/commit/51fd134b6ffe501ac2a69df9ce8025f77900edd1))
- **deps:** update dependency @swc/helpers to ~0.4.0 ([#348](https://github.com/module-federation/core/issues/348)) ([36ee624](https://github.com/module-federation/core/commit/36ee624d4c939ffb9884b776c44887686bfef846))
- **deps:** update dependency antd to v4.24.10 ([#849](https://github.com/module-federation/core/issues/849)) ([6daf946](https://github.com/module-federation/core/commit/6daf946f63632cd0a1734e83b83cce06dae2862c))
- **deps:** update dependency antd to v4.24.11 ([#1004](https://github.com/module-federation/core/issues/1004)) ([e372fc1](https://github.com/module-federation/core/commit/e372fc15dddec483f63714802e7aa91ef7dca916))
- **deps:** update dependency antd to v4.24.11 ([#1029](https://github.com/module-federation/core/issues/1029)) ([f9e64c0](https://github.com/module-federation/core/commit/f9e64c04aa1e5802fdc0cdc8f07f2ee728c3ff1c))
- **deps:** update dependency antd to v4.24.12 ([#1074](https://github.com/module-federation/core/issues/1074)) ([46c25e0](https://github.com/module-federation/core/commit/46c25e0a873ada88d2888a4e995bfa7133c01953))
- **deps:** update dependency antd to v4.24.14 ([#1309](https://github.com/module-federation/core/issues/1309)) ([d0a2314](https://github.com/module-federation/core/commit/d0a231470e37dbad85a11df1f12695657ba3b984))
- **deps:** update dependency antd to v4.24.15 ([de857c4](https://github.com/module-federation/core/commit/de857c45af92b3a2584cd3319263417a36f9977a))
- **deps:** update dependency antd to v4.24.7 ([#426](https://github.com/module-federation/core/issues/426)) ([fbd3faa](https://github.com/module-federation/core/commit/fbd3faa961032d22e86d12e86ce3f751d8f962e6))
- **deps:** update dependency antd to v4.24.8 ([#586](https://github.com/module-federation/core/issues/586)) ([5099896](https://github.com/module-federation/core/commit/509989632bbdccd4b0945a04b43fa9dfb73bb476))
- **deps:** update dependency antd to v4.24.9 ([#765](https://github.com/module-federation/core/issues/765)) ([eabe2ec](https://github.com/module-federation/core/commit/eabe2ec55c61123c26b0c94503973621a1efaa7b))
- **deps:** update dependency antd to v4.24.9 ([#779](https://github.com/module-federation/core/issues/779)) ([7b6de1b](https://github.com/module-federation/core/commit/7b6de1b4e17e3ad97e6910e870e68fcd505e25d3))
- **deps:** update dependency axios to v1 ([#534](https://github.com/module-federation/core/issues/534)) ([ae5b885](https://github.com/module-federation/core/commit/ae5b8858825546376551a775be3a31748e9adeef))
- **deps:** update dependency axios to v1.3.5 ([#736](https://github.com/module-federation/core/issues/736)) ([ad9a463](https://github.com/module-federation/core/commit/ad9a463ea26af133fc145404e3351a5c04d5077f))
- **deps:** update dependency axios to v1.3.6 ([#762](https://github.com/module-federation/core/issues/762)) ([b72d2c7](https://github.com/module-federation/core/commit/b72d2c7b536b6c08ef663e1a13db7c996b84753e))
- **deps:** update dependency axios to v1.4.0 ([#821](https://github.com/module-federation/core/issues/821)) ([c5e1546](https://github.com/module-federation/core/commit/c5e154697e83ee457a17dafaaea67b6f7239ac92))
- **deps:** update dependency axios to v1.5.0 ([#1275](https://github.com/module-federation/core/issues/1275)) ([f163df1](https://github.com/module-federation/core/commit/f163df1073740bf4218bb35ba57cea5dc409fe43))
- **deps:** update dependency axios to v1.5.1 ([ae9a06a](https://github.com/module-federation/core/commit/ae9a06a0cc35fad27a0b493a25370b92617c39fb))
- **deps:** update dependency axios to v1.6.0 [security] ([71bd7be](https://github.com/module-federation/core/commit/71bd7becbc201d69b11f0975d5a56548facb3242))
- **deps:** update dependency core-js to v3.29.1 ([#643](https://github.com/module-federation/core/issues/643)) ([cf4dada](https://github.com/module-federation/core/commit/cf4dada8c62074e52f972ae3aceace7fde360b5a))
- **deps:** update dependency core-js to v3.30.1 ([#754](https://github.com/module-federation/core/issues/754)) ([252549a](https://github.com/module-federation/core/commit/252549af57b0288aba43eecb120effa502748375))
- **deps:** update dependency core-js to v3.31.0 ([#1048](https://github.com/module-federation/core/issues/1048)) ([96a99f2](https://github.com/module-federation/core/commit/96a99f2f531b165f14aa36c73eef0691abe3f12c))
- **deps:** update dependency core-js to v3.32.2 ([18d2746](https://github.com/module-federation/core/commit/18d2746763f38fe295a14df3f1bcd4218fade5b8))
- **deps:** update dependency core-js to v3.33.0 ([30894ca](https://github.com/module-federation/core/commit/30894cafbe5dea4350dc7c633548038d7ec5f8a8))
- **deps:** update dependency core-js to v3.33.3 ([6100431](https://github.com/module-federation/core/commit/6100431155a53c6e34092baf6c0e4d5dd578a53d))
- **deps:** update dependency fast-glob to v3.3.0 ([#1078](https://github.com/module-federation/core/issues/1078)) ([14bb0b5](https://github.com/module-federation/core/commit/14bb0b5e7ca6a72190fa9d9df817b57586221b66))
- **deps:** update dependency fast-glob to v3.3.1 ([#1197](https://github.com/module-federation/core/issues/1197)) ([5743543](https://github.com/module-federation/core/commit/57435430bd0912e3bf370ce08b46f610b12d00e3))
- **deps:** update dependency js-cookie to v3.0.4 ([#773](https://github.com/module-federation/core/issues/773)) ([f26af6d](https://github.com/module-federation/core/commit/f26af6db494726a2728b9dd1d0b1e677177c1bf0))
- **deps:** update dependency js-cookie to v3.0.5 ([#1005](https://github.com/module-federation/core/issues/1005)) ([345da70](https://github.com/module-federation/core/commit/345da70b4ec46d955d64e8e7efc13daa24b73f0a))
- **deps:** update dependency react-router-dom to v6.10.0 ([#755](https://github.com/module-federation/core/issues/755)) ([bd22cbe](https://github.com/module-federation/core/commit/bd22cbee9be6dd3b301fbcb2b464b0c697d65689))
- **deps:** update dependency react-router-dom to v6.11.0 ([#830](https://github.com/module-federation/core/issues/830)) ([d9366bf](https://github.com/module-federation/core/commit/d9366bf58f255918c97784960f99a828c3e665e0))
- **deps:** update dependency react-router-dom to v6.11.1 ([#846](https://github.com/module-federation/core/issues/846)) ([299cb0d](https://github.com/module-federation/core/commit/299cb0d0351f1a9cb7c03279eb6a62deb4a3f2d6))
- **deps:** update dependency react-router-dom to v6.11.2 ([#889](https://github.com/module-federation/core/issues/889)) ([a191608](https://github.com/module-federation/core/commit/a19160805ce7da8cad4642f6f8e08762acb74947))
- **deps:** update dependency react-router-dom to v6.14.0 ([#1049](https://github.com/module-federation/core/issues/1049)) ([ada4160](https://github.com/module-federation/core/commit/ada416019bbbf589a5a39094b5f608db39a456b2))
- **deps:** update dependency react-router-dom to v6.14.1 ([#1081](https://github.com/module-federation/core/issues/1081)) ([8515c31](https://github.com/module-federation/core/commit/8515c314ae2d6159c25fc0fcdc992b24c1fa1a93))
- **deps:** update dependency react-router-dom to v6.15.0 ([#1276](https://github.com/module-federation/core/issues/1276)) ([850e2fa](https://github.com/module-federation/core/commit/850e2fac60f49b456aef3b5df9827fc3ac5a6006))
- **deps:** update dependency react-router-dom to v6.16.0 ([0618339](https://github.com/module-federation/core/commit/061833912f7e5748011cd60ed679a68c1b659f77))
- **deps:** update dependency react-router-dom to v6.8.0 ([#428](https://github.com/module-federation/core/issues/428)) ([274e713](https://github.com/module-federation/core/commit/274e713104de49485380e2af700afdd63ae50da5))
- **deps:** update dependency react-router-dom to v6.9.0 ([#663](https://github.com/module-federation/core/issues/663)) ([1a934f5](https://github.com/module-federation/core/commit/1a934f55afc40e0efa686dbb2082d426d07b9d32))
- **deps:** update dependency tsup to v7 ([#1042](https://github.com/module-federation/core/issues/1042)) ([f319c8a](https://github.com/module-federation/core/commit/f319c8a8d876e547eeadd59e5bde30dcc367edaf))
- **deps:** update dependency typedoc to ^0.25.0 ([#1277](https://github.com/module-federation/core/issues/1277)) ([8d6a72e](https://github.com/module-federation/core/commit/8d6a72e18a57b69b2f63802621e8b4b479554fed))
- **deps:** update dependency typedoc to v0.25.1 ([#1304](https://github.com/module-federation/core/issues/1304)) ([abf84fe](https://github.com/module-federation/core/commit/abf84fefd5c20b5de7c9a74d1c49235f44d36dc6))
- **deps:** update dependency typedoc to v0.25.2 ([46c6524](https://github.com/module-federation/core/commit/46c65247e187cee9e15625402c1570ac351bb1fe))
- **deps:** update dependency typedoc to v0.25.3 ([10477bf](https://github.com/module-federation/core/commit/10477bf1f16d695b792d97919e83a8920ee15c01))
- **deps:** update dependency undici to v5.24.0 ([573e644](https://github.com/module-federation/core/commit/573e644333da6d24cb4286ce08221a1aa82415e4))
- **deps:** update dependency undici to v5.25.2 ([da3e539](https://github.com/module-federation/core/commit/da3e539a41ed23ccb5086b1dd428fbee0f8d652c))
- **deps:** update dependency undici to v5.25.4 ([1d4f91e](https://github.com/module-federation/core/commit/1d4f91ec93da4326c8a42eef28f150d5d09738bb))
- **deps:** update dependency undici to v5.26.2 [security] ([410a8b8](https://github.com/module-federation/core/commit/410a8b8bd1558dfb5119ae10941d2b3816a0d0e0))
- **deps:** update dependency unplugin to v1.5.0 ([936b3f8](https://github.com/module-federation/core/commit/936b3f8d8061fd9d481d1788fb35b88588928d14))
- **deps:** update dependency unplugin to v1.5.1 ([e2ea98b](https://github.com/module-federation/core/commit/e2ea98b1a8e67c53c79e41dab0398e8a75434362))
- **federatedtypesplugin:** modify remote url used to import remote types ([#496](https://github.com/module-federation/core/issues/496)) ([e91a68a](https://github.com/module-federation/core/commit/e91a68a96bb2c374f3a0e84eba73baeeb2913698)), closes [#495](https://github.com/module-federation/core/issues/495)
- **federation-boundary:** make custom boundary optional ([#570](https://github.com/module-federation/core/issues/570)) ([e43a387](https://github.com/module-federation/core/commit/e43a387f90587d62a78c40584ed9104328202f8e))
- Fix call undefined delegate ([#1149](https://github.com/module-federation/core/issues/1149)) ([87a5896](https://github.com/module-federation/core/commit/87a5896221a726578c3433071755fba3465824f4)), closes [#1151](https://github.com/module-federation/core/issues/1151)
- flush CSS chunks, cache bust remote entry on render ([#269](https://github.com/module-federation/core/issues/269)) ([85a216a](https://github.com/module-federation/core/commit/85a216a8fd34ae849630ff5b42bacb26c855a9ce))
- Improve logic ([#387](https://github.com/module-federation/core/issues/387)) ([0eb7f1b](https://github.com/module-federation/core/commit/0eb7f1bb77ef0a72ad26adeea1b508fbae60656f))
- native federation in readme ([710e685](https://github.com/module-federation/core/commit/710e68575cc8dfbef684c5c72637b539f7b29773))
- override semantic-release-plugin-decorators ([18675de](https://github.com/module-federation/core/commit/18675defef65570d2b3bb6a9caa3fd039badee29))
- **package.json:** fix package export fields for utils ([#285](https://github.com/module-federation/core/issues/285)) ([99d6b77](https://github.com/module-federation/core/commit/99d6b779696b5dbebea9cf3c870a5caa5d9d7c6f))
- remove unused dependencies nx added to typescript package ([#690](https://github.com/module-federation/core/issues/690)) ([c87e7d7](https://github.com/module-federation/core/commit/c87e7d74226f060bbd2aff7e65df691e69f6f82a))
- resolve NX build version issues ([#578](https://github.com/module-federation/core/issues/578)) ([84d3dde](https://github.com/module-federation/core/commit/84d3dde0d3eff37e14c759456f7a56690c776f27))
- safely build url to download type files ([#694](https://github.com/module-federation/core/issues/694)) ([ee5429d](https://github.com/module-federation/core/commit/ee5429dea3469ff1bf020f84d88e96caf1075d07))
- set peer dependencies ([#341](https://github.com/module-federation/core/issues/341)) ([fec9608](https://github.com/module-federation/core/commit/fec960813a4e3859a5fb24863bb55e463a2fdfa3))
- support dynamic import of esm modules ([#296](https://github.com/module-federation/core/issues/296)) ([cf28356](https://github.com/module-federation/core/commit/cf28356728354e1f63c0d588035dd115398f8641))
- switch to @goestav/nx-semantic-release ([63a3350](https://github.com/module-federation/core/commit/63a3350a6a1a12235e3c9f1e7c724d54f0476356))
- **typescript:** use node-fetch to download TS types ([#565](https://github.com/module-federation/core/issues/565)) ([f668b1f](https://github.com/module-federation/core/commit/f668b1fa11f05ff5d15e6581c27b5da9ad454ed2))
- update publish config ([980eeb6](https://github.com/module-federation/core/commit/980eeb6369b7181f898ee75cc7b04dc7e595899a))
- Utilities - Remove module side effect ([#488](https://github.com/module-federation/core/issues/488)) ([3554de7](https://github.com/module-federation/core/commit/3554de7912eaf7b379a6a863677c4b01da0ccf2c)), closes [#487](https://github.com/module-federation/core/issues/487) [#500](https://github.com/module-federation/core/issues/500) [#496](https://github.com/module-federation/core/issues/496) [#495](https://github.com/module-federation/core/issues/495) [#492](https://github.com/module-federation/core/issues/492) [#455](https://github.com/module-federation/core/issues/455) [#491](https://github.com/module-federation/core/issues/491) [#496](https://github.com/module-federation/core/issues/496) [#495](https://github.com/module-federation/core/issues/495)

### Features

- Automatic Async boundary loader ([#330](https://github.com/module-federation/core/issues/330)) ([7e3c08c](https://github.com/module-federation/core/commit/7e3c08cf7835c0407bdce7ed6865b864153074a4))
- add automic page-map generation ([#101](https://github.com/module-federation/core/issues/101)) ([87b61a2](https://github.com/module-federation/core/commit/87b61a281d4b8f9eeb65251bc1d8675e2e2b4366)), closes [#102](https://github.com/module-federation/core/issues/102)
- add runtime & sdk ([3adbfe4](https://github.com/module-federation/core/commit/3adbfe4f95a18653cba2dd3a0023a68cc02f5259))
- add runtimeexample ([eca7479](https://github.com/module-federation/core/commit/eca747910781d9dccc8133cdf3cc4bf842b5b1f8))
- add storybook addon that supports Module Federation remote containers ([#598](https://github.com/module-federation/core/issues/598)) ([7547b02](https://github.com/module-federation/core/commit/7547b02937fdef2831060d6a7bfd337d2cc3355c))
- Allow Container Utils to work Server Side ([#723](https://github.com/module-federation/core/issues/723)) ([232ba24](https://github.com/module-federation/core/commit/232ba24072f19bd32d1f745d4edf1518e548df50))
- change module sharing strategy ([#469](https://github.com/module-federation/core/issues/469)) ([5fecf86](https://github.com/module-federation/core/commit/5fecf867f34b20e2c7cea3909a1f306d46d92bf3))
- core package for module federation ([#1093](https://github.com/module-federation/core/issues/1093)) ([d460400](https://github.com/module-federation/core/commit/d46040053e9b627321b5fe8e05556c5bb727c238)), closes [#851](https://github.com/module-federation/core/issues/851) [#864](https://github.com/module-federation/core/issues/864) [#835](https://github.com/module-federation/core/issues/835) [#851](https://github.com/module-federation/core/issues/851) [#864](https://github.com/module-federation/core/issues/864) [#871](https://github.com/module-federation/core/issues/871) [#851](https://github.com/module-federation/core/issues/851) [#864](https://github.com/module-federation/core/issues/864) [#872](https://github.com/module-federation/core/issues/872) [#875](https://github.com/module-federation/core/issues/875) [#884](https://github.com/module-federation/core/issues/884) [#887](https://github.com/module-federation/core/issues/887) [#893](https://github.com/module-federation/core/issues/893) [#885](https://github.com/module-federation/core/issues/885) [#899](https://github.com/module-federation/core/issues/899) [#904](https://github.com/module-federation/core/issues/904) [#932](https://github.com/module-federation/core/issues/932) [#936](https://github.com/module-federation/core/issues/936) [#959](https://github.com/module-federation/core/issues/959) [#960](https://github.com/module-federation/core/issues/960) [#969](https://github.com/module-federation/core/issues/969) [#971](https://github.com/module-federation/core/issues/971) [#1234](https://github.com/module-federation/core/issues/1234) [#1235](https://github.com/module-federation/core/issues/1235)
- Delegate Modules ([#509](https://github.com/module-federation/core/issues/509)) ([1a085e7](https://github.com/module-federation/core/commit/1a085e7e03ca0afd5c64389b4b169f3db3382f6b))
- **docs:** add i18n support ([#608](https://github.com/module-federation/core/issues/608)) ([ce3d4b6](https://github.com/module-federation/core/commit/ce3d4b607b75746d8db7d096b8db932922dcb11a))
- **docs:** initial docs ui ([#869](https://github.com/module-federation/core/issues/869)) ([7b1252e](https://github.com/module-federation/core/commit/7b1252eeef1627e0aa59df70ed9c918b8328ed20))
- Dynamic Filesystem ([#1274](https://github.com/module-federation/core/issues/1274)) ([2bec98a](https://github.com/module-federation/core/commit/2bec98a2472b44898a7f14ec6868a2368cfb6d82))
- federated types for Typescript based projects ([#245](https://github.com/module-federation/core/issues/245)) ([4a5e282](https://github.com/module-federation/core/commit/4a5e2824400cc843fa0c0504936a68c6c9f33946)), closes [#244](https://github.com/module-federation/core/issues/244)
- fork module federation ([0ad7430](https://github.com/module-federation/core/commit/0ad7430f6170458a47144be392133b7b2fa1ade0))
- improved async init ([ae3a450](https://github.com/module-federation/core/commit/ae3a4503ff9de86492b13029d6334b281ddd9493))
- Medusa Support in NextFederationPlugin ([#609](https://github.com/module-federation/core/issues/609)) ([0bbba38](https://github.com/module-federation/core/commit/0bbba384c45b7d149b7a6be2dfbe9851b541b528)), closes [#606](https://github.com/module-federation/core/issues/606)
- Move Repo to NX ([#154](https://github.com/module-federation/core/issues/154)) ([d2a4dfa](https://github.com/module-federation/core/commit/d2a4dfac7fcdaa2b6a21e3d2973808d01649da61)), closes [#199](https://github.com/module-federation/core/issues/199) [#205](https://github.com/module-federation/core/issues/205) [#144](https://github.com/module-federation/core/issues/144) [#212](https://github.com/module-federation/core/issues/212)
- native self forming node federation ([#1291](https://github.com/module-federation/core/issues/1291)) ([1dd5ed1](https://github.com/module-federation/core/commit/1dd5ed17c981e036336925e807203e94b58c36d6))
- native-federation-typescript plugin ([#692](https://github.com/module-federation/core/issues/692)) ([b41c5aa](https://github.com/module-federation/core/commit/b41c5aacfeda0fada5b426086658235edfd86cdd))
- new actions, remove gpt integration ([370229e](https://github.com/module-federation/core/commit/370229e02cc352fcfaeaa0f3cf1f9f2d4966d1bb))
- Next Federation 7 ([#726](https://github.com/module-federation/core/issues/726)) ([d50ca1e](https://github.com/module-federation/core/commit/d50ca1e4636c4e0a402190f6e9c3f69ed9ec8eac)), closes [#851](https://github.com/module-federation/core/issues/851) [#864](https://github.com/module-federation/core/issues/864) [#835](https://github.com/module-federation/core/issues/835) [#851](https://github.com/module-federation/core/issues/851) [#864](https://github.com/module-federation/core/issues/864) [#871](https://github.com/module-federation/core/issues/871) [#851](https://github.com/module-federation/core/issues/851) [#864](https://github.com/module-federation/core/issues/864) [#872](https://github.com/module-federation/core/issues/872) [#875](https://github.com/module-federation/core/issues/875) [#884](https://github.com/module-federation/core/issues/884) [#887](https://github.com/module-federation/core/issues/887) [#893](https://github.com/module-federation/core/issues/893) [#885](https://github.com/module-federation/core/issues/885) [#899](https://github.com/module-federation/core/issues/899) [#904](https://github.com/module-federation/core/issues/904) [#932](https://github.com/module-federation/core/issues/932) [#936](https://github.com/module-federation/core/issues/936) [#959](https://github.com/module-federation/core/issues/959) [#960](https://github.com/module-federation/core/issues/960) [#969](https://github.com/module-federation/core/issues/969) [#971](https://github.com/module-federation/core/issues/971) [#974](https://github.com/module-federation/core/issues/974) [#984](https://github.com/module-federation/core/issues/984) [#986](https://github.com/module-federation/core/issues/986) [#1015](https://github.com/module-federation/core/issues/1015) [#1086](https://github.com/module-federation/core/issues/1086) [#1084](https://github.com/module-federation/core/issues/1084)
- **node:** add flag to control logging ([eebab83](https://github.com/module-federation/core/commit/eebab83762a08d82393f04ed03c0af026356653a))
- **node:** node federation demo/testing apps added ([27d545d](https://github.com/module-federation/core/commit/27d545d99095da7134c392dbcd9fb135a170f6ef))
- Remove MF plugin from Typescript plugin ([#607](https://github.com/module-federation/core/issues/607)) ([94e9149](https://github.com/module-federation/core/commit/94e9149c4be12cc3e2627da7d7a9e11289cab894)), closes [#608](https://github.com/module-federation/core/issues/608) [#608](https://github.com/module-federation/core/issues/608)
- **runtime:** add hook for handle preloadRemote module ([#1712](https://github.com/module-federation/core/issues/1712)) ([c1fd1f9](https://github.com/module-federation/core/commit/c1fd1f909bb412a8a40f8d1d5e33b80c51de327b))
- **runtime:** Adding runtime package ([7ed8a75](https://github.com/module-federation/core/commit/7ed8a75c046aeac37262ca6d58025d7a31046128))
- **sdk:** Federation SDK Package ([1016b03](https://github.com/module-federation/core/commit/1016b036b92c5d7d5aee761232dfeceb84811f72))
- setup docs ([#549](https://github.com/module-federation/core/issues/549)) ([b139d92](https://github.com/module-federation/core/commit/b139d92032226102bb594695865979921d941944))
- test command ([3ade629](https://github.com/module-federation/core/commit/3ade629488f4ea1549314b82b41caef9a046da9f))
- **typedoc-parsetr:** merged main ([cf6e65a](https://github.com/module-federation/core/commit/cf6e65a4aa895d7c2dba8fdbd8ec22ec7bd8f514))
- **typedoc-parsetr:** merged main ([2ff0d5a](https://github.com/module-federation/core/commit/2ff0d5a075df3f241742cc7e516cd0378e8e1b3e))
- **typedoc-parsetr:** python script implementation ([0a533cb](https://github.com/module-federation/core/commit/0a533cb60e0c3ca269ab45df740c1367be175e80))
- **typescript:** excessive recompilation prevention ([#306](https://github.com/module-federation/core/issues/306)) ([6e1967f](https://github.com/module-federation/core/commit/6e1967f019afb25dfbcfe83627b08ae8b1fe97b2))
- **typescript:** support vue typescript compiler ([#542](https://github.com/module-federation/core/issues/542)) ([cde5952](https://github.com/module-federation/core/commit/cde5952c42ec19f87c5bc4dddb8d8be6f97c1c55)), closes [#502](https://github.com/module-federation/core/issues/502)
- update the `next` peer dep in nextjs-mf ([#221](https://github.com/module-federation/core/issues/221)) ([d9b1677](https://github.com/module-federation/core/commit/d9b16776b1c4ed61e6c0e0414ed452d7312c1806))
- **website:** initial version of module federation website ([#751](https://github.com/module-federation/core/issues/751)) ([9b4ec04](https://github.com/module-federation/core/commit/9b4ec048652f0d2237e9401912ead7c5bbe060c4))

### Reverts

- Revert "chore: upgrade nx" (#1064) ([3eadaf6](https://github.com/module-federation/core/commit/3eadaf6f2d8ecc64b45c8e10dbc93f18293f45d5)), closes [#1064](https://github.com/module-federation/core/issues/1064)

### BREAKING CHANGES

- automaticAsyncBoundary option has been removed

- fix: exclude specific pages from page map automatically

- refactor: conslidate codebase

- fix: improve hot reload share recovery

- refactor: remove server jsonp template

- chore: remove dead code from runtime modules

- fix: clean up jsonp getCustomJsonpCode

getting chunk loading global from compiler output options

- feat: adding cleanInitArrays runtime helper

- chore: remove share scope hoist and module hoisting system

- chore: cleanup code

- chore: remove dead code from add module runtime plugin

likely can remove whole plugin in future

- chore: remove logs from delegate modules

- chore: remove old utils

- fix: add warning on auto page stitch

- fix: remove commented out code from InvertedContainerPlugin.ts

- chore: improve logging to see if its local load or remote load

- chore: clean up old custom promises factories

- fix: remove container proxy code

- fix: remove container proxy code
- automaticAsyncBoundary option has been removed

- fix: exclude specific pages from page map automatically

- refactor: conslidate codebase

- fix: improve hot reload share recovery

- refactor: remove server jsonp template

- chore: remove dead code from runtime modules

- fix: clean up jsonp getCustomJsonpCode

getting chunk loading global from compiler output options

- feat: adding cleanInitArrays runtime helper

- chore: remove share scope hoist and module hoisting system

- chore: cleanup code

- chore: remove dead code from add module runtime plugin

likely can remove whole plugin in future

- chore: remove logs from delegate modules

- chore: remove old utils

- fix: add warning on auto page stitch

- fix: remove commented out code from InvertedContainerPlugin.ts

- chore: improve logging to see if its local load or remote load

- chore: clean up old custom promises factories

- fix: remove container proxy code

- fix: remove container proxy code

- chore: fix project.json

- debugging

- fix: resolve backmerge issues with build

- Merge branch 'kill_child_compilers' into fix_backmerge_issues

# Conflicts:

# package-lock.json

# package.json

# packages/nextjs-mf/src/plugins/NextFederationPlugin/index.ts

# packages/nextjs-mf/src/plugins/container/InvertedContainerPlugin.ts

# packages/nextjs-mf/src/plugins/container/InvertedContainerRuntimeModule.ts

- feat: enable eager sharing

- refactor: improve module hooks for eager loading and search

- refactor: cleanup custom jsonp and make es5

- refactor: cleanup inverted container code

- refactor: cleanup inverted container code
- automaticAsyncBoundary option has been removed

- fix: exclude specific pages from page map automatically

- refactor: conslidate codebase

- fix: improve hot reload share recovery

- refactor: remove server jsonp template

- chore: remove dead code from runtime modules

- fix: clean up jsonp getCustomJsonpCode

getting chunk loading global from compiler output options

- feat: adding cleanInitArrays runtime helper

- chore: remove share scope hoist and module hoisting system

- chore: cleanup code

- chore: remove dead code from add module runtime plugin

likely can remove whole plugin in future

- chore: remove logs from delegate modules

- chore: remove old utils

- fix: add warning on auto page stitch

- fix: remove commented out code from InvertedContainerPlugin.ts

- chore: improve logging to see if its local load or remote load

- chore: clean up old custom promises factories

- fix: remove container proxy code

- fix: remove container proxy code

- fix: resolve backmerge issues with build

- Merge branch 'kill_child_compilers' into fix_backmerge_issues

# Conflicts:

# package-lock.json

# package.json

# packages/nextjs-mf/src/plugins/NextFederationPlugin/index.ts

# packages/nextjs-mf/src/plugins/container/InvertedContainerPlugin.ts

# packages/nextjs-mf/src/plugins/container/InvertedContainerRuntimeModule.ts

- feat: enable eager sharing

- refactor: improve module hooks for eager loading and search

- refactor: cleanup custom jsonp and make es5

- refactor: cleanup inverted container code

- refactor: cleanup inverted container code

- ci: fix install step with npm and NX

- test: remove tests for now

- chore(utils): release version 1.7.3-beta.0

- chore(utils): release version 1.7.3

- chore(node): release version 0.14.4-beta.0

- chore(node): release version 0.14.4

- chore(nextjs-mf): release version 6.4.1-beta.4

- fix: remove debugging runtime variable

- chore(nextjs-mf): release version 6.4.1-beta.5
- automaticAsyncBoundary option has been removed

- fix: exclude specific pages from page map automatically

- refactor: conslidate codebase

- fix: improve hot reload share recovery

- refactor: remove server jsonp template

- chore: remove dead code from runtime modules

- fix: clean up jsonp getCustomJsonpCode

getting chunk loading global from compiler output options

- feat: adding cleanInitArrays runtime helper

- chore: remove share scope hoist and module hoisting system

- chore: cleanup code

- chore: remove dead code from add module runtime plugin

likely can remove whole plugin in future

- chore: remove logs from delegate modules

- chore: remove old utils

- fix: add warning on auto page stitch

- fix: remove commented out code from InvertedContainerPlugin.ts

- chore: improve logging to see if its local load or remote load

- chore: clean up old custom promises factories

- fix: remove container proxy code

- fix: remove container proxy code
- automaticAsyncBoundary option has been removed

- fix: exclude specific pages from page map automatically

- refactor: conslidate codebase

- fix: improve hot reload share recovery

- refactor: remove server jsonp template

- chore: remove dead code from runtime modules

- fix: clean up jsonp getCustomJsonpCode

getting chunk loading global from compiler output options

- feat: adding cleanInitArrays runtime helper

- chore: remove share scope hoist and module hoisting system

- chore: cleanup code

- chore: remove dead code from add module runtime plugin

likely can remove whole plugin in future

- chore: remove logs from delegate modules

- chore: remove old utils

- fix: add warning on auto page stitch

- fix: remove commented out code from InvertedContainerPlugin.ts

- chore: improve logging to see if its local load or remote load

- chore: clean up old custom promises factories

- fix: remove container proxy code

- fix: remove container proxy code

- chore: fix project.json

- debugging

- fix: resolve backmerge issues with build

- Merge branch 'kill_child_compilers' into fix_backmerge_issues

# Conflicts:

# package-lock.json

# package.json

# packages/nextjs-mf/src/plugins/NextFederationPlugin/index.ts

# packages/nextjs-mf/src/plugins/container/InvertedContainerPlugin.ts

# packages/nextjs-mf/src/plugins/container/InvertedContainerRuntimeModule.ts

- feat: enable eager sharing

- refactor: improve module hooks for eager loading and search

- refactor: cleanup custom jsonp and make es5

- refactor: cleanup inverted container code

- refactor: cleanup inverted container code
- automaticAsyncBoundary option has been removed

- fix: exclude specific pages from page map automatically

- refactor: conslidate codebase

- fix: improve hot reload share recovery

- refactor: remove server jsonp template

- chore: remove dead code from runtime modules

- fix: clean up jsonp getCustomJsonpCode

getting chunk loading global from compiler output options

- feat: adding cleanInitArrays runtime helper

- chore: remove share scope hoist and module hoisting system

- chore: cleanup code

- chore: remove dead code from add module runtime plugin

likely can remove whole plugin in future

- chore: remove logs from delegate modules

- chore: remove old utils

- fix: add warning on auto page stitch

- fix: remove commented out code from InvertedContainerPlugin.ts

- chore: improve logging to see if its local load or remote load

- chore: clean up old custom promises factories

- fix: remove container proxy code

- fix: remove container proxy code

- fix: resolve backmerge issues with build

- Merge branch 'kill_child_compilers' into fix_backmerge_issues

# Conflicts:

# package-lock.json

# package.json

# packages/nextjs-mf/src/plugins/NextFederationPlugin/index.ts

# packages/nextjs-mf/src/plugins/container/InvertedContainerPlugin.ts

# packages/nextjs-mf/src/plugins/container/InvertedContainerRuntimeModule.ts

- feat: enable eager sharing

- refactor: improve module hooks for eager loading and search

- refactor: cleanup custom jsonp and make es5

- refactor: cleanup inverted container code

- refactor: cleanup inverted container code

- ci: fix install step with npm and NX

- test: remove tests for now

- chore(utils): release version 1.7.3-beta.0

- chore(utils): release version 1.7.3

- chore(node): release version 0.14.4-beta.0

- chore(node): release version 0.14.4

- chore(nextjs-mf): release version 6.4.1-beta.4

- fix: remove debugging runtime variable

- chore(nextjs-mf): release version 6.4.1-beta.5
- Previously, we used to "rekey" all shared packages used in a host in order to prevent eager consumption issues. However, this caused unforeseen issues when trying to share a singleton package, as the package would end up being bundled multiple times per page.

As a result, we have had to stop rekeying shared modules in userland and only do so on internal Next packages themselves.

If you need to dangerously share a package using the old method, you can do so by using the following code:

                 const shared = {
                   fakeLodash: {
                     import: "lodash",
                     shareKey: "lodash",
                   }
                 }

Please note that this method is now considered dangerous and should be used with caution.

- update build release

- update build release
- **typescript:** Reimplemented the whole plugin from round-up to enhance performance, prevent excessive recompilation and other issues.

Some key changes to the plugin includes:

- Downloading remote types before compilation starts.
- Caching remote types for better performance.
- Ability to provide Plugin options.

Please go through plugin `readme.md` file to understand what's changed and how to use the plugin.

# [1.0.0-canary.3](https://github.com/module-federation/core/compare/sdk-1.0.0-canary.2...sdk-1.0.0-canary.3) (2023-11-21)

### Bug Fixes

- update publish config ([b5e04ff](https://github.com/module-federation/core/commit/b5e04ffff7003b73f3a65a28a792ef389035214d))

# [1.0.0-canary.2](https://github.com/module-federation/core/compare/sdk-1.0.0-canary.1...sdk-1.0.0-canary.2) (2023-11-21)

### Features

- **sdk:** Federation SDK Package ([7b09ec1](https://github.com/module-federation/core/commit/7b09ec1e16e7d6e3746c4ef3f0257812b4704015))

# 1.0.0-canary.1 (2023-11-21)

### Bug Fixes

- cannot convert undefined object ([#406](https://github.com/module-federation/core/issues/406)) ([f049bc9](https://github.com/module-federation/core/commit/f049bc93c987f0ba918ecb345d1b3ee824715672))
- deps ([#855](https://github.com/module-federation/core/issues/855)) ([51fd134](https://github.com/module-federation/core/commit/51fd134b6ffe501ac2a69df9ce8025f77900edd1))
- **deps:** update dependency @swc/helpers to ~0.4.0 ([#348](https://github.com/module-federation/core/issues/348)) ([36ee624](https://github.com/module-federation/core/commit/36ee624d4c939ffb9884b776c44887686bfef846))
- **deps:** update dependency antd to v4.24.10 ([#849](https://github.com/module-federation/core/issues/849)) ([6daf946](https://github.com/module-federation/core/commit/6daf946f63632cd0a1734e83b83cce06dae2862c))
- **deps:** update dependency antd to v4.24.11 ([#1004](https://github.com/module-federation/core/issues/1004)) ([e372fc1](https://github.com/module-federation/core/commit/e372fc15dddec483f63714802e7aa91ef7dca916))
- **deps:** update dependency antd to v4.24.11 ([#1029](https://github.com/module-federation/core/issues/1029)) ([f9e64c0](https://github.com/module-federation/core/commit/f9e64c04aa1e5802fdc0cdc8f07f2ee728c3ff1c))
- **deps:** update dependency antd to v4.24.12 ([#1074](https://github.com/module-federation/core/issues/1074)) ([46c25e0](https://github.com/module-federation/core/commit/46c25e0a873ada88d2888a4e995bfa7133c01953))
- **deps:** update dependency antd to v4.24.14 ([#1309](https://github.com/module-federation/core/issues/1309)) ([d0a2314](https://github.com/module-federation/core/commit/d0a231470e37dbad85a11df1f12695657ba3b984))
- **deps:** update dependency antd to v4.24.7 ([#426](https://github.com/module-federation/core/issues/426)) ([fbd3faa](https://github.com/module-federation/core/commit/fbd3faa961032d22e86d12e86ce3f751d8f962e6))
- **deps:** update dependency antd to v4.24.8 ([#586](https://github.com/module-federation/core/issues/586)) ([5099896](https://github.com/module-federation/core/commit/509989632bbdccd4b0945a04b43fa9dfb73bb476))
- **deps:** update dependency antd to v4.24.9 ([#765](https://github.com/module-federation/core/issues/765)) ([eabe2ec](https://github.com/module-federation/core/commit/eabe2ec55c61123c26b0c94503973621a1efaa7b))
- **deps:** update dependency antd to v4.24.9 ([#779](https://github.com/module-federation/core/issues/779)) ([7b6de1b](https://github.com/module-federation/core/commit/7b6de1b4e17e3ad97e6910e870e68fcd505e25d3))
- **deps:** update dependency axios to v1 ([#534](https://github.com/module-federation/core/issues/534)) ([ae5b885](https://github.com/module-federation/core/commit/ae5b8858825546376551a775be3a31748e9adeef))
- **deps:** update dependency axios to v1.3.5 ([#736](https://github.com/module-federation/core/issues/736)) ([ad9a463](https://github.com/module-federation/core/commit/ad9a463ea26af133fc145404e3351a5c04d5077f))
- **deps:** update dependency axios to v1.3.6 ([#762](https://github.com/module-federation/core/issues/762)) ([b72d2c7](https://github.com/module-federation/core/commit/b72d2c7b536b6c08ef663e1a13db7c996b84753e))
- **deps:** update dependency axios to v1.4.0 ([#821](https://github.com/module-federation/core/issues/821)) ([c5e1546](https://github.com/module-federation/core/commit/c5e154697e83ee457a17dafaaea67b6f7239ac92))
- **deps:** update dependency axios to v1.5.0 ([#1275](https://github.com/module-federation/core/issues/1275)) ([f163df1](https://github.com/module-federation/core/commit/f163df1073740bf4218bb35ba57cea5dc409fe43))
- **deps:** update dependency axios to v1.5.1 ([ae9a06a](https://github.com/module-federation/core/commit/ae9a06a0cc35fad27a0b493a25370b92617c39fb))
- **deps:** update dependency core-js to v3.29.1 ([#643](https://github.com/module-federation/core/issues/643)) ([cf4dada](https://github.com/module-federation/core/commit/cf4dada8c62074e52f972ae3aceace7fde360b5a))
- **deps:** update dependency core-js to v3.30.1 ([#754](https://github.com/module-federation/core/issues/754)) ([252549a](https://github.com/module-federation/core/commit/252549af57b0288aba43eecb120effa502748375))
- **deps:** update dependency core-js to v3.31.0 ([#1048](https://github.com/module-federation/core/issues/1048)) ([96a99f2](https://github.com/module-federation/core/commit/96a99f2f531b165f14aa36c73eef0691abe3f12c))
- **deps:** update dependency core-js to v3.32.2 ([18d2746](https://github.com/module-federation/core/commit/18d2746763f38fe295a14df3f1bcd4218fade5b8))
- **deps:** update dependency core-js to v3.33.0 ([30894ca](https://github.com/module-federation/core/commit/30894cafbe5dea4350dc7c633548038d7ec5f8a8))
- **deps:** update dependency fast-glob to v3.3.0 ([#1078](https://github.com/module-federation/core/issues/1078)) ([14bb0b5](https://github.com/module-federation/core/commit/14bb0b5e7ca6a72190fa9d9df817b57586221b66))
- **deps:** update dependency fast-glob to v3.3.1 ([#1197](https://github.com/module-federation/core/issues/1197)) ([5743543](https://github.com/module-federation/core/commit/57435430bd0912e3bf370ce08b46f610b12d00e3))
- **deps:** update dependency js-cookie to v3.0.4 ([#773](https://github.com/module-federation/core/issues/773)) ([f26af6d](https://github.com/module-federation/core/commit/f26af6db494726a2728b9dd1d0b1e677177c1bf0))
- **deps:** update dependency js-cookie to v3.0.5 ([#1005](https://github.com/module-federation/core/issues/1005)) ([345da70](https://github.com/module-federation/core/commit/345da70b4ec46d955d64e8e7efc13daa24b73f0a))
- **deps:** update dependency react-router-dom to v6.10.0 ([#755](https://github.com/module-federation/core/issues/755)) ([bd22cbe](https://github.com/module-federation/core/commit/bd22cbee9be6dd3b301fbcb2b464b0c697d65689))
- **deps:** update dependency react-router-dom to v6.11.0 ([#830](https://github.com/module-federation/core/issues/830)) ([d9366bf](https://github.com/module-federation/core/commit/d9366bf58f255918c97784960f99a828c3e665e0))
- **deps:** update dependency react-router-dom to v6.11.1 ([#846](https://github.com/module-federation/core/issues/846)) ([299cb0d](https://github.com/module-federation/core/commit/299cb0d0351f1a9cb7c03279eb6a62deb4a3f2d6))
- **deps:** update dependency react-router-dom to v6.11.2 ([#889](https://github.com/module-federation/core/issues/889)) ([a191608](https://github.com/module-federation/core/commit/a19160805ce7da8cad4642f6f8e08762acb74947))
- **deps:** update dependency react-router-dom to v6.14.0 ([#1049](https://github.com/module-federation/core/issues/1049)) ([ada4160](https://github.com/module-federation/core/commit/ada416019bbbf589a5a39094b5f608db39a456b2))
- **deps:** update dependency react-router-dom to v6.14.1 ([#1081](https://github.com/module-federation/core/issues/1081)) ([8515c31](https://github.com/module-federation/core/commit/8515c314ae2d6159c25fc0fcdc992b24c1fa1a93))
- **deps:** update dependency react-router-dom to v6.15.0 ([#1276](https://github.com/module-federation/core/issues/1276)) ([850e2fa](https://github.com/module-federation/core/commit/850e2fac60f49b456aef3b5df9827fc3ac5a6006))
- **deps:** update dependency react-router-dom to v6.16.0 ([0618339](https://github.com/module-federation/core/commit/061833912f7e5748011cd60ed679a68c1b659f77))
- **deps:** update dependency react-router-dom to v6.8.0 ([#428](https://github.com/module-federation/core/issues/428)) ([274e713](https://github.com/module-federation/core/commit/274e713104de49485380e2af700afdd63ae50da5))
- **deps:** update dependency react-router-dom to v6.9.0 ([#663](https://github.com/module-federation/core/issues/663)) ([1a934f5](https://github.com/module-federation/core/commit/1a934f55afc40e0efa686dbb2082d426d07b9d32))
- **deps:** update dependency tsup to v7 ([#1042](https://github.com/module-federation/core/issues/1042)) ([f319c8a](https://github.com/module-federation/core/commit/f319c8a8d876e547eeadd59e5bde30dcc367edaf))
- **deps:** update dependency typedoc to ^0.25.0 ([#1277](https://github.com/module-federation/core/issues/1277)) ([8d6a72e](https://github.com/module-federation/core/commit/8d6a72e18a57b69b2f63802621e8b4b479554fed))
- **deps:** update dependency typedoc to v0.25.1 ([#1304](https://github.com/module-federation/core/issues/1304)) ([abf84fe](https://github.com/module-federation/core/commit/abf84fefd5c20b5de7c9a74d1c49235f44d36dc6))
- **deps:** update dependency typedoc to v0.25.2 ([46c6524](https://github.com/module-federation/core/commit/46c65247e187cee9e15625402c1570ac351bb1fe))
- **deps:** update dependency undici to v5.24.0 ([573e644](https://github.com/module-federation/core/commit/573e644333da6d24cb4286ce08221a1aa82415e4))
- **deps:** update dependency undici to v5.25.2 ([da3e539](https://github.com/module-federation/core/commit/da3e539a41ed23ccb5086b1dd428fbee0f8d652c))
- **deps:** update dependency undici to v5.25.4 ([1d4f91e](https://github.com/module-federation/core/commit/1d4f91ec93da4326c8a42eef28f150d5d09738bb))
- **deps:** update dependency undici to v5.26.2 [security] ([410a8b8](https://github.com/module-federation/core/commit/410a8b8bd1558dfb5119ae10941d2b3816a0d0e0))
- **deps:** update dependency unplugin to v1.5.0 ([936b3f8](https://github.com/module-federation/core/commit/936b3f8d8061fd9d481d1788fb35b88588928d14))
- **federatedtypesplugin:** modify remote url used to import remote types ([#496](https://github.com/module-federation/core/issues/496)) ([e91a68a](https://github.com/module-federation/core/commit/e91a68a96bb2c374f3a0e84eba73baeeb2913698)), closes [#495](https://github.com/module-federation/core/issues/495)
- **federation-boundary:** make custom boundary optional ([#570](https://github.com/module-federation/core/issues/570)) ([e43a387](https://github.com/module-federation/core/commit/e43a387f90587d62a78c40584ed9104328202f8e))
- Fix call undefined delegate ([#1149](https://github.com/module-federation/core/issues/1149)) ([87a5896](https://github.com/module-federation/core/commit/87a5896221a726578c3433071755fba3465824f4)), closes [#1151](https://github.com/module-federation/core/issues/1151)
- flush CSS chunks, cache bust remote entry on render ([#269](https://github.com/module-federation/core/issues/269)) ([85a216a](https://github.com/module-federation/core/commit/85a216a8fd34ae849630ff5b42bacb26c855a9ce))
- Improve logic ([#387](https://github.com/module-federation/core/issues/387)) ([0eb7f1b](https://github.com/module-federation/core/commit/0eb7f1bb77ef0a72ad26adeea1b508fbae60656f))
- native federation in readme ([710e685](https://github.com/module-federation/core/commit/710e68575cc8dfbef684c5c72637b539f7b29773))
- nx build dep sync ([38c0902](https://github.com/module-federation/core/commit/38c09025aeee8b3bb91f45721678d59ff814b8ba))
- override semantic-release-plugin-decorators ([18675de](https://github.com/module-federation/core/commit/18675defef65570d2b3bb6a9caa3fd039badee29))
- **package.json:** fix package export fields for utils ([#285](https://github.com/module-federation/core/issues/285)) ([99d6b77](https://github.com/module-federation/core/commit/99d6b779696b5dbebea9cf3c870a5caa5d9d7c6f))
- remove unused dependencies nx added to typescript package ([#690](https://github.com/module-federation/core/issues/690)) ([c87e7d7](https://github.com/module-federation/core/commit/c87e7d74226f060bbd2aff7e65df691e69f6f82a))
- resolve NX build version issues ([#578](https://github.com/module-federation/core/issues/578)) ([84d3dde](https://github.com/module-federation/core/commit/84d3dde0d3eff37e14c759456f7a56690c776f27))
- safely build url to download type files ([#694](https://github.com/module-federation/core/issues/694)) ([ee5429d](https://github.com/module-federation/core/commit/ee5429dea3469ff1bf020f84d88e96caf1075d07))
- set peer dependencies ([#341](https://github.com/module-federation/core/issues/341)) ([fec9608](https://github.com/module-federation/core/commit/fec960813a4e3859a5fb24863bb55e463a2fdfa3))
- support dynamic import of esm modules ([#296](https://github.com/module-federation/core/issues/296)) ([cf28356](https://github.com/module-federation/core/commit/cf28356728354e1f63c0d588035dd115398f8641))
- switch to @goestav/nx-semantic-release ([63a3350](https://github.com/module-federation/core/commit/63a3350a6a1a12235e3c9f1e7c724d54f0476356))
- **typescript:** use node-fetch to download TS types ([#565](https://github.com/module-federation/core/issues/565)) ([f668b1f](https://github.com/module-federation/core/commit/f668b1fa11f05ff5d15e6581c27b5da9ad454ed2))
- Utilities - Remove module side effect ([#488](https://github.com/module-federation/core/issues/488)) ([3554de7](https://github.com/module-federation/core/commit/3554de7912eaf7b379a6a863677c4b01da0ccf2c)), closes [#487](https://github.com/module-federation/core/issues/487) [#500](https://github.com/module-federation/core/issues/500) [#496](https://github.com/module-federation/core/issues/496) [#495](https://github.com/module-federation/core/issues/495) [#492](https://github.com/module-federation/core/issues/492) [#455](https://github.com/module-federation/core/issues/455) [#491](https://github.com/module-federation/core/issues/491) [#496](https://github.com/module-federation/core/issues/496) [#495](https://github.com/module-federation/core/issues/495)

### Features

- Automatic Async boundary loader ([#330](https://github.com/module-federation/core/issues/330)) ([7e3c08c](https://github.com/module-federation/core/commit/7e3c08cf7835c0407bdce7ed6865b864153074a4))
- add automic page-map generation ([#101](https://github.com/module-federation/core/issues/101)) ([87b61a2](https://github.com/module-federation/core/commit/87b61a281d4b8f9eeb65251bc1d8675e2e2b4366)), closes [#102](https://github.com/module-federation/core/issues/102)
- add bundler runtime ([ce42e15](https://github.com/module-federation/core/commit/ce42e15b7329ca9c7ba32d0a1ec7afbf47400e6e))
- add runtime & sdk ([6b115e5](https://github.com/module-federation/core/commit/6b115e54cf8f70c77c50e97c8cc9991acae4f3b3))
- add runtimeexample ([d93fd24](https://github.com/module-federation/core/commit/d93fd2468223a11644f7298afc126fc434f5d706))
- add storybook addon that supports Module Federation remote containers ([#598](https://github.com/module-federation/core/issues/598)) ([7547b02](https://github.com/module-federation/core/commit/7547b02937fdef2831060d6a7bfd337d2cc3355c))
- Allow Container Utils to work Server Side ([#723](https://github.com/module-federation/core/issues/723)) ([232ba24](https://github.com/module-federation/core/commit/232ba24072f19bd32d1f745d4edf1518e548df50))
- change module sharing strategy ([#469](https://github.com/module-federation/core/issues/469)) ([5fecf86](https://github.com/module-federation/core/commit/5fecf867f34b20e2c7cea3909a1f306d46d92bf3))
- core package for module federation ([#1093](https://github.com/module-federation/core/issues/1093)) ([d460400](https://github.com/module-federation/core/commit/d46040053e9b627321b5fe8e05556c5bb727c238)), closes [#851](https://github.com/module-federation/core/issues/851) [#864](https://github.com/module-federation/core/issues/864) [#835](https://github.com/module-federation/core/issues/835) [#851](https://github.com/module-federation/core/issues/851) [#864](https://github.com/module-federation/core/issues/864) [#871](https://github.com/module-federation/core/issues/871) [#851](https://github.com/module-federation/core/issues/851) [#864](https://github.com/module-federation/core/issues/864) [#872](https://github.com/module-federation/core/issues/872) [#875](https://github.com/module-federation/core/issues/875) [#884](https://github.com/module-federation/core/issues/884) [#887](https://github.com/module-federation/core/issues/887) [#893](https://github.com/module-federation/core/issues/893) [#885](https://github.com/module-federation/core/issues/885) [#899](https://github.com/module-federation/core/issues/899) [#904](https://github.com/module-federation/core/issues/904) [#932](https://github.com/module-federation/core/issues/932) [#936](https://github.com/module-federation/core/issues/936) [#959](https://github.com/module-federation/core/issues/959) [#960](https://github.com/module-federation/core/issues/960) [#969](https://github.com/module-federation/core/issues/969) [#971](https://github.com/module-federation/core/issues/971) [#1234](https://github.com/module-federation/core/issues/1234) [#1235](https://github.com/module-federation/core/issues/1235)
- Delegate Modules ([#509](https://github.com/module-federation/core/issues/509)) ([1a085e7](https://github.com/module-federation/core/commit/1a085e7e03ca0afd5c64389b4b169f3db3382f6b))
- **docs:** add i18n support ([#608](https://github.com/module-federation/core/issues/608)) ([ce3d4b6](https://github.com/module-federation/core/commit/ce3d4b607b75746d8db7d096b8db932922dcb11a))
- **docs:** initial docs ui ([#869](https://github.com/module-federation/core/issues/869)) ([7b1252e](https://github.com/module-federation/core/commit/7b1252eeef1627e0aa59df70ed9c918b8328ed20))
- Dynamic Filesystem ([#1274](https://github.com/module-federation/core/issues/1274)) ([2bec98a](https://github.com/module-federation/core/commit/2bec98a2472b44898a7f14ec6868a2368cfb6d82))
- federated types for Typescript based projects ([#245](https://github.com/module-federation/core/issues/245)) ([4a5e282](https://github.com/module-federation/core/commit/4a5e2824400cc843fa0c0504936a68c6c9f33946)), closes [#244](https://github.com/module-federation/core/issues/244)
- fork module federation ([0ad7430](https://github.com/module-federation/core/commit/0ad7430f6170458a47144be392133b7b2fa1ade0))
- improved async init ([ae3a450](https://github.com/module-federation/core/commit/ae3a4503ff9de86492b13029d6334b281ddd9493))
- Medusa Support in NextFederationPlugin ([#609](https://github.com/module-federation/core/issues/609)) ([0bbba38](https://github.com/module-federation/core/commit/0bbba384c45b7d149b7a6be2dfbe9851b541b528)), closes [#606](https://github.com/module-federation/core/issues/606)
- Move Repo to NX ([#154](https://github.com/module-federation/core/issues/154)) ([d2a4dfa](https://github.com/module-federation/core/commit/d2a4dfac7fcdaa2b6a21e3d2973808d01649da61)), closes [#199](https://github.com/module-federation/core/issues/199) [#205](https://github.com/module-federation/core/issues/205) [#144](https://github.com/module-federation/core/issues/144) [#212](https://github.com/module-federation/core/issues/212)
- native self forming node federation ([#1291](https://github.com/module-federation/core/issues/1291)) ([1dd5ed1](https://github.com/module-federation/core/commit/1dd5ed17c981e036336925e807203e94b58c36d6))
- native-federation-typescript plugin ([#692](https://github.com/module-federation/core/issues/692)) ([b41c5aa](https://github.com/module-federation/core/commit/b41c5aacfeda0fada5b426086658235edfd86cdd))
- new actions, remove gpt integration ([370229e](https://github.com/module-federation/core/commit/370229e02cc352fcfaeaa0f3cf1f9f2d4966d1bb))
- Next Federation 7 ([#726](https://github.com/module-federation/core/issues/726)) ([d50ca1e](https://github.com/module-federation/core/commit/d50ca1e4636c4e0a402190f6e9c3f69ed9ec8eac)), closes [#851](https://github.com/module-federation/core/issues/851) [#864](https://github.com/module-federation/core/issues/864) [#835](https://github.com/module-federation/core/issues/835) [#851](https://github.com/module-federation/core/issues/851) [#864](https://github.com/module-federation/core/issues/864) [#871](https://github.com/module-federation/core/issues/871) [#851](https://github.com/module-federation/core/issues/851) [#864](https://github.com/module-federation/core/issues/864) [#872](https://github.com/module-federation/core/issues/872) [#875](https://github.com/module-federation/core/issues/875) [#884](https://github.com/module-federation/core/issues/884) [#887](https://github.com/module-federation/core/issues/887) [#893](https://github.com/module-federation/core/issues/893) [#885](https://github.com/module-federation/core/issues/885) [#899](https://github.com/module-federation/core/issues/899) [#904](https://github.com/module-federation/core/issues/904) [#932](https://github.com/module-federation/core/issues/932) [#936](https://github.com/module-federation/core/issues/936) [#959](https://github.com/module-federation/core/issues/959) [#960](https://github.com/module-federation/core/issues/960) [#969](https://github.com/module-federation/core/issues/969) [#971](https://github.com/module-federation/core/issues/971) [#974](https://github.com/module-federation/core/issues/974) [#984](https://github.com/module-federation/core/issues/984) [#986](https://github.com/module-federation/core/issues/986) [#1015](https://github.com/module-federation/core/issues/1015) [#1086](https://github.com/module-federation/core/issues/1086) [#1084](https://github.com/module-federation/core/issues/1084)
- **node:** add flag to control logging ([eebab83](https://github.com/module-federation/core/commit/eebab83762a08d82393f04ed03c0af026356653a))
- **node:** node federation demo/testing apps added ([27d545d](https://github.com/module-federation/core/commit/27d545d99095da7134c392dbcd9fb135a170f6ef))
- Remove MF plugin from Typescript plugin ([#607](https://github.com/module-federation/core/issues/607)) ([94e9149](https://github.com/module-federation/core/commit/94e9149c4be12cc3e2627da7d7a9e11289cab894)), closes [#608](https://github.com/module-federation/core/issues/608) [#608](https://github.com/module-federation/core/issues/608)
- **runtime:** Adding runtime package ([8391e9c](https://github.com/module-federation/core/commit/8391e9cef597ab94e38ac6c9b79a0616c716d400))
- setup docs ([#549](https://github.com/module-federation/core/issues/549)) ([b139d92](https://github.com/module-federation/core/commit/b139d92032226102bb594695865979921d941944))
- test command ([3ade629](https://github.com/module-federation/core/commit/3ade629488f4ea1549314b82b41caef9a046da9f))
- **typedoc-parsetr:** merged main ([cf6e65a](https://github.com/module-federation/core/commit/cf6e65a4aa895d7c2dba8fdbd8ec22ec7bd8f514))
- **typedoc-parsetr:** merged main ([2ff0d5a](https://github.com/module-federation/core/commit/2ff0d5a075df3f241742cc7e516cd0378e8e1b3e))
- **typedoc-parsetr:** python script implementation ([0a533cb](https://github.com/module-federation/core/commit/0a533cb60e0c3ca269ab45df740c1367be175e80))
- **typescript:** excessive recompilation prevention ([#306](https://github.com/module-federation/core/issues/306)) ([6e1967f](https://github.com/module-federation/core/commit/6e1967f019afb25dfbcfe83627b08ae8b1fe97b2))
- **typescript:** support vue typescript compiler ([#542](https://github.com/module-federation/core/issues/542)) ([cde5952](https://github.com/module-federation/core/commit/cde5952c42ec19f87c5bc4dddb8d8be6f97c1c55)), closes [#502](https://github.com/module-federation/core/issues/502)
- update the `next` peer dep in nextjs-mf ([#221](https://github.com/module-federation/core/issues/221)) ([d9b1677](https://github.com/module-federation/core/commit/d9b16776b1c4ed61e6c0e0414ed452d7312c1806))
- **website:** initial version of module federation website ([#751](https://github.com/module-federation/core/issues/751)) ([9b4ec04](https://github.com/module-federation/core/commit/9b4ec048652f0d2237e9401912ead7c5bbe060c4))

### Reverts

- Revert "chore: upgrade nx" (#1064) ([3eadaf6](https://github.com/module-federation/core/commit/3eadaf6f2d8ecc64b45c8e10dbc93f18293f45d5)), closes [#1064](https://github.com/module-federation/core/issues/1064)

### BREAKING CHANGES

- automaticAsyncBoundary option has been removed

- fix: exclude specific pages from page map automatically

- refactor: conslidate codebase

- fix: improve hot reload share recovery

- refactor: remove server jsonp template

- chore: remove dead code from runtime modules

- fix: clean up jsonp getCustomJsonpCode

getting chunk loading global from compiler output options

- feat: adding cleanInitArrays runtime helper

- chore: remove share scope hoist and module hoisting system

- chore: cleanup code

- chore: remove dead code from add module runtime plugin

likely can remove whole plugin in future

- chore: remove logs from delegate modules

- chore: remove old utils

- fix: add warning on auto page stitch

- fix: remove commented out code from InvertedContainerPlugin.ts

- chore: improve logging to see if its local load or remote load

- chore: clean up old custom promises factories

- fix: remove container proxy code

- fix: remove container proxy code
- automaticAsyncBoundary option has been removed

- fix: exclude specific pages from page map automatically

- refactor: conslidate codebase

- fix: improve hot reload share recovery

- refactor: remove server jsonp template

- chore: remove dead code from runtime modules

- fix: clean up jsonp getCustomJsonpCode

getting chunk loading global from compiler output options

- feat: adding cleanInitArrays runtime helper

- chore: remove share scope hoist and module hoisting system

- chore: cleanup code

- chore: remove dead code from add module runtime plugin

likely can remove whole plugin in future

- chore: remove logs from delegate modules

- chore: remove old utils

- fix: add warning on auto page stitch

- fix: remove commented out code from InvertedContainerPlugin.ts

- chore: improve logging to see if its local load or remote load

- chore: clean up old custom promises factories

- fix: remove container proxy code

- fix: remove container proxy code

- chore: fix project.json

- debugging

- fix: resolve backmerge issues with build

- Merge branch 'kill_child_compilers' into fix_backmerge_issues

# Conflicts:

# package-lock.json

# package.json

# packages/nextjs-mf/src/plugins/NextFederationPlugin/index.ts

# packages/nextjs-mf/src/plugins/container/InvertedContainerPlugin.ts

# packages/nextjs-mf/src/plugins/container/InvertedContainerRuntimeModule.ts

- feat: enable eager sharing

- refactor: improve module hooks for eager loading and search

- refactor: cleanup custom jsonp and make es5

- refactor: cleanup inverted container code

- refactor: cleanup inverted container code
- automaticAsyncBoundary option has been removed

- fix: exclude specific pages from page map automatically

- refactor: conslidate codebase

- fix: improve hot reload share recovery

- refactor: remove server jsonp template

- chore: remove dead code from runtime modules

- fix: clean up jsonp getCustomJsonpCode

getting chunk loading global from compiler output options

- feat: adding cleanInitArrays runtime helper

- chore: remove share scope hoist and module hoisting system

- chore: cleanup code

- chore: remove dead code from add module runtime plugin

likely can remove whole plugin in future

- chore: remove logs from delegate modules

- chore: remove old utils

- fix: add warning on auto page stitch

- fix: remove commented out code from InvertedContainerPlugin.ts

- chore: improve logging to see if its local load or remote load

- chore: clean up old custom promises factories

- fix: remove container proxy code

- fix: remove container proxy code

- fix: resolve backmerge issues with build

- Merge branch 'kill_child_compilers' into fix_backmerge_issues

# Conflicts:

# package-lock.json

# package.json

# packages/nextjs-mf/src/plugins/NextFederationPlugin/index.ts

# packages/nextjs-mf/src/plugins/container/InvertedContainerPlugin.ts

# packages/nextjs-mf/src/plugins/container/InvertedContainerRuntimeModule.ts

- feat: enable eager sharing

- refactor: improve module hooks for eager loading and search

- refactor: cleanup custom jsonp and make es5

- refactor: cleanup inverted container code

- refactor: cleanup inverted container code

- ci: fix install step with npm and NX

- test: remove tests for now

- chore(utils): release version 1.7.3-beta.0

- chore(utils): release version 1.7.3

- chore(node): release version 0.14.4-beta.0

- chore(node): release version 0.14.4

- chore(nextjs-mf): release version 6.4.1-beta.4

- fix: remove debugging runtime variable

- chore(nextjs-mf): release version 6.4.1-beta.5
- automaticAsyncBoundary option has been removed

- fix: exclude specific pages from page map automatically

- refactor: conslidate codebase

- fix: improve hot reload share recovery

- refactor: remove server jsonp template

- chore: remove dead code from runtime modules

- fix: clean up jsonp getCustomJsonpCode

getting chunk loading global from compiler output options

- feat: adding cleanInitArrays runtime helper

- chore: remove share scope hoist and module hoisting system

- chore: cleanup code

- chore: remove dead code from add module runtime plugin

likely can remove whole plugin in future

- chore: remove logs from delegate modules

- chore: remove old utils

- fix: add warning on auto page stitch

- fix: remove commented out code from InvertedContainerPlugin.ts

- chore: improve logging to see if its local load or remote load

- chore: clean up old custom promises factories

- fix: remove container proxy code

- fix: remove container proxy code
- automaticAsyncBoundary option has been removed

- fix: exclude specific pages from page map automatically

- refactor: conslidate codebase

- fix: improve hot reload share recovery

- refactor: remove server jsonp template

- chore: remove dead code from runtime modules

- fix: clean up jsonp getCustomJsonpCode

getting chunk loading global from compiler output options

- feat: adding cleanInitArrays runtime helper

- chore: remove share scope hoist and module hoisting system

- chore: cleanup code

- chore: remove dead code from add module runtime plugin

likely can remove whole plugin in future

- chore: remove logs from delegate modules

- chore: remove old utils

- fix: add warning on auto page stitch

- fix: remove commented out code from InvertedContainerPlugin.ts

- chore: improve logging to see if its local load or remote load

- chore: clean up old custom promises factories

- fix: remove container proxy code

- fix: remove container proxy code

- chore: fix project.json

- debugging

- fix: resolve backmerge issues with build

- Merge branch 'kill_child_compilers' into fix_backmerge_issues

# Conflicts:

# package-lock.json

# package.json

# packages/nextjs-mf/src/plugins/NextFederationPlugin/index.ts

# packages/nextjs-mf/src/plugins/container/InvertedContainerPlugin.ts

# packages/nextjs-mf/src/plugins/container/InvertedContainerRuntimeModule.ts

- feat: enable eager sharing

- refactor: improve module hooks for eager loading and search

- refactor: cleanup custom jsonp and make es5

- refactor: cleanup inverted container code

- refactor: cleanup inverted container code
- automaticAsyncBoundary option has been removed

- fix: exclude specific pages from page map automatically

- refactor: conslidate codebase

- fix: improve hot reload share recovery

- refactor: remove server jsonp template

- chore: remove dead code from runtime modules

- fix: clean up jsonp getCustomJsonpCode

getting chunk loading global from compiler output options

- feat: adding cleanInitArrays runtime helper

- chore: remove share scope hoist and module hoisting system

- chore: cleanup code

- chore: remove dead code from add module runtime plugin

likely can remove whole plugin in future

- chore: remove logs from delegate modules

- chore: remove old utils

- fix: add warning on auto page stitch

- fix: remove commented out code from InvertedContainerPlugin.ts

- chore: improve logging to see if its local load or remote load

- chore: clean up old custom promises factories

- fix: remove container proxy code

- fix: remove container proxy code

- fix: resolve backmerge issues with build

- Merge branch 'kill_child_compilers' into fix_backmerge_issues

# Conflicts:

# package-lock.json

# package.json

# packages/nextjs-mf/src/plugins/NextFederationPlugin/index.ts

# packages/nextjs-mf/src/plugins/container/InvertedContainerPlugin.ts

# packages/nextjs-mf/src/plugins/container/InvertedContainerRuntimeModule.ts

- feat: enable eager sharing

- refactor: improve module hooks for eager loading and search

- refactor: cleanup custom jsonp and make es5

- refactor: cleanup inverted container code

- refactor: cleanup inverted container code

- ci: fix install step with npm and NX

- test: remove tests for now

- chore(utils): release version 1.7.3-beta.0

- chore(utils): release version 1.7.3

- chore(node): release version 0.14.4-beta.0

- chore(node): release version 0.14.4

- chore(nextjs-mf): release version 6.4.1-beta.4

- fix: remove debugging runtime variable

- chore(nextjs-mf): release version 6.4.1-beta.5
- Previously, we used to "rekey" all shared packages used in a host in order to prevent eager consumption issues. However, this caused unforeseen issues when trying to share a singleton package, as the package would end up being bundled multiple times per page.

As a result, we have had to stop rekeying shared modules in userland and only do so on internal Next packages themselves.

If you need to dangerously share a package using the old method, you can do so by using the following code:

                 const shared = {
                   fakeLodash: {
                     import: "lodash",
                     shareKey: "lodash",
                   }
                 }

Please note that this method is now considered dangerous and should be used with caution.

- update build release

- update build release
- **typescript:** Reimplemented the whole plugin from round-up to enhance performance, prevent excessive recompilation and other issues.

Some key changes to the plugin includes:

- Downloading remote types before compilation starts.
- Caching remote types for better performance.
- Ability to provide Plugin options.

Please go through plugin `readme.md` file to understand what's changed and how to use the plugin.

# @module-federation/sdk
