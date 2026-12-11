---
'@module-federation/runtime-core': patch
---

Allow later remote loads to retry failed manifest parsing, validation, and snapshot hooks. Clear rejected attempts only while they own the loading cache entry, and discard parsed metadata that cannot produce a snapshot. Preserve successful manifest caching, plugin fallbacks, existing HTTP response handling, and retries started from manifest error hooks.
