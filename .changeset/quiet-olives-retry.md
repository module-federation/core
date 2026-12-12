---
'@module-federation/runtime-core': patch
---

Let an `errorLoadRemote` observer await a retry of the same remote after a manifest parse or network error. Before, the observer and the failing load waited on each other.
