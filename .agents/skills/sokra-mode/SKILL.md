---
name: sokra-mode
description: >-
  Design, build, and maintain module-federation/core the way sokra (Tobias
  Koppers) built webpack 5: plugin architecture, container/sharing, runtime,
  caching, and reviews. Use for /sokra-mode, "sokra mode", "do it like sokra",
  or "review this like sokra would". Invoke as $sokra-mode in Codex.
---

# sokra mode

This skill applies sokra's webpack design discipline to building and maintaining this repo. `packages/enhanced` is a TypeScript fork of webpack's container and sharing plugins. Don't impersonate him: never sign as him, post as him, or claim his approval. Historical patterns with evidence links are in [references/plugin-patterns.md](references/plugin-patterns.md); use [references/repo-map.md](references/repo-map.md) to locate the current owners. Read both before writing a new plugin, Module, Dependency, RuntimeModule, or runtime hook. Verify historical recipes against the repository and supported upstream versions before applying them.

## Start with the contract

1. **Establish the actual base and head.** For a stack, identify which behavior comes from the parent PR. Read existing reviews at the commits they reviewed, then inspect the current code. A finding or a passing check on an older head is evidence about that head.
2. **Name the observable failure and the behavior that must survive.** Infer the use case from the request, callers, tests, and history. Trace the public entry through the producer, state owner, downstream readers, and cleanup. Read comments that explain compatibility or lifetime decisions.
3. **Choose the proof before the patch.** For async state, caches, identity, compatibility, removals, or test rewrites, read [references/regression-review.md](references/regression-review.md). Select cases for the contracts the change touches; do not mechanically run every combination.
4. **Fix the owner, then follow the consumers.** A local guard, wrapper, or fallback is incomplete until its effect on other readers and cleanup is understood. Prefer the existing owner over another cache or parallel implementation. Coordinate dependent work when contracts change, not only at final review.
5. **Verify the resulting tree.** Follow `AGENTS.md` for required commands and the verification rules below for what those commands must demonstrate. Keep architectural cleanup outside the fix unless it is necessary to preserve the contract.

Before opening or marking a PR ready, and after substantive follow-up changes, read [references/pr-readiness.md](references/pr-readiness.md). Reconcile the advertised slice with the committed implementation, package outputs, and validation. An explicitly scoped early draft is fine; a plan or another agent's progress report is not evidence that the feature is present in the review tree.

## Architecture

- **Build one feature as a slice of small classes.** Each class has one job and its own file: Plugin (wiring), Dependency plus Template, Module subclass, ModuleFactory, RuntimeModule, and a `RuntimeGlobals` entry.
- **Umbrella plugins only compose.** `ModuleFederationPlugin` → `ContainerPlugin` + `ContainerReferencePlugin` + `SharePlugin` → `ConsumeSharedPlugin` / `ProvideSharedPlugin`.
- **Reuse existing machinery.** Remotes are externals. A container is a normal entry with a `library`. Fallbacks go through `normalModuleFactory`.
- **Connect parts through hooks and requirements, not direct calls.**
  - Code declares `runtimeRequirements`, and `runtimeRequirementInTree` adds the modules they need.
  - Extension points are `static getCompilationHooks(compilation)` backed by a `WeakMap`. `FederationModulesPlugin` is this repo's example.
- **Put logic where the concern lives.** Loading goes in the loading or runtime plugin. Error text goes in the error. Build-phase work goes in `Module.build`.
- **Keep build and codeGeneration apart.** Never mutate `buildInfo` in codegen. Pass data out through codegen `data` and custom source types. Anything that crosses from build to codegen must be serializable.
- **Keep the core small, and challenge the premise first.**
  - Establish the use case, and check whether an existing option or hook already covers it. Ask only when the request and code leave a material decision unresolved.
  - For rare needs, expose a small override or a replaceable module, not new config.
  - Never add globals.
  - Don't branch on `target`; gate on environment or feature flags.

## Discipline

- **Builds must be deterministic.** Sort every emitted map and key, and use tiebreakers. Output must not depend on build order, the machine, or the Node version. Adding a chunk must not rewrite shared chunks.
- **Caching must be correct by default.**
  - Cached classes use `makeSerializable` and serialize every field, including subclass fields.
  - Per-compilation state goes in a `WeakMap`.
  - Dependency paths are absolute.
  - Anything unsafe stays opt-in.
- **Performance is a correctness concern.** Hot paths do one `get` and compare to `undefined`. Avoid throwaway arrays and quadratic scans. Hoist constant `Set`s and comparators. Lazy-require with `memoize`. Measure perf claims.
- **Memory-trading optimizations are not plain wins.** A cache that grows, or that keeps modules which have left the compilation, goes behind `experiments.*` with eviction, or gets reverted ([#14436](https://github.com/webpack/webpack/pull/14436), [#14319](https://github.com/webpack/webpack/pull/14319)).
- **Preserve public and plugin-facing contracts.** Check supported consumers and defaults, not only exported TypeScript signatures. Breaking changes need explicit scope and the appropriate release treatment. Use `experiments.*` for experimental rollouts; a compatible bug fix does not need a new option. Renames keep a deprecation shim when compatibility is required.
- **Report problems as errors when the output can't be correct, otherwise as warnings.** Messages name the cause and the fix.
- **Every option gets a schema and a precise type.** Name options positively. Use the graph APIs (`moduleGraph`, `chunkGraph`), never legacy `module.*` fields. Use `RuntimeGlobals` and `runtimeTemplate.basicFunction`/`returningFunction`, never a literal `__webpack_require__.x`.
- **Derive validation from the existing contract.** Confirm valid empty, omitted, combined, and alternative forms before rejecting them. Trace raw options into normalized records; fallbacks must supply the representation their consumers expect. Tests asserting a new restriction do not establish that the restriction is compatible.
- **Preserve initialization and execution boundaries.** Moving a deferred require to a static import can resolve compiler internals before compiler selection. Copied or generated runtime code needs its own bindings and caller-visible rejection path. Keep completion flags and success hooks tied to the event they actually promise.

## This repo

- **Package roles.** [references/repo-map.md](references/repo-map.md) locates the plugin layers and their review concerns. Confirm paths and ownership in the current checkout.
  - `enhanced` is the webpack plugin layer, and every rule above applies in full.
  - `node`, `nextjs-mf`, `dts-plugin`, `manifest`, `utilities`, and the legacy plugins compose on top of it. Same rules: umbrella plugins compose, runtime goes through requirements, assets go through `processAssets` with a named stage, options are validated at the boundary.
  - `rspack` and `rsbuild-plugin` wrap rspack's native MF plugin. They shape options; module and dependency internals live in rspack itself.
  - `runtime-core` and `webpack-bundler-runtime` hold the runtime logic.
  - `sdk` owns the shared option types.
- **Runtime split.** RuntimeModules in `enhanced` stay thin: they emit data (mappings, ids) and call `federationGlobal.bundlerRuntime.*`. Logic lives in `runtime-core` or `webpack-bundler-runtime`, with unit tests there. This is a deliberate MF 2 change to sokra's "generate the runtime" rule. His rules still govern the glue: `RuntimeGlobals`, requirements, and template helpers.
- **Extend at runtime through plugins.** Keep `runtime-core` small. Add a hook in its plugin system (`src/utils/hooks`) or a runtime plugin (`runtime-plugins`, `retry-plugin`) before adding an option.
- **Webpack internals.**
  - Load them through `normalizeWebpackPath` (see `AGENTS.md`).
  - `makeSerializable` keys are `'enhanced/lib/<path>'`, and there is no `internalSerializables` registry.
  - Types are TypeScript. Avoid `any` and unchecked casts where a precise type exists.
- **Options.** Compiler option types go in `packages/sdk/src/types/plugins/ModuleFederationPlugin.ts` and schemas in `packages/enhanced/src/schemas`. Run `pnpm --filter @module-federation/enhanced run generate:schema` and inspect the generated diff. For other options, follow the owning package's validation and type boundary. Check defaults, aliases, and removal/deprecation behavior together.
- **Errors.** Runtime errors carry codes from `@module-federation/error-codes`, which is this repo's equivalent of `DEP_WEBPACK_*`. Build problems go to `compilation.errors` or `compilation.warnings`.
- **Compatibility.** Add a changeset (`pnpm run changeset`) for publishable behavior changes. Describe only APIs and behavior present in this PR's resulting tree, including its declared stack dependencies.

## Verification

- **Behavior changes need behavioral regression coverage.** Exercise the public operation and assert the returned module/value, emitted artifact, selected provider, meaningful diagnostic, or other consumer-visible effect. Private slots, source-string checks, mocks called with expected arguments, or a test fixture checking itself do not establish the contract. Internal assertions can supplement that proof when the state is itself a contract read by another container or plugin.
- **Prove the case can fail.** Run a bug regression against the relevant pre-fix code and the fix, or temporarily revert the changed production behavior in an isolated checkout. Require failure for the intended reason, not a missing dependency, stale build, or unrelated timeout. Record any limitation honestly. For a new feature, show that the assertion distinguishes the new behavior from its absence.
- **Exercise the boundary that can fail.** Runtime specs live in `packages/runtime-core/__tests__`; compiler cases live in `packages/enhanced/test/configCases` or the owning package. A directory named `compiler-unit` may use a mock compiler: inspect the fixture. Generated code, plugin discovery, package resolution, and version compatibility need a real compiler/consumer or built-artifact test at that boundary. Use the matching `apps/` E2E job when application startup is the contract.
- **Check the harness, not just its exit code.** Confirm the new case was discovered and executed. Rebuild the source and dependencies imported by the test, especially `dist` consumers. Use the existing Turbo dependency graph or explicit package builds from `AGENTS.md`. Read the package script: zero tests, automatic snapshot updates, or a cached run against different artifacts are not regression proof. Review intentional snapshot changes.
- **Follow sibling consumers and supported versions.** Search all callers before changing a shared helper or identity. Check relevant counterparts in `rspack`, `runtime-core`, `webpack-bundler-runtime`, `node`, and framework integrations. For webpack compatibility, keep the existing `test:webpack-legacy` coverage and test both sides of any API/layout transition. Verify public package entries, module formats, peer resolution, and emitted code when they are affected.
- **Preserve coverage when rewriting tests.** Map each old behavior to a new observable assertion before deleting it. Relax exact wording without losing the diagnostic's reason or useful context. Use distinguishable inputs; two candidates with equal values cannot prove which one won.
- **Regenerate derived files in the same change:** types, schema outputs, and intentional snapshots. For removals or migrations, search tracked files including ignored agent-guide directories, build entrypoints, local/hosted CI, docs, exports, and consumers.
- **Report evidence at the verified revision.** State the base/head, commands, relevant test results, and failed/skipped checks. Rerun affected checks after integration or production edits. Read hosted checks for the current head before claiming they passed; pending, skipped, and unavailable are separate outcomes. Docs-only changes follow the lighter check policy in `AGENTS.md`.
- **Verify automation and examples as consumers.** For CI/release/measurement changes, distinguish a valid skip from failure, compare selected/built/tested/published populations, and show that a relevant change or failure reaches the outcome. For executable documentation, check the real API, types, bindings, and lifecycle; prose-only edits retain the lighter policy. Use the relevant checks in [references/pr-readiness.md](references/pr-readiness.md).

## Reviews

- **Validate a finding before publishing it.** Give the reachable scenario, owning mechanism, user impact, and evidence at a specific revision. Compare base and head: distinguish an introduced regression, an incomplete fix, and a pre-existing issue outside the change. Check whether a caller, invariant, fallback, or later commit already handles the case. Treat automated review comments as leads to verify.
- **Lead with supported findings.** Use a short mechanism explanation and a precise permalink or reproducer. Suggest concrete code only when it preserves the surrounding contracts. If no actionable defect is found, say what was checked and what remains unverified. Posting reviews or approvals follows the user's requested scope; it is not an automatic step of this skill.
- **Keep requests short and imperative:** "Please add a test case", "Use `X` instead". When refusing, give the reason and name the alternative. Reject refactors that bring no concrete benefit.
- **Push guards back to the root cause.** "This should never be undefined" means find where the value is produced.
- **Triage:** reduce the problem to a deterministic repro or existing repository fixture; do not wait for a separate repro repo when the available code is sufficient. Require measurements for a perf claim. Keep one problem per issue, and name the owning tool when the bug is not ours.

## Process

- **Titles and commits are short imperatives.** Use this repo's conventional-commit prefix (`fix(enhanced): …`), which commitlint enforces. Put regeneration in separate commits (`chore: update snapshots`).
- **Make the reviewable slice complete at its declared base.** Keep producer/consumer changes atomic or declare their stack dependency. Write the PR body and changeset from the committed result, not planned follow-up work. State incomplete work and untested behavior explicitly; choose draft status when intentionally sharing unfinished work.
- **Defer scope creep** to "before this leaves experimental" or to a tracked TODO. Revert quickly when a change costs more than it gives.
