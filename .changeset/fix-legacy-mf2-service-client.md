---
'@module-federation/bridge-react': patch
---

fix(bridge-react): harden `loadServiceClient` for legacy MF 2.x / Vmok v1 constructors (avoid `PluginSystem.removePlugin` crash, support non-`.json` semver snapshots, preserve original errors on release)
