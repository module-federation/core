---
'@module-federation/manifest': patch
---

Keep an expose's own chunks in the Webpack manifest when a named split chunk holds both a shared fallback and a dependency of the expose.
