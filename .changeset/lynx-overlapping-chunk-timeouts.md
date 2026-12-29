---
'@module-federation/lynx': patch
---

Clear a lazy chunk's timeout when an overlapping bundle installs it, so completed loads do not retain timers while redundant requests remain pending. When a bundle that carries several chunks fails to load its shared dependencies, reject only the requested chunk and let overlapping loads finish from their own bundles.
