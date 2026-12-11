---
'@module-federation/runtime-core': patch
---

Allow a later remote load to retry a failed manifest request. A manifest error observer can await a retry after a parse or validation failure. If a remote is registered again while its manifest is loading, future callers use the replacement snapshot even when the original request finishes last. A retry after a snapshot hook failure reuses a manifest that already produced a valid snapshot.
