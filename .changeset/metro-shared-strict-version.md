---
'@module-federation/metro': patch
---

Support `shared.<name>.strictVersion`. With `strictVersion: true`, a remote fails to load when the version of a shared singleton does not satisfy its `requiredVersion`. Metro used to warn that the option had no effect, and the runtime only logged the mismatch.
