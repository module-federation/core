---
'@module-federation/runtime-core': patch
---

Use anonymous CORS for explicit JavaScript preloads of ES module remotes so the browser can reuse them for dynamic imports. Keep the existing preload mode for batches with classic entries.
