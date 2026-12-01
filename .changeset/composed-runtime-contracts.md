---
'@module-federation/runtime-core': patch
'@module-federation/runtime': patch
---

Validate immutable runtime compositions before reusing an instance, require the snapshot operations used by remote loading, and isolate evaluated entry caches across incompatible platforms. Equivalent platforms can explicitly share an entry cache identity without changing the existing default loading and retry keys.
