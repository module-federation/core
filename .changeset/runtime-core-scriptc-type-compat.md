---
'@module-federation/runtime-core': patch
---

Fix scriptc/TS preflight incompatibilities in runtime hooks inheritance and SharedHandler.setShared optional fields.

`AsyncHook`, `SyncWaterfallHook`, and `AsyncWaterfallHook` now extend a shared `HookBase` instead of `SyncHook`, so the hooks on a runtime instance are no longer `instanceof SyncHook` unless they are sync hooks. Code that classified hooks that way should check for the methods it calls instead.
