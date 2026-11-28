---
"@module-federation/manifest": patch
"@module-federation/rspack": patch
---

On Rspack 2.3 and later, let Rspack's native plugin collect the federation stats instead of serializing every module with `toJson()`. This cuts about 265 ms from each rebuild of an app with 10,000 modules. The manifest and stats keep the same fields as before, apart from one fix: a share with no pinned version has `requiredVersion: null`, where it used to say `^undefined`. An app that already sets `manifest` to `true` or an object already used the native plugin and now also gets these fields.

Read `process.env.NODE_ENV` once per asset list instead of once per file, and look up each expose chunk name once.
