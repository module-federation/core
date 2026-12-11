# Claude repository guidance

Read and follow [AGENTS.md](AGENTS.md) before working in this repository. It is the shared source of truth for scope, environment, commands, validation, changesets, and handoff requirements. Inspect the current workflows and package scripts instead of relying on copied command catalogs.

## Parallel work

Use parallel agents for independent investigations, reviews, or edits with clear ownership when that improves speed or coverage. Choose the number of agents from the task, not a fixed minimum.

Before dependent edits, agree on the observable contract, state owner, interfaces, and test boundary. Give each agent a non-overlapping scope and the relevant producer and consumer context. Read comments that explain lifetime, compatibility, or intentional adapters.

Share findings and interface changes as they happen. A test or integration task must use the current implementation and agreed behavior; it must not remain tied to the original tree. Sequence dependent operations and coordinate overlapping edits.

After integration, review the combined diff and run the affected checks from AGENTS.md against the resulting tree. Confirm the intended regression cases actually ran and record which revision they verified. An agent's report is a lead to verify, not a substitute for reviewing the integrated result.

## Fixes and reviews

Follow the behavioral evidence rules in AGENTS.md. For async ownership, caches, compatibility, removals, or test rewrites, use the focused [regression review procedure](.agents/skills/sokra-mode/references/regression-review.md).

Preserve consumer contracts, trace sibling callers, and validate review findings against the actual base and head. Prefer the smallest deterministic test that reaches the failing boundary. Docs-only changes follow AGENTS.md's lighter validation policy.

## Sokra mode

When explicitly requested, use `/sokra-mode` through [.claude/skills/sokra-mode/SKILL.md](.claude/skills/sokra-mode/SKILL.md). This wrapper loads the canonical [.agents/skills/sokra-mode/SKILL.md](.agents/skills/sokra-mode/SKILL.md), which contains the shared architecture and review guidance for all clients. Preserve opt-in behavior and keep the rules and references in `.agents/skills/sokra-mode/`.
