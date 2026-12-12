---
'@module-federation/runtime-core': patch
---

Keep in-flight loads isolated from a replacement registration's module cache, including when the same remote configuration object is reused. Superseded callers share one module and initialize it once. When a superseded load's entry settles, the runtime clears the global container it installed, so the replacement loads its own container.
