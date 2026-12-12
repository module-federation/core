---
'@module-federation/runtime-core': patch
---

Match any version for shared `requiredVersion` ranges that reduce to `>=0.0.0`, such as `>=0.0.0`, `>=0`, and `>=0.x`, instead of never matching.
