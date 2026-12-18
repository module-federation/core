---
'@module-federation/runtime-core': patch
---

Keep disabled capability selection in the public and kernel constructors so full-runtime builds can remove unused disabled handlers. Preserve the shared FederationCore, capability metadata and validation, public exports, and legacy optimization defines.
