---
'@module-federation/runtime-core': patch
---

Keep remote entries evaluated by a custom platform with an `entryCacheKey` out of the cache slot that older runtimes read, so a 2.9.3 host no longer receives a custom evaluator's container. Built-in web and node evaluations are still shared with older runtimes. The public `helpers.utils.preloadAssets` now loads remote entries for instances created by an older runtime, as the public `getRemoteEntry` already does.
