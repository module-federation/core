---
'@module-federation/lynx': patch
'@module-federation/webpack-bundler-runtime': patch
---

Load native background-only Lynx containers without preparing a nonexistent main-thread section. Split containers still prepare their declared pair before resolving.

Keep already installed shares and remotes out of the list of pending chunk promises.
