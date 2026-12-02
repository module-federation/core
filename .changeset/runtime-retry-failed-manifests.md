---
'@module-federation/runtime-core': patch
---

Allow later remote loads to retry failed manifest requests, validation, and snapshot hooks. Reject unsuccessful HTTP responses even when their bodies contain JSON, and release rejected attempts only while they own the shared manifest cache entry. Discard parsed manifests with unusable snapshot metadata while preserving successful manifests and plugin fallbacks.
