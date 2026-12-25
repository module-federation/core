---
'@module-federation/sdk': minor
'@module-federation/runtime-core': minor
'@module-federation/runtime': patch
'@module-federation/runtime-tools': minor
---

Add slim snapshot projection utilities, extend runtime remote lifecycle hooks, and harden build-identified instance lookup:

- Add slim `GlobalModuleInfo` projection and service URL utilities in `@module-federation/sdk` (`projectModuleInfoEntry`, `projectGlobalModuleInfo`, `sliceGlobalModuleInfo`, `extractStaticPublicPath`, `getServiceUrl`, and `findModuleInfoKey`).
- Support `beforeLoadRemote` factory short-circuiting, pass `result` and `remoteMatchInfo` with return-value observation on `afterLoadRemote`, emit `removeRemote` during synchronous `registerRemotes(..., { force: true })` removals, support slim snapshots without `publicPath` or `shared`, and expose `helpers.share.getAllSharedVersions` across `@module-federation/runtime-core`, `@module-federation/runtime`, and `@module-federation/runtime-tools/runtime`.
- Prevent cross-host `FEDERATION_BUILD_IDENTIFIER` collisions during `init({ name })` and adopt pre-created `createInstance({ name })` instances when `init({ name })` runs for the same host.
