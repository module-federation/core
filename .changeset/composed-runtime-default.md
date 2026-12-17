---
'@module-federation/runtime-core': minor
'@module-federation/runtime': minor
'@module-federation/webpack-bundler-runtime': minor
'@module-federation/runtime-tools': patch
'@module-federation/enhanced': minor
'@module-federation/rspack': minor
'@module-federation/sdk': minor
'@module-federation/node': minor
'@module-federation/managers': minor
---

Webpack and Rspack now compose the runtime by default. Set `experiments.composedRuntime: false` to keep the full bootstrap. Public package roots keep the full runtime API for CommonJS and ESM consumers.

With an older runtime family, the plugins warn and use the full bootstrap. Align the runtime packages if a partial upgrade leaves required composition exports missing. Runtime aliases, external providers and Rspack versions without virtual modules also use the full bootstrap.

The generated runtime exposes initialization and instance methods. Integrations that read constructors directly from `__webpack_require__.federation.runtime` should use the full bootstrap. Use the same option when sharing an existing instance that lacks capability metadata.

Keep a bundle's selected instance when another host replaces a remote with the same name. An explicit global reset still clears the selection.

When the plugin selects the ESM runtime, CommonJS calls to `@module-federation/runtime/instance` and `@module-federation/node/utils` use that same runtime. Standalone CommonJS builds keep their CommonJS entry points.
