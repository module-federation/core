---
'@module-federation/rspack': patch
---

Support dynamic share-scope initialization when composing a Rspack build without static federation imports. Keep the full bootstrap and public runtime APIs on the same instance, and preserve build IDs during full bootstrap initialization, including fallback to older runtimes.
