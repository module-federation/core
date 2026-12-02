---
'@module-federation/enhanced': patch
'@module-federation/webpack-bundler-runtime': patch
---

Use one compiler-emitted `declaredShareScopes` record to enable layer-aware share scope initialization and identify local provider scopes. An empty list enables declared dispatch without providers; an absent record preserves ordinary unlayered host and container behavior.

Retain readers for the dispatch flag and additional-scope list emitted by published Enhanced versions, including 2.9.5. New layered output requires the explicit `supportsDeclaredShareScopes` bundler-runtime capability, so an older runtime cannot silently ignore the new protocol. The corresponding native Rspack layer integration must use the matching runtime family.

The composed share-scope adapter also supports and advertises this protocol. Compositions without that adapter do not advertise declared scope support.
