---
'@module-federation/runtime-core': patch
---

Set `crossorigin="anonymous"` on the `<link rel="preload" as="script">` tags that `preloadRemote()` creates for ESM remotes. Module scripts are always fetched in cors mode, so without the attribute the browser couldn't use the preload and downloaded cross-origin files again. Classic remotes keep preloading without `crossorigin`.
