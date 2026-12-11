---
'@module-federation/metro': patch
---

Load a remote module again after its load failed, instead of failing every later import with the cached error. The retry fills the module that earlier importers already hold.
