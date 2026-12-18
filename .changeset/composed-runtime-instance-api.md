---
'@module-federation/runtime': minor
'@module-federation/runtime-core': patch
---

Add `@module-federation/runtime/instance` to access the initialized runtime and call its APIs without importing the full runtime constructor. The existing runtime root forwards to the same implementation and keeps its public types.
