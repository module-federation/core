---
'@module-federation/enhanced': patch
'@module-federation/rspack': patch
---

Reject configurations that still supply `experiments.composedRuntime`, including `false` or `undefined`, with a migration diagnostic explaining that composition is now the default and the option must be removed. This prevents an old opt-out from silently enabling composition. Other experiment extensions remain accepted.
