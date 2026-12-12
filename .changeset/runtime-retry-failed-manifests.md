---
'@module-federation/runtime-core': patch
---

Let `loadRemote` retry a failed manifest request. An `afterLoadManifest` hook can await a retry after a parse or validation error. If a snapshot hook fails, the retry can reuse the parsed manifest. If a host registers the remote again at the same URL, later callers get the replacement snapshot even if the first request finishes last.
