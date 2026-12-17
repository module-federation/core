---
'@module-federation/sdk': patch
---

Default discovery `sid` drift handling to returning and adopting the latest snapshot instead of rejecting with HTTP 409 / `DeploymentSnapshotExpiredError`:

- Add `sidDriftPolicy?: 'latest' | 'reject'` (default `'latest'`) to `createDiscoveryHandler` and export `SidDriftPolicy`. On `sid` mismatch in both root and nested `consumer` discovery, return HTTP 200 with the latest snapshot and `Cache-Control: no-store`; only emit `immutableCacheControl` on `GET` requests whose URL `sid` matches `result.sid`. Retain HTTP 409 when `sidDriftPolicy: 'reject'` is configured.
- Add `strictSid?: boolean` (default `false`) to `createDeploymentClient` and `createHttpDeploymentClient`. When `false`, stage and advance the local `sidLedger` to the latest `result.sid` instead of throwing `DeploymentSnapshotExpiredError`.
