---
'@module-federation/runtime-core': patch
---

Clear rejected shared-provider loading promises so later calls can retry. Preserve concurrent request deduplication, newer in-flight loads, and factories that have already loaded successfully, including tree-shaken providers and fallback registrations across share scopes.
