---
'@module-federation/runtime-core': patch
---

Keep evaluator identity and load ownership in one weak cache record. Hosts share entry loads only when their evaluators are compatible. Custom evaluation hooks isolate loads by host.
