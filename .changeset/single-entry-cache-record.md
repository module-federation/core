---
'@module-federation/runtime-core': patch
---

Keep evaluator identity and load ownership in one weak cache record, reducing bookkeeping without changing entry deduplication, retries, or removal.
