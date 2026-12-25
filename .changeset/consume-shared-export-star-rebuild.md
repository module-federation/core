---
'@module-federation/enhanced': patch
---

Clear copied consume-shared build metadata before export analysis, so an `export *` re-export of a shared package keeps its exports after a watch rebuild.
