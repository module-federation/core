---
'@module-federation/runtime-core': major
'@module-federation/runtime': major
'@module-federation/webpack-bundler-runtime': major
'@module-federation/runtime-tools': patch
'@module-federation/enhanced': major
'@module-federation/rspack': major
'@module-federation/sdk': major
'@module-federation/node': major
'@module-federation/managers': major
---

The composed federation runtime is the default. `ModuleFederationPlugin` generates an ESM bootstrap that imports the selected runtime parts, and `experiments.composedRuntime` is removed. Known full-runtime configurations keep their fallback: an external runtime (`experiments.externalRuntime`, `provideExternalRuntime`), a runtime package in `externals` or in a user `resolve.alias`, or Rspack without `experiments.VirtualModulesPlugin`. The plugins no longer emit capability defines for these bootstraps. A warning names the fallback reason and any `disable*` options that cannot prune it; an explicit external-runtime request without disable options stays silent.

Removed:

- Emission of `FEDERATION_OPTIMIZE_NO_SHARED`, `FEDERATION_OPTIMIZE_NO_REMOTE`, `FEDERATION_OPTIMIZE_NO_SNAPSHOT_PLUGIN`, `FEDERATION_HAS_EXPOSES`, and `FEDERATION_BUILD_IDENTIFIER` from Enhanced and Rspack. The public runtime-core root temporarily retains the three deprecated `FEDERATION_OPTIMIZE_*` readers for integrations such as Vite that still emit them. Generated compositions ignore them. `FEDERATION_HAS_EXPOSES` and `FEDERATION_BUILD_IDENTIFIER` readers are removed. Use `experiments.optimization.disable*` with a composed build, or import the capabilities you need from `@module-federation/runtime/compose` when bundling the runtime yourself.
- `resolveRspackRuntimeAlias` from `@module-federation/rspack/plugin`. The wrapper no longer aliases `@module-federation/runtime$`, so the helper has no use.

The legacy `@module-federation/webpack-bundler-runtime` root keeps its named `runtime` export and the complete runtime namespace on the default federation object, including `loadScriptNode`. The `@module-federation/runtime-tools/webpack-bundler-runtime` default export preserves that same object shape and its declaration type for ESM and CommonJS consumers. These compatibility roots remain separate from `webpack-bundler-runtime/compose`, whose `runtime` property contains only the `init` shim required by older supported Rspack native runtimes. The shim initializes the selected composition without importing the full runtime. Application code can use `@module-federation/runtime/instance` to access an initialized composition without importing the full constructor.

Node loading prefers `instance.platform.loadScriptNode`. For older initialized instances without a platform, both the runtime plugin and generated chunk loader retain the fallback to `federation.runtime.loadScriptNode`. An explicit platform without a Node loader still reports the missing-loader error; the compatibility fallback does not override the platform's policy. Restoring this fallback does not itself require a major change. `@module-federation/node` remains part of the major release because its compiler wrappers inherit Enhanced's default-composition and build-validation changes.

`@module-federation/rspack` now needs `@rspack/core` 1.5 or newer, the first release with `experiments.VirtualModulesPlugin`. The wrapper still falls back to the full runtime, with a warning, when the plugin is missing.

The build now fails when a runtime package cannot be resolved, resolves under another name, or lacks a required ESM subpath, including `runtime/bundler`. The diagnostic names the package and missing export, and asks for aligned runtime packages that provide the composition contract. Compatibility is verified from the actual exports and their resolution, without assuming a future introduction version or accepting every later major. `ENV_TARGET`, `FEDERATION_ALLOW_NEW_FUNCTION`, and `FEDERATION_DEBUG` are unchanged.

Composition and platform selection are immutable per instance. Reinitializing an existing name/version with incompatible capabilities fails before changing its options. Explicit compiler owners must agree on the family, platform, and external-runtime policy. Final graph validation rejects operations requiring disabled capabilities, foreign package owners, mixed module formats, absolute runtime externals, and duplicate bootstraps.

Structural module exclusion applies to ESM composition entries, not CommonJS compatibility roots. Omitting the snapshot capability removes its automatic plugins; remote loading still owns a snapshot service. The esbuild container can consume a composed runtime, but does not yet generate its own selective bootstrap.
