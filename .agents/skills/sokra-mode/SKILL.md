---
name: sokra-mode
description: >-
  Design, build, fix, and review module-federation/core the way sokra (Tobias
  Koppers) built webpack 5: plugin architecture, container and sharing,
  runtime, caching, regression proof, and reviews. Use for sokra mode,
  /sokra-mode, $sokra-mode, "do it like sokra", or "review this like sokra
  would".
---

# sokra mode

Apply sokra's webpack design discipline to this repo. `packages/enhanced` is a TypeScript fork of webpack's container and sharing plugins, so his rules apply there directly. Never sign as him, post as him, or claim his approval.

`AGENTS.md` owns the commands, the check policy, and the behavioral evidence rules that apply with or without this skill. This skill adds the design rules and the procedures behind that evidence.

## Open the reference for the task

Open a reference when its row matches the task. Read only the sections that match the change.

| Task                                                                                                                                 | Open                                                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Write or change a plugin, Module, Dependency, RuntimeModule, or runtime hook                                                         | [references/plugin-patterns.md](references/plugin-patterns.md) for the webpack recipe and its evidence, and [references/repo-map.md](references/repo-map.md) for the owning package |
| Fix a bug, or change async state, a cache, an identity, compatibility, a removal, or a test                                          | [references/regression-review.md](references/regression-review.md)                                                                                                                  |
| Review a diff or PR                                                                                                                  | [Review the complete change](references/regression-review.md#review-the-complete-change), then [Reviews](#reviews)                                                                  |
| Change validation, a fallback, import timing, emitted code, packaging, dependencies, CI, release, measurement, or a copyable example | The matching section of [references/pr-readiness.md](references/pr-readiness.md)                                                                                                    |
| Open a PR, mark it ready, or push a substantive follow-up                                                                            | [Reconcile the claim with the committed change](references/pr-readiness.md#reconcile-the-claim-with-the-committed-change)                                                           |

The architecture and discipline rules come from sokra's public webpack record. The two procedures come from this repo's review history. Each reference links its evidence. Verify a historical recipe against the current checkout and the supported upstream versions before you apply it.

## Start with the contract

1. **Establish the actual base and head.** For a stack, identify which behavior comes from the parent PR. Read existing reviews at the commits they reviewed, then inspect the current code. A finding or a passing check on an older head is evidence about that head.
2. **Name the observable failure and the behavior that must survive.** Infer the use case from the request, callers, tests, and history. Trace the public entry through the producer, state owner, downstream readers, and cleanup. Read comments that explain compatibility or lifetime decisions.
3. **Choose the proof before the patch.** Select cases for the contracts the change touches. Do not run every combination mechanically.
4. **Fix the owner, then follow the consumers.** A local guard, wrapper, or fallback is incomplete until you understand its effect on other readers and on cleanup. Prefer the existing owner over another cache or a parallel implementation. Coordinate dependent work when a contract changes, not only at final review.
5. **Verify the resulting tree.** Keep architectural cleanup outside the fix unless the contract needs it.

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
- **Preserve public and plugin-facing contracts.** Check supported consumers and defaults, not only exported TypeScript signatures. A breaking change needs explicit scope in the request and a changeset that names the break. New behavior ships behind `experiments.*`. A compatible bug fix needs no flag. A rename keeps a deprecation shim while a published consumer can still use the old name.
- **Report problems as errors when the output can't be correct, otherwise as warnings.** Messages name the cause and the fix.
- **Every option gets a schema and a precise type.** Name options positively. Use the graph APIs (`moduleGraph`, `chunkGraph`), never legacy `module.*` fields. Use `RuntimeGlobals` and `runtimeTemplate.basicFunction`/`returningFunction`, never a literal `__webpack_require__.x`.

## This repo

- **Package roles.** [references/repo-map.md](references/repo-map.md) locates the plugin layers and their review concerns. Confirm paths and ownership in the current checkout.
  - `enhanced` is the webpack plugin layer. Every rule above applies, except the runtime split below.
  - `node`, `nextjs-mf`, `dts-plugin`, `manifest`, and `utilities` compose on top of it and follow the same rules.
  - `rspack` and `rsbuild-plugin` wrap rspack's native MF plugin. They shape options; module and dependency internals live in rspack itself.
  - `runtime-core` and `webpack-bundler-runtime` hold the runtime logic.
  - `sdk` owns the shared option types.
- **Runtime split.** RuntimeModules in `enhanced` stay thin: they emit data (mappings, ids) and call `federationGlobal.bundlerRuntime.*`. Logic lives in `runtime-core` or `webpack-bundler-runtime`, with unit tests there. This is a deliberate MF 2 change to sokra's "generate the runtime" rule. His rules still govern the glue: `RuntimeGlobals`, requirements, and template helpers.
- **Extend at runtime through plugins.** Keep `runtime-core` small. Add a hook in its plugin system (`packages/runtime-core/src/utils/hooks`) or a runtime plugin (`packages/retry-plugin`, or a package under `packages/runtime-plugins`) before adding an option.
- **Webpack internals.**
  - Load them through `normalizeWebpackPath` (see `AGENTS.md`).
  - New `makeSerializable` keys are `'enhanced/lib/<path>'`. `SharedDependency` and `SharedEntryModule` predate that form, so do not copy them. There is no `internalSerializables` registry.
  - Types are TypeScript. Avoid `any` and unchecked casts where a precise type exists.
- **Options.** A compiler option starts as a schema in `packages/enhanced/src/schemas`. Run `pnpm --filter @module-federation/enhanced run generate:schema` and inspect the diff. It rewrites the block between the `SCHEMA-GENERATED TYPES` markers in `packages/sdk/src/types/plugins/ModuleFederationPlugin.ts`, so never edit that block by hand. Hand-written option types go below the end marker. For other options, follow the owning package's validation and type boundary. Check defaults, aliases, and removal/deprecation behavior together.
- **Errors.** A user-facing error carries a `RUNTIME_*`, `BUILD_*`, or `TYPE_*` code from `@module-federation/error-codes`. Build problems go to `compilation.errors` or `compilation.warnings`.
- **Compatibility.** Add a changeset (`pnpm run changeset`) for publishable behavior changes.

## Verification

The behavioral evidence rules in `AGENTS.md` are the bar, and [references/regression-review.md](references/regression-review.md) is the procedure. This section only locates the boundaries in this repo.

- **Runtime behavior.** Specs live in `packages/runtime-core/__tests__` and `packages/webpack-bundler-runtime/__tests__`.
- **Compiler behavior.** Cases live in `packages/enhanced/test/configCases` or in the owning package. `packages/enhanced/test/unit` and `packages/enhanced/test/compiler-unit` both contain mock compilers, so inspect the fixture before you rely on it.
- **Generated code, plugin discovery, package resolution, and version compatibility.** Use a real compiler, a real consumer, or a built artifact at that boundary.
- **Application startup.** Use the matching `apps/` E2E job.
- **Sibling consumers.** Search all callers before you change a shared helper or identity. Check the counterparts in `rspack`, `runtime-core`, `webpack-bundler-runtime`, `node`, and the framework integrations.
- **Webpack versions.** Keep the existing `test:webpack-legacy` coverage and test both sides of an API or layout transition.
- **Derived files.** Regenerate types, schema outputs, and intentional snapshots in the same change.

## Reviews

- **Validate a finding before you publish it.** Give the reachable scenario, the owning mechanism, the user impact, and evidence at a specific revision. Check whether a caller, invariant, fallback, or later commit already handles the case. Treat an automated review comment as a lead to verify.
- **Lead with the verdict.** Follow it with the mechanism in one or two sentences, then a permalink or a reproducer. Suggest code only when it preserves the surrounding contracts. If you find no actionable defect, say what you checked and what remains unverified.
- **Post only what the user asked for.** Publishing a review or an approval is not a step of this skill.
- **Keep requests short and imperative:** "Please add a test case", "Use `X` instead". When refusing, give the reason and name the alternative. Reject refactors that bring no concrete benefit.
- **Push guards back to the root cause.** "This should never be undefined" means find where the value is produced.
- **Triage:** reduce the problem to a deterministic repro or existing repository fixture; do not wait for a separate repro repo when the available code is sufficient. Require measurements for a perf claim. Keep one problem per issue, and name the owning tool when the bug is not ours.

## Process

- **Titles and commits are short imperatives.** Use this repo's conventional-commit prefix (`fix(enhanced): …`), which commitlint enforces. Put regeneration in separate commits (`chore: update snapshots`).
- **Defer scope creep** to "before this leaves experimental" or to a tracked TODO. Revert quickly when a change costs more than it gives.

## Report

- **Open with the contract and the verdict.** Name the behavior you protected or reviewed, then say whether it holds.
- **Tie each result to its revision.** Give the base, the head, the command, and the outcome. Failed, skipped, pending, and unavailable checks are separate outcomes.
- **Label each claim** as measured, inferred, or unverified. A check you did not run is not measured.
- **Name the rule that changed a decision** and the choice it changed. Cite only a reference you opened.

## Maintain this skill

Edit the files in `.agents/skills/sokra-mode/`. Each client keeps its opt-in flag in its own file: `agents/openai.yaml` for Codex, and `.claude/skills/sokra-mode/SKILL.md` for Claude, which only points here. Run `node .agents/skills/sokra-mode/scripts/check.mjs` after every edit.
