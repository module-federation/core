---
'@module-federation/runtime-core': patch
---

Clear failed `manifestLoading` entries with promise-identity checks both before awaiting `afterLoadManifest` on failure and on terminal promise rejection, preventing poisoned retry caches, stale-load eviction races, and re-entrant `afterLoadManifest` deadlocks.
