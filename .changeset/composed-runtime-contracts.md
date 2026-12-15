---
'@module-federation/runtime-core': patch
'@module-federation/runtime': patch
'@module-federation/sdk': patch
---

Validate immutable runtime compositions before reusing an instance, require the snapshot operations used by remote loading, and isolate evaluated entry caches across incompatible platforms and plugin evaluation hooks. Equivalent platforms without custom evaluation hooks retain cross-host deduplication. Changes to load-entry, script, fetch, or entry-recovery hooks select a new host-scoped evaluator without replacing initialized containers; retries and remote replacement clean up the actual entry pipelines.

Capture evaluation and recovery hooks for in-flight entries so later plugin changes cannot alter a pending load or its recovery. Built-in loaders isolate scripts that publish to the same global name. Legacy preloads remain shared. The cache no longer holds discarded hosts through the loaded entry’s metadata.

A forced remote replacement can load while an earlier request is pending. Each caller receives its own exports. A late script cannot displace the replacement. Registration hooks may resolve manifest URLs before validation. Invalid manifests and alias conflicts leave the existing remote batch intact.

Public `init` preserves the bundle default when reusing a different instance. Explicit `compose.init` selects the last successfully initialized instance. Legacy builds with sharing disabled still ignore `registerShared`. Explicit compositions without sharing report an error for nonempty registrations.

Public `init()` rejects new remotes or shared dependencies that a reused composition cannot handle. A name-only lookup still reuses the instance. With custom evaluation hooks, concurrent hosts can fetch and evaluate the same entry separately.

The SDK shares script and link timeout and cleanup handling. Concurrent evaluations can request a separate script element with `createScript({ url, reuse: false })`. Existing callers continue to reuse matching scripts.
