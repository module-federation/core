---
'@module-federation/enhanced': patch
'@module-federation/webpack-bundler-runtime': patch
---

Use one compiler-emitted `declaredShareScopes` record to enable layer-aware share scope initialization and identify local provider scopes. An empty list enables declared dispatch without providers; an absent list preserves ordinary unlayered host and container behavior. This replaces the unused layer protocol's separate dispatch flag and additional-scope list and requires the corresponding native Rspack layer preview update.
