---
'@module-federation/webpack-bundler-runtime': patch
---

Advertise shared identity support from the share-scope adapter so native runtimes can initialize layered providers without composing the consumes adapter. Preserve the existing flag on the full runtime.
