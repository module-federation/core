---
'@module-federation/runtime-core': patch
---

When a host force-registers a remote, pending callers keep their original module and initialize it once. The replacement loads its own entry even when the original manifest started preloading it or the host reused the same configuration object. A late script from the old registration no longer displaces the active container for other hosts.

Browser preloads keep their default script attributes when a plugin returns a Node-only URL override.
