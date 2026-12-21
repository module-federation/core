---
'@module-federation/error-codes': patch
'@module-federation/sdk': patch
'@module-federation/runtime-core': patch
'@module-federation/runtime': patch
'@module-federation/webpack-bundler-runtime': patch
'@module-federation/runtime-tools': patch
'@module-federation/manifest': patch
'@module-federation/enhanced': patch
'@module-federation/rspack': patch
'@module-federation/bridge-react': patch
---

perf(runtime): unify browser ESM resolution and tree-shake Node/deployment/error-desc dead code in browser bundles

- Add `"browser"` ESM export conditions and accurate `"sideEffects"` metadata across `@module-federation/sdk`, `@module-federation/error-codes`, `@module-federation/runtime-core`, `@module-federation/runtime`, `@module-federation/webpack-bundler-runtime`, and `@module-federation/runtime-tools` to prevent CJS/ESM dual bundling in browser builds, plus dedicated `@module-federation/sdk/deployment` and `@module-federation/sdk/node` subpaths.
- Introduce `@module-federation/runtime/bundler-browser` omitting `loadScriptNode` from browser namespace imports (`webpack-bundler-runtime` and `EarlyRuntimePlugin`), while preserving `loadScriptNode` on Node/SSR targets.
- Inject `ENV_TARGET="web"` in `EarlyRuntimePlugin` child compilations and elide `errorDescMap` prose tables in `@module-federation/error-codes` when `ENV_TARGET === 'web'` and `process.env.NODE_ENV === 'production'`.
- Normalize `@rspack/core`'s CJS `@module-federation/webpack-bundler-runtime` and prefix `@module-federation/runtime` aliases to ESM in `@module-federation/rspack` on browser builds.
