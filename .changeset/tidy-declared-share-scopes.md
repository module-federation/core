---
'@module-federation/enhanced': patch
'@module-federation/webpack-bundler-runtime': patch
---

Use one compiler-emitted `declaredShareScopes` record to enable layer-aware share scope initialization and identify local provider scopes. An empty list enables declared dispatch without providers; an absent record preserves ordinary unlayered host and container behavior.

Layered builds must upgrade the compiler and runtime together. The new runtime does not read the two fields emitted by Enhanced 2.9.5. New layered output requires `supportsDeclaredShareScopes` from the bundler runtime. Unlayered builds do not require this capability, including those that use multiple share scopes.

The composed runtime advertises support only when it includes the share-scope adapter.
