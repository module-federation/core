---
'@module-federation/runtime-core': patch
---

Keep the public `Module.getEntry()` and `getRemoteEntry()` loaders compatible with older instances that have no platform or newer loader hooks. The full root supplies its existing universal evaluator without mutating the instance; explicit platforms remain authoritative and composed ESM loaders still require a platform.
