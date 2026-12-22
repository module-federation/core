---
'@module-federation/third-party-dts-extractor': patch
---

Fix the ES module build of `ThirdPartyExtractor` silently finding no third-party types. `inferPkgDir`, `collectPkgs` and `copyDts` now resolve installed packages from `context`, matching the CommonJS build.
