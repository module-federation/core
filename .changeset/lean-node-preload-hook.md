---
'@module-federation/runtime-core': patch
---

Keep the full runtime's Node preload hook empty without retaining browser asset generation. Explicit kernel platforms keep their own preload behavior.
