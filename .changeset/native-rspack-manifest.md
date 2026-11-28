---
"@module-federation/manifest": patch
"@module-federation/rspack": patch
---

On Rspack 2.3 and later, builds with the default manifest setting use native federation stats. This avoids serializing every module on ordinary rebuilds. If Rspack omits an expose alias, custom share scopes, or a consume-only version, the plugin recovers the missing information from the compilation. A share with no inferred version can now report `requiredVersion: null` instead of `^undefined`. These metadata fixes also apply to builds that explicitly enable native manifests.

Read `process.env.NODE_ENV` once per asset list instead of once per file, and look up each expose chunk name once.
