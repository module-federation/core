---
'@module-federation/runtime-core': patch
---

Clear failed preload entries from `__PRELOADED_ASSETS__` and `__PRELOADED_MAP__` so subsequent `preloadRemote` calls can retry, and clear `__PRELOADED_MAP__` in `resetFederationGlobalInfo`.
