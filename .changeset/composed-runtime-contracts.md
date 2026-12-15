---
'@module-federation/runtime-core': patch
'@module-federation/runtime': patch
---

Validate immutable runtime compositions before reusing an instance, require the snapshot operations used by remote loading, and isolate evaluated entry caches across incompatible platforms and plugin evaluation hooks. Equivalent platforms without custom evaluation hooks retain cross-host deduplication. Changes to load-entry, script, fetch, or entry-recovery hooks select a new host-scoped evaluator without replacing initialized containers; retries and remote replacement clean up the actual entry pipelines.

Capture evaluation and recovery hooks for in-flight entries so later plugin changes cannot alter a pending load or its recovery. Built-in loaders isolate scripts that publish to the same global name. Legacy preloads remain shared. The cache no longer holds discarded hosts through the loaded entry’s metadata.

The last successful `init` selects the default instance. A host without snapshot support rejects manifest remotes before changing its configuration unless a resolver handles them. Disabled handlers accept hook registration and report unsupported operations.

Public `init()` rejects new remotes or shared dependencies that a reused composition cannot handle. A name-only lookup still reuses the instance. With custom evaluation hooks, concurrent hosts can fetch and evaluate the same entry separately.
