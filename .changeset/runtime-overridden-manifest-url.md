---
'@module-federation/runtime-core': patch
---

After `registerRemotes(..., { force: true })`, fetch a remote's manifest again when a snapshot override, such as a `loadSnapshot` plugin, pointed the remote at a manifest URL other than its configured `entry`. The same applies when the replacement is registered at that URL. Before, the replacement joined the previous registration's request or reused its parsed manifest or snapshot, and loaded the previous remote entry.
