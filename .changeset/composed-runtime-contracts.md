---
'@module-federation/runtime-core': patch
'@module-federation/runtime': patch
---

Validate immutable runtime compositions before reusing an instance, require the snapshot operations used by remote loading, and isolate evaluated entry caches across incompatible platforms and plugin evaluation hooks. Equivalent platforms without custom evaluation hooks retain cross-host deduplication. Changes to load-entry, script, fetch, or entry-recovery hooks select a new host-scoped evaluator without replacing initialized containers; retries and remote replacement clean up the actual entry pipelines.

Capture evaluation and recovery hooks for in-flight entries so later plugin changes cannot alter a pending load or its recovery. Built-in loaders preserve existing global-container reuse; applications requiring separate script evaluation still need distinct entry global names or a custom loader that supplies its own container.
