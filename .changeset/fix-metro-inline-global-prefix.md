---
'@module-federation/metro': patch
---

fix(metro): give each bundle its own global prefix. The Babel plugin replaces reads of `__METRO_GLOBAL_PREFIX__` with the bundle's own name. That global is set by the last entry bundle to run, so after a remote's entry ran, the host loaded its own split bundles through the remote's loader, from the remote's origin.
