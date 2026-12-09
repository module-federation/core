---
'@module-federation/bridge-react': patch
---

refactor(bridge-react): isolate fallback-owned Service failures, fix root expose and cache/resource edge cases, shrink SSR bootstrap, and streamline tests

- Isolate SSR failures for `<ReactRemote fallback={...} />` instances (via `data-mf-bridge-fallback`) and client-side `receiveBridgeService` mounts to component error boundaries without triggering full-page `?csr=1` reloads; subscribe to `session.done` in `RemoteAppWrapper` for post-`ready` progressive failures while preserving existing global recovery and HTTP 409 behavior when no fallback is provided.
- Clear failed owned stylesheet entries on zero-user release in `bootstrap.ts` so component retries can reload the same CSS href.
- Fix root expose `'.'` validation in `validateServiceClient` and `loadServiceClient` (`runtime.loadRemote(client.name)` without trailing slash), sort dependencies with a compact 16-char hex `mf_service_view`, allow optional `modules` on slim dependency snapshots, release `loadServiceClient` scopes when `selected.factory()` throws, release `createAbortableBranch` reader locks on upstream Flight errors, and partition `createBridgeServiceHandler` cache keys by server-selected `buildVersion`.
- Pre-minify the SSR inline bootstrap source in `vite.config.ts` (20.2 KB -> 9.8 KB raw inline HTML), deduplicate pull-stream queues / teardown / host piece writing, disconnect idle `MutationObserver`s, remove unused stream wrappers (`hostPieces`, `htmlFrames`, `readFrames`, `byteStream`, `sliceFlightBytes`, `identity.server.ts`), and consolidate stream/service specs with shared test harness.
