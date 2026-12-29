---
"@module-federation/manifest": patch
"@module-federation/sdk": patch
"@module-federation/enhanced": patch
---

Keep `manifest.useLegacyStats` available to select the legacy Webpack stats reader for rollback. The option defaults to `false` and does not change native Rspack stats.
