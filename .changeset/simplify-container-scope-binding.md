---
'@module-federation/webpack-bundler-runtime': patch
---

Share container scope-binding logic across scalar, array, and additional share scopes to reduce runtime overhead while preserving scope identity, initialization order, and readiness behavior.
