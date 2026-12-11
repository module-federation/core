---
'@module-federation/runtime-core': patch
---

Allow manifest error observers to await a retry of the same remote without deadlocking, while preserving successful fallback caching and concurrent retry ownership.
