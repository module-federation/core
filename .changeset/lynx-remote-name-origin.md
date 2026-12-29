---
'@module-federation/lynx': patch
---

Capture each evaluated Lynx entry's bundle and requested origin so paired main-thread preparation, custom library names, and overlapping entry loads keep their own chunk owner. Store exact-name registration records instead of generated alias and metadata keys, retain legacy string registry reads, and roll back failed loads only while they still own their registration without restoring failed predecessors.

Resolve a string-named CommonJS container and its asynchronous startup result, and attach the paired-entry declaration to that container. Reject library name shapes and export projections that cannot identify a complete container in the bundle manifest.

Wait for paired main-thread startup using cloneable completion records, including on native transports that do not await returned Promises. Cancel timed-out preparations, clear status polling, and prevent a late completion from changing a retried load's ownership.
