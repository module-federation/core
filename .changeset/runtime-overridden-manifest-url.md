---
'@module-federation/runtime-core': patch
---

After `registerRemotes(..., { force: true })`, fetch a remote's manifest again when a snapshot override, such as a `loadSnapshot` plugin, pointed the remote at a manifest URL other than its configured `entry`. Before, the replacement joined the previous registration's request or reused its parsed manifest, and loaded the previous remote entry.
