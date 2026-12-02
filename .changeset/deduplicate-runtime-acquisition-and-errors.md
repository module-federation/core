---
'@module-federation/runtime-core': patch
'@module-federation/webpack-bundler-runtime': patch
---

Reduce runtime bundle size by sharing the asynchronous share-acquisition tail and using the existing error-code dependency for bundler diagnostics. Preserve share callback ordering, error behavior, and the previously published deep error-helper imports in both module formats.
