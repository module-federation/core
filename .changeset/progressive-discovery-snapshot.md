---
'@module-federation/sdk': minor
'@module-federation/runtime-core': patch
'@module-federation/bridge-react': patch
---

feat(sdk,runtime-core): add slim snapshot projection primitives, progressive discovery phases, and runtime-core slim snapshot compatibility

- Add pure snapshot projection helpers in `@module-federation/sdk` (`projectModuleInfoEntry`, `projectGlobalModuleInfo`, `projectDeploymentSnapshot`, `matchDeploymentRoute`, `toRouteSkeleton`, `extractStaticPublicPath`) with configurable `assetsMode: 'sync' | 'all' | 'none'` and `includeShared`, preserving transitive `remotesInfo` and Service App / SSR protocol fields while preferring static `publicPath` over `getPublicPath`.
- Upgrade `createDeploymentClient` and `createDiscoveryHandler` to support progressive discovery phases (`initial`, `completion`, `route`, `eager`), `sid`-bound immutable CDN caching (`Cache-Control: public, max-age=31536000, immutable`), HTTP 409 `MF_DEPLOYMENT_SNAPSHOT_EXPIRED` responses on drift, and add `createHttpDeploymentClient` with `fetch(..., { priority, signal })`.
- Harden `getResourceUrl`, `getRemoteEntryInfoFromSnapshot`, `generatePreloadAssets`, `SnapshotHandler`, and `collectSSRAssetDescriptors` for slim snapshots (absolute `remoteEntry` without `publicPath`, omitted `remoteEntryType` defaulting to `'global'`, omitted `shared`, and `sync`-only or empty `assets`).
