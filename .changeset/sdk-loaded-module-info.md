---
'@module-federation/sdk': minor
---

- feat(sdk): add `getLoadedGlobalModuleInfo`, `mergeGlobalModuleInfo`, `parseModuleInfoKey`, and `isVersionedModuleKey` for extracting and merging loaded instance snapshots from `__FEDERATION__` without modifying `runtime-core`
- refactor(sdk): remove `@module-federation/sdk/deployment` (deployment store, HTTP discovery handler/client, route matching/skeletons) while retaining pure `GlobalModuleInfo` projection helpers (`projectModuleInfoEntry`, `projectGlobalModuleInfo`, `sliceGlobalModuleInfo`, `findModuleInfoKey`, `extractStaticPublicPath`) at the root entry
