# Regression review at the affected boundary

Use this procedure for bug fixes and for changes to async state, caches, identity, compatibility, removals, or tests. Choose the rows relevant to the change. The goal is a small set of tests that would catch the defect and protect existing consumers, not a large matrix with redundant assertions.

## Trace ownership before editing

Write down the public operation, the invariant it promises, and the state that can affect its result. Follow each value from producer to every reader and to removal or replacement. For async work, identify what owns the result across each `await` or callback.

- Distinguish request, registration, instance, compilation, and process lifetimes. A name, URL, version, or reused options object is not automatically a registration identity.
- Include module caches, pending promises, manifests/snapshots, global containers, shared records, generated identifiers, and plugin discovery when they participate. Removing an item from one cache may also remove the only path that knew how to clean up another.
- Check both publication and deletion. A retired operation must not publish into its replacement or delete the replacement's state. An empty slot does not prove that an old operation still owns it.
- Preserve deduplication and retry behavior for the owning lifetime. Changing when a promise is created or when the loader is invoked can change which mutable runtime instance it captures.
- Distinguish a missing acquisition, a failed acquisition, and partial publication. Retry can be valid before publication yet unsafe after immutable exports or retained namespaces have become visible. Preserve the established policy outside the intended fix.
- When identities are merged or normalized, decide which producer owns each field. Test conflicting values and both arrival orders; equal fixtures hide precedence bugs.
- Prefer the existing owner and bounded lifetime. A new map needs a reason, an owner, and cleanup; clearing all caches is not a substitute for determining ownership.

## Select observable cases

| Change                             | Cases to consider                                                                                                                                                                   | Assert through the consumer                                                                                                                     |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Async replacement or removal       | Old-first and new-first completion; pending and already-loaded state; a second replacement; reused options object; same and different entry/global identifiers where applicable     | Existing callers receive the result promised for their lifetime; later loads receive the current registration; retired cleanup cannot remove it |
| Retry or error hooks               | Failure then success; concurrent waiters; retry awaited inside the error observer; replacement during that observer; synchronous throw and rejected promise when both are supported | The operation settles with the promised value/error; retry makes progress; stale fallback cannot become current                                 |
| Sharing or provider selection      | Loaded and unloaded providers; singleton and non-singleton where touched; conflicting versions/scopes; concurrent consumption; local fallback                                       | Export/provider identity, single initialization when promised, expected warning/error, and share-scope state other containers consume           |
| Compiler or resolver compatibility | Minimum supported version, both sides of the changed API boundary, current supported version; caller-owned and hoisted installations; relevant CJS/ESM entries                      | A real consumer resolves the intended package/compiler and executes valid emitted code with the expected exports/assets                         |
| Wrapper or shared helper           | Every caller with different path/origin/platform semantics; downstream plugin discovery and option access; before/after application if relevant                                     | Each consumer still discovers the plugin, resolves the resource, and produces the expected artifact or startup result                           |
| Removal or migration               | Remaining imports/exports, types/schemas, build entries, peer/lockfile metadata, docs/navigation, hosted CI and local runner; retained consumers                                    | Removed behavior is absent and surviving integrations still build or execute; local and hosted entrypoints invoke the intended tests            |
| Test rewrite                       | Each old semantic assertion, realistic conflicting fixtures, expected errors, unexpected errors, isolation/cleanup                                                                  | The new test fails when the behavior breaks and survives a harmless implementation refactor                                                     |

Use deferred promises, explicit barriers, or controllable transport fixtures to choose an async ordering. A timeout can bound a deadlock test, but sleeping and hoping for the right interleaving is not a regression case. Do not leave process-wide globals or arguments changed across an `await` when another test can observe them; isolate the operation and restore state in `finally`.

## Keep the failing boundary real

Mock external transport or a surrounding service when useful, but keep the path responsible for the defect in the test. If the defect concerns global entry reuse, a hook returning a ready-made container bypasses the loader. If it concerns compiler identity, a mock compiler bypasses real hook/class checks. If it concerns package exports, importing source through a workspace alias bypasses the published entry.

Expected results must be independent of the implementation under test. Do not compute the expected output with the same helper that produces the actual output. A call count is useful when it expresses a contract such as one provider initialization; combine it with the value observed by the caller. A source-string or private-field assertion may supplement, but cannot replace, proof that the public operation works.

For generated or packaged code, inspect the test's import target and build it first. Use the existing compiler/consumer fixtures and package scripts before creating another harness. Exercise `require`/`import`, declaration entrypoints, strict peer installation, or a packed package only when the changed contract calls for it. A monorepo build can hide a consumer's missing export, dependency, or compiler-copy mismatch.

Derive supported versions from package peers/engines, exports, build configuration, and existing compatibility runners. The development Node version is not automatically the consumer minimum. For webpack, inspect the existing `test:webpack-legacy` runner and its minimum-peer alias rather than replacing it with a test against the development dependency alone.

## Demonstrate sensitivity to the defect

1. Add the smallest test that expresses the invariant with distinguishable inputs and explicit ordering.
2. Run it against the relevant pre-fix implementation or temporarily undo the behavior change in an isolated checkout. Confirm the assertion fails for the intended reason. A failing setup, an unrelated build error, or an undiscovered case proves nothing about the bug. For a new feature, show that the assertion distinguishes the new behavior from its absence.
3. Run the fixed version and the nearby compatibility/control cases. Restore any temporary mutation before final validation.
4. If replacing tests, map their semantic coverage before deleting them. Keep the diagnostic reason and context even when exact text is no longer asserted. A test-only PR must not silently narrow the supported behavior it checks.
5. Report the command and revision for each result. If baseline execution is unavailable, state that limitation; do not present an inferred failure as a measured result.

This is targeted validation, not a requirement to add a mutation-testing framework or rerun the whole monorepo for every edit. Follow `AGENTS.md` for the required scope and stop when the affected contract and required gates are verified.

## Review the complete change

- Read the diff against its actual base, including any stack parent. Confirm public claims against exports, schemas, defaults, and emitted artifacts in that resulting tree. Later PRs cannot supply an undeclared dependency for the current PR's release note.
- Compare a suspected defect with the base before calling it a regression. Trace the producer and all callers before recommending a guard, fallback, removal, or stricter error.
- Check the published entry, not just the source module. Compatibility can depend on compiler instance identity, plugin names/options, resolver context, peer ranges, or module format even when a TypeScript signature stays unchanged.
- For deletions, use tracked-file searches such as `git ls-files` plus targeted `rg --hidden` searches. Default ignore rules can hide agent guides and generated-entry references. Classify intentional historical mentions instead of deleting every matching word.
- After rebases, merges, or parallel edits, review the integrated tree and rerun affected checks. Resolve conflicts by preserving the intended contracts, not by taking the newer side. Keep commands and CI results tied to their actual head; green status on a parent or earlier head does not validate later edits.
- Keep findings within their evidence: introduced regression, incomplete fix, pre-existing issue, or unverified risk. Do not turn an unverified automated comment into a release blocker or claim that an author's fix caused the original bug.

## Examples from this repository

These are review lessons from particular revisions, not claims that the current PR heads still contain the defects.

- [#5392](https://github.com/module-federation/core/pull/5392): keeping a retired load out of `moduleCache` also affected global-container cleanup, registration identity, and deduplication. Repeated replacement and real-loader tests exposed behavior a container-returning hook did not exercise.
- [#5393](https://github.com/module-federation/core/pull/5393): retrying from an awaited error observer required tracing the promise dependency cycle. The first fix restored an old pending load into an empty slot, overlooking that re-registration had legitimately removed its ownership.
- [#5388](https://github.com/module-federation/core/pull/5388): replaced private-slot and fixture-self-check assertions with consumer behavior. Its semver control needed a value that could actually distinguish the wrong range interpretation; diagnostic cleanup also had to retain the `invalid JSON` reason.
- [#5386](https://github.com/module-federation/core/pull/5386): coalescing provider/consumer identities required an explicit authority for version metadata. Permuting equal provider and consumer versions could not expose the wrong winner.
- [#5336](https://github.com/module-federation/core/pull/5336) and [#5387](https://github.com/module-federation/core/pull/5387): a resolver change needed production callers as well as the dev server; a wrapper using the active compiler also had to remain discoverable by other plugins.
- [#5247](https://github.com/module-federation/core/pull/5247): webpack compatibility needed caller-owned resolution, built SDK fixtures, real emitted ESM behavior, and legacy-version coverage. A workspace-local resolver result was not sufficient evidence for installed consumers.
