---
'@module-federation/node': minor
'@module-federation/webpack-bundler-runtime': minor
---

Add serialized Node SSR remote updates, batch runtime graph disposal, snapshot diffing, and bundler cache invalidation:

- Provide serialized `updateRemotes`, `removeRemote`, `destroyNodeInstance`, `collectNodeRuntimeGraph`, and batch `destroyNodeInstances` through `@module-federation/node` and `@module-federation/node/lifecycle`, traversing layered share scopes (`[LAYERED_SHARES]`), deferring chunk execution until `trackLoad` starts during active updates, and emitting single-line `DEBUG=mf:node:lifecycle` retention logs.
- Add `diffNodeGlobalModuleInfo`, `applyNodeGlobalModuleInfo`, `moduleInfoFingerprint`, `manifestFingerprint`, and `stableStringify` in `@module-federation/node/lifecycle`, including nested `remotesInfo` deployment fingerprinting and automatic pruning of superseded transitive versioned snapshots.
- Add `@module-federation/webpack-bundler-runtime/clear-cache` (`installClearCache`, `installNodeCacheRuntime`, `planRemoteCache`, `hasCompiledRemote`, `clearCache`, `clearBoundCaches`, `clearContainerCache`) for safe SSR remote, consumer, and container module eviction.
