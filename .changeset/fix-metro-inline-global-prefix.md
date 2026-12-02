---
'@module-federation/metro': patch
---

fix(metro): give each bundle its own global prefix. The Babel plugin replaces reads of the global `__METRO_GLOBAL_PREFIX__` with the bundle's own name, while preserving real local bindings and allowing Expo's ambient TypeScript declaration. That global is set by the last entry bundle to run, so after a remote's entry ran, the host loaded its own split bundles through the remote's loader, from the remote's origin.
