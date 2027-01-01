---
'@module-federation/runtime-core': patch
---

Skip dependency snapshot traversal when `depsRemote` is false, including automatic preloads during `loadRemote()`.
