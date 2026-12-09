---
'@module-federation/sdk': patch
'@module-federation/runtime-core': patch
'@module-federation/bridge-react': patch
---

refactor(sdk,runtime-core,bridge-react): harden progressive discovery contracts, stateless HTTP child discovery, slim SSR assets, and internal deduplication

- Align `matchDeploymentRoute` and `stripBasename` with React Router default matching (case-insensitive segments and optional `:param?` / `seg?` segments).
- Enable stateless multi-layer child discovery between `createHttpDeploymentClient` and `createDiscoveryHandler` via `consumerChain`, and omit raw `fixedChildren` / `bundledChildren` snapshots from `createDeploymentClient.lifecycle.dehydrate()`.
- Decouple `sliceGlobalModuleInfo` from field projection so `projection: false` (`projectModuleInfo: false`) preserves raw entry fields; add TS overloads for eager/completion `getApplications` and `projectDeploymentSnapshot` results; export `findModuleInfoKey` (with bare-key version check), `isSnapshotExpiredError`, and widened `toRouteSkeleton`.
- Extract shared transactional SID ledger in `client.ts`; harden `runtime-core` and `bridge-react` `collectSSRAssetDescriptors` for slim snapshots without `publicPath`, absolute `remoteEntry`, and omitted `modules`/`globalName`.
