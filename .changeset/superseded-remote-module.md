---
'@module-federation/runtime-core': patch
---

Keep in-flight loads isolated from a replacement registration's module cache, including when the same remote configuration object is reused. Preserve initialization deduplication for superseded callers and retain entry cleanup information so a later forced registration can invalidate containers loaded by those callers.
