---
'@module-federation/metro': patch
---

Support `shared.<name>.strictVersion`. With `strictVersion: true`, loading a remote fails when the version of a shared singleton does not satisfy its `requiredVersion`. Before, Metro warned that the option had no effect, and the runtime only logged the mismatch.

Keep an explicit `requiredVersion: false`. Before, Metro replaced it with the version range from `package.json`.
