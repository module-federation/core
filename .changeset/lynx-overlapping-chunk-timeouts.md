---
'@module-federation/lynx': patch
---

Clear a lazy chunk's timeout when an overlapping bundle installs it, so completed loads do not retain timers while redundant requests remain pending.
