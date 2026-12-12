---
'@module-federation/rspack': patch
---

Recognize native Rspack bootstraps that select public ESM runtime entries while preserving older CommonJS bootstrap paths, the selected runtime package owner, and explicit user aliases. Keep composed runtime initialization and the public instance API on the same instance.
