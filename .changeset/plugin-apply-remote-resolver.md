---
'@module-federation/runtime-core': patch
---

Allow a plugin to return a `beforeRegisterRemote` resolver from `apply()` when snapshots are disabled. If initialization fails, remove the new plugins so their listeners cannot affect later registrations.
