---
'@module-federation/webpack-bundler-runtime': patch
---

Keep the full runtime's static method table and initialize through the runtime installed on the owning federation. Older plugins can still disable handlers through build flags. The disabled methods keep their keys with undefined values, as in 2.9.3.
