---
'@module-federation/rspack': minor
---

Rspack uses a virtual module for the generated federation bootstrap when the compiler supports `experiments.VirtualModulesPlugin`. The wrapper redirects the native bundler runtime import to that module and respects user aliases. The public runtime and the bootstrap share one instance.
