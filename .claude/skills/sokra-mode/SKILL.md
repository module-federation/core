---
name: sokra-mode
description: >-
  Apply the shared Sokra-mode guidance to Module Federation architecture,
  implementation, regression testing, and PR reviews. Use for /sokra-mode,
  "sokra mode", "do it like sokra", or "review this like sokra would".
disable-model-invocation: true
---

# Sokra mode for Claude

Read and follow the [shared Sokra-mode skill](../../../.agents/skills/sokra-mode/SKILL.md) before working on the requested task. The canonical skill and all its references live in `.agents/skills/sokra-mode/` and apply to both Claude and Codex.

Resolve the shared skill's relative reference links from `.agents/skills/sokra-mode/`. Keep architecture, verification, and PR guidance there; this file only supplies Claude invocation metadata and routing.

Invoke this skill with `/sokra-mode`. Preserve opt-in invocation in this wrapper and in the Codex `agents/openai.yaml` configuration.
