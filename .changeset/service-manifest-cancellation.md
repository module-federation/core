---
'@module-federation/runtime-core': patch
'@module-federation/bridge-react': patch
---

Cancel manifest I/O only after the last cancellable subscriber leaves and no ordinary load is waiting. Preserve the shared fetch options when a manifest fetch hook falls back to the default fetch, and propagate Service proxy cancellation to snapshot discovery.
