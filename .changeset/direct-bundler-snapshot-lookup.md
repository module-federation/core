---
"@module-federation/webpack-bundler-runtime": patch
---

Import the snapshot lookup directly from runtime-core so full-runtime consumers do not retain unused runtime helper collections. Preserve the existing runtime initialization and shared-entry loading behavior.
