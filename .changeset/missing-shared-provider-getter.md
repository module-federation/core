---
'@module-federation/runtime-core': patch
---

Return the existing `false` miss result when an asynchronous shared-module load has no provider getter. A miss does not publish a loading promise or mark a provider loaded. Existing factories, pending acquisitions, and rejected getter promises retain their current behavior.
