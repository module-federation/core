---
'@module-federation/managers': patch
---

Report incompatible runtime families using the missing composition export and the installed package path. Remove the unreleased `MIN_RUNTIME_VERSION` constant and its speculative release number. The resolved export contract determines compatibility. The plugin warns and uses the full runtime for pre-composition packages. Incomplete upgrades still fail validation.
