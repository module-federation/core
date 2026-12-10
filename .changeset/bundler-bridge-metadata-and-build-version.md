---
'@module-federation/manifest': minor
'@module-federation/enhanced': minor
'@module-federation/rspack': minor
'@module-federation/rsbuild-plugin': patch
'@module-federation/modern-js-v3': patch
---

Add opt-in Bridge & Service manifest metadata analysis, multi-compiler `buildVersion` coordination, and WebWorker/Node runtime improvements:

- Add opt-in `manifest.collectBridgeMetadata` in `@module-federation/manifest` using `acorn` (with SWC fallback for raw TS/JSX) to publish `render: 'bridge'` and validate Service App `servicePath`/`serviceBaseUrl` across Webpack and Rspack module graphs, including array exposes and `export *` barrels with cycle protection.
- Coordinate compilation-scoped `buildVersion` across dual-target browser/Node builds while ignoring untracked sibling compilations in `MultiStats`, and emit document-local `mf:hmr-check` hints in `@module-federation/rspack` development builds.
- Expose runtime helpers through `@module-federation/enhanced/runtime`, support `experiments.optimization.target: 'webworker'` across `@module-federation/rspack` and `@module-federation/enhanced`, and emit configured public paths for Node federation runtimes in `@module-federation/rsbuild-plugin` and `@module-federation/modern-js-v3`.
