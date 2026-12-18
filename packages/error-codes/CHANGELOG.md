# @module-federation/error-codes

## 2.9.7

## 2.9.6

## 2.9.5

## 2.9.4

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

## 2.8.0

## 2.7.0

## 2.6.0

## 2.5.1

## 2.5.0

### Minor Changes

- 41281f4: Add an opt-in observability plugin, a Chrome-extension-safe observability plugin entry with an independent name and fixed browser scope, a direct runtime plugin API with instance-bound component loaded marks, explicit temporary React `onMFRemoteLoaded` callback injection for matched remotes, opt-in start console traces for `loadRemote` and `loadShare`, a local collector mode for AI-assisted browser debugging, a Node-specific export for file reports, a build-specific export for build summaries and build error reports, remote and shared lifecycle hooks, console trace hints, safe browser/Node report outputs, configurable error stack capture with explicit console raw-stack opt-ins, shared/eager loading evidence gated to stable runtime `2.5.0+` for Chrome-extension compatibility, final loading outcome summaries for Module Federation loading reports including resolved shared dependencies, deterministic fact reports for runtime and build failures, no-op return handling for observer hooks, detailed remote match/init/expose/factory phase events with phase durations, compact phase summaries, cache/fallback markers, loaded-before evidence from existing federation instances when a remote load fails, length-limited business component metadata, clipped moduleInfo evidence with preserved deployment locator fields for snapshot-dependent failures, normalized runtime error summaries with error codes, owner hints, retryability, and safe context, dedicated runtime error codes for invalid manifests, missing exposes, and remote container init failures, plus MF skill guidance for reading and fixing observability reports.

## 2.4.0

## 2.3.3

## 2.3.2

## 2.3.1

## 2.3.0

### Patch Changes

- f1d79b2: feat(webpack-bundler-runtime): add RUNTIME-012 error for invalid shared module getter

  When `loadShare` returns `false` and the local `getter` is not a function (e.g. `undefined`), throw a `RUNTIME-012` error with the affected `shareKey`. This typically happens when `shared.import: false` is set but no host provides the corresponding `lib`.

## 2.2.3

## 2.2.2

## 2.2.1

## 2.2.0

## 2.1.0

### Patch Changes

- 918294f: Migrate `@module-federation/error-codes` and `@module-federation/runtime` package builds from Nx Rollup executor to `tsdown`, and modernize their emitted `dist` filenames and export map targets.
- 24bf84d: feat(runtime-core): add RUNTIME-010 error code and handling for name option inconsistency

## 2.0.1

## 2.0.0

## 0.24.1

## 0.24.0

## 0.23.0

## 0.22.1

## 0.22.0

## 0.21.6

## 0.21.5

## 0.21.4

## 0.21.3

## 0.21.2

## 0.21.1

## 0.21.0

## 0.20.0

### Patch Changes

- 639a83b: use TSC instead of SWC

## 0.19.1

## 0.19.0

## 0.18.4

### Patch Changes

- 8061f8c: add sourcemaps to fix builds

## 0.18.3

## 0.18.2

## 0.18.1

## 0.18.0

## 0.17.1

### Patch Changes

- 2428be0: Enable modern TypeScript plugin for rollup packages

  Add `useLegacyTypescriptPlugin: false` to all rollup-based packages to use the official `@rollup/plugin-typescript` instead of the deprecated `rollup-plugin-typescript2`. This resolves TypeScript compilation errors during build and modernizes the build toolchain.

- a7cf276: chore: upgrade NX to 21.2.3, Storybook to 9.0.9, and TypeScript to 5.8.3
  - Upgraded NX from 21.0.3 to 21.2.3 with workspace configuration updates
  - Migrated Storybook from 8.3.5 to 9.0.9 with updated configurations and automigrations
  - Upgraded TypeScript from 5.7.3 to 5.8.3 with compatibility fixes
  - Fixed package exports and type declaration paths across all packages
  - Resolved module resolution issues and TypeScript compatibility problems
  - Updated build configurations and dependencies to support latest versions

## 0.17.0

## 0.16.0

## 0.15.0

## 0.14.3

## 0.14.2

## 0.14.1

## 0.14.0

## 0.13.1

## 0.13.0

### Patch Changes

- 38f324f: Disable live bindings on cjs builds of the runtime packages

## 0.12.0

## 0.11.4

## 0.11.3

## 0.11.2

## 0.11.1

## 0.11.0

## 0.10.0

## 0.9.1

## 0.9.0

## 0.8.12

## 0.8.11

## 0.8.10

## 0.8.9

## 0.8.8

## 0.8.7

### Patch Changes

- 336f3d8: fix(enhanced): abort process if not find expose modules
- 4fd33fb: fix: throw RUNTIME-008 Error when script resources load failed

## 0.8.6

## 0.8.5

## 0.8.4

## 0.8.3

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

## 0.7.0

### Minor Changes

- 849ef9c: fix(error-codes): esm should use .mjs ext
