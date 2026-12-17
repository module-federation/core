---
'@module-federation/enhanced': patch
---

Write the composed bootstrap where Webpack resolves inputs so a clean dev server build works with in-memory asset output. Reuse newly generated composed runtime bootstraps on the next filesystem cache build by marking their content-addressed file paths immutable. Changed composition plans still generate new entries and rebuild.
