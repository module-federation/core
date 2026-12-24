---
'@module-federation/runtime-core': patch
---

Keep custom capability validation at the kernel boundary so the full runtime can omit unused validation code. Invalid factories and handler results still fail before subsequent services or initialization plugins run.
