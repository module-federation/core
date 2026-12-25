---
'@module-federation/webpack-bundler-runtime': patch
---

Reuse the exports resolved by the first eager consume run, so later requires of a shared module do not call `loadShareSync` again.
