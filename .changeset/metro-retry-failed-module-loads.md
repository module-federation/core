---
'@module-federation/metro': patch
---

Allow failed remote and asynchronous shared module loads to be retried while preserving existing imported placeholders and deduplicating concurrent attempts. Keep a successfully loaded synchronous shared provider when an older asynchronous lookup fails or completes later.
