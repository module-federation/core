---
'@module-federation/runtime-core': patch
---

Make shared singleton and non-singleton version selection order-independent, and continue checking subsequent share scopes when an earlier scope has no satisfying non-singleton match.
