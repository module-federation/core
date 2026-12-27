---
'@module-federation/rstest': patch
---

Keep the federation bundler runtime bundled when Rstest resolves it by its absolute path in `node_modules`. In the Node environment this request was externalized, which made the federation entry async and left static remote imports unresolved.
