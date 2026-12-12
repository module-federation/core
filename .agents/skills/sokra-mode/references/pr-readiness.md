# PR readiness and contract checks

Use this before opening or marking a PR ready, and after substantive follow-up changes. Apply only the sections relevant to the diff. Early drafts are useful when their scope and unfinished work are explicit; they do not imply completion. This procedure adds no permission step and does not require unrelated builds or tests.

## Reconcile the claim with the committed change

- Read the complete diff against the actual target or stack parent. Trace each advertised feature from its public configuration or export through the committed implementation to its observable result. Check that the intended source, generated files, fixtures, and release metadata are included in the pushed tree.
- Build the PR description and changeset from that tree. Do not present planned APIs, a sibling branch's implementation, or another agent's report as delivered functionality. If later work is required, declare it and scope the current PR accordingly.
- Keep a producer change and the consumers it invalidates together, or make their stack dependency explicit. A renamed published file and the resolver that loads it form one integration contract. A parent PR cannot rely on a later child to become usable.
- Re-check after parallel work, a rebase, or a correction. Read the integrated diff and relevant test output before marking ready. Resolve old comments against their reviewed snapshots and current code; neither a corrective commit's message nor a green status on a different revision proves the issue is gone.

## Preserve valid inputs and data representations

Before adding validation, derive the allowed forms from schemas, normalization, downstream semantics, established consumers, and the requested change. Do not invent restrictions because they are easy to test. Valid empty configurations, combined include/exclude filters, explicit false, and omitted fields can be intentional APIs.

For each changed conditional or fallback, identify the value's representation and what establishes its validity. Ensure the guard establishes the validity of the value consumed; when alternatives are independent, guard the actual alternative used. If the normal path receives normalized records but a fallback reads raw user options, normalize those options before continuing. Use fixtures in which alternative fields are independently absent and competing values differ; fully populated objects hide branch mistakes.

A type assertion does not convert a function into an object, a raw string into a normalized record, or an asynchronous attempt into successful completion. When adding a capability fallback, test the ordinary supported path as well as the restricted path, including object identity when registries or singletons must remain shared.

## Follow initialization, execution scope, and failure

- Trace what must happen before module evaluation, plugin application, container initialization, and publication. Preserve compiler/package selection before modules resolve internals. A static import is correct only when earlier initialization is unnecessary; changing import timing is a behavioral change when it reads ambient state.
- For copied runtime code, emitted templates, or dynamically constructed functions, account for every free identifier in the actual execution scope. Supply dependencies explicitly or use a documented runtime binding. Nearby TypeScript variables are not automatically available to generated code. Exercise that code where its consumer executes it, especially if type checking is disabled.
- Trace both success and failure through callbacks and promises. Prefer returning the underlying promise when possible. A wrapper must settle on rejection and preserve the cause. A catch around a helper cannot detect errors that the helper already swallowed.
- Define what `initialized`, `loaded`, `registered`, and success hooks mean. An attempted operation, synchronous completion, asynchronous fulfillment, and partial cleanup are different events. Review every return, throw, and await against the promised transition.
- Bound reset/invalidation operations to their owner. Inspect where the mutation actually occurs relative to its guard, and check that an unrelated cache entry or instance survives. Names used for registry deduplication are functional keys; verify collision behavior and coexistence with user integrations.

## Check built and published outputs

Trace public exports, declaration entries, runtime-resolved paths, loaders, and copied assets through the build and pack configuration. Source-checkout filenames and development dependencies may not exist in the installed package. Test a relevant built or packed consumer without source aliases when changing this boundary; include custom implementation paths if the feature supports them.

For dependency updates, inspect the lockfile's importer and peer-resolution changes, not only its size or a successful frozen install. Explain intended transitive changes and remove unrelated resolver drift. Keep the pinned package manager and existing dependency strategy unless the task explicitly changes them. Generated files and changesets should describe the actual release graph and package behavior.

## Prove the automation performs the intended work

Treat CI, release, and measurement scripts as programs with inputs, outputs, and failure contracts.

| Changed surface                | Evidence to inspect or exercise                                                                                                                                                                                                                                 |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Affected-test selection        | Distinguish run, valid skip, and failure to decide. Exercise a selected change, a genuinely unaffected change, and detector failure. An unexpected nonzero exit must not become a successful skip.                                                              |
| Workflow/job wiring            | Follow reusable workflows and actions: required permissions, inputs, outputs, prerequisites, and readiness. Verify actual test execution, not only a successful orchestration step.                                                                             |
| Environment/config propagation | Trace the value from workflow through package scripts, task-runner filtering/cache inputs, subprocesses, and its consuming code. Setting it on the outer process is insufficient.                                                                               |
| Build/pack/publish selection   | Compare the actual package sets selected, built, validated, and published. Every selected package needing generated output must receive it. Check nested and unscoped packages instead of equating a naming convention or tag with the release group.           |
| Measurements and reports       | Identify the real output population from package/build metadata. Deliberately change a representative output and check that the measurement changes. Missing or unmeasured data must not look like a genuine zero. Distinguish a report from an enforcing gate. |
| Replacing selectors or runners | Compare old and new eligible populations and behaviors. Explain intentional additions/removals. Preserve local/hosted entrypoints and meaningful coverage.                                                                                                      |

Use existing fixtures and dry-run or command-recording boundaries where they establish the changed decision. A command recorder proves invocation, not that a compiler, browser, or publish operation succeeded. Packing or inspecting files does not require publishing; run external release actions only when the user authorized them.

## Treat executable examples as real consumers

For changed copyable examples, verify referenced APIs, field types, helper definitions, return shapes, promise handling, and initialization order against the version being documented. Type-check or exercise the relevant example when practical. Label schematic snippets and unexecuted paths clearly. Do not label an example production-ready merely because its prose is polished or a correction was committed.

This is targeted validation for executable examples, not a requirement to build the repository for prose or skill-guidance edits. Follow the docs-only policy in `AGENTS.md` for those changes.

## Evidence from prior reviews

These examples refer to specific historical revisions; they are not claims about current main or every PR by an author. Some defects were present when opened, while others arose during review. Read the reviewed commit and correction before assigning attribution.

- **Claim before implementation:** [#5134's opening changeset](https://github.com/module-federation/core/commit/95cc87ed64d76375e62fcd0b8a02462befc0d66f) named five helpers that arrived in a later commit; [#5141's composition implementation](https://github.com/module-federation/core/commit/3bf6960e1329c86d91593003c2f7e7c80c44079f) arrived after the PR had triggered review.
- **Invented or mismatched input contracts:** [#3914](https://github.com/module-federation/core/commit/c1b3918baa66706e7b7bd69b1a9e0dfc8958e47f) rejected valid empty/combined configurations and tested those restrictions; [#4083's correction](https://github.com/module-federation/core/commit/97f75acf873dc03341e59b469ece569bfdd8e1f2) normalized raw expose options before using them as compiler records.
- **Failure turned into success:** [#4384](https://github.com/module-federation/core/commit/e82cdc23d3577d1f8caaa96932d32c3a7b2f5eee) treated detector errors as unaffected skips; [#509's correction](https://github.com/module-federation/core/commit/1fc6e67ee33a3efb53ff59d2b3ac333f1d42a158) moved an initialization marker off the synchronous exception path. Each illustrates a specific failure contract, not a complete audit of all asynchronous behavior.
- **Wrong population:** [#4338's correction](https://github.com/module-federation/core/commit/e212e1da010920afd2e56b1da01c277bf01fc69c) stopped excluding compiled `dist/src` from measurements; [#4481's correction](https://github.com/module-federation/core/commit/804aa940ca503b97a39a1ff0b14655246910d946) restored an unscoped publishable package to the selection.
- **Source layout or timing mistaken for the consumer contract:** [#726's correction](https://github.com/module-federation/core/commit/d217077cb6f5153d787c5f087d4d7183c2833233) removed a source-only `.ts` runtime path; [#4483's correction](https://github.com/module-federation/core/commit/5fad98d5e145e120afa2c970f8e48998150d0318) restored deferred loading after compiler selection.
- **Changed tests concealed changed identity:** [#2018](https://github.com/module-federation/core/pull/2018) returned a function instead of the global object on its ordinary path; [the repair](https://github.com/module-federation/core/commit/b2ead7ab67e914f396537b4bf76a5cec87ea0a44) restored the invocation and the original identity-sensitive assertions.
