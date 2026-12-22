---
'@module-federation/treeshake-frontend': patch
---

Resolve the bundled UI assets when `createTreeshakeFrontendAdapter()` is imported as native ESM without `distDir`, instead of throwing `__dirname is not defined`.
