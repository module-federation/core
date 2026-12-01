---
'@module-federation/managers': patch
---

Report incompatible runtime families using the missing composition export and the installed package path. Remove the unreleased `MIN_RUNTIME_VERSION` constant and its speculative release number; the resolved export contract determines compatibility. The opt-in release still falls back to the full runtime, and the default-composition major still rejects a runtime family that lacks the required exports.
