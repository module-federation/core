---
"@module-federation/manifest": patch
"@module-federation/rspack": patch
---

On Rspack 2.3 and later, builds with the default manifest setting use native federation stats when the public path supports manifest generation. Ordinary rebuilds, including those with an unambiguous custom share scope, avoid serializing every module.

The manifest uses the container's library type and lists each expose's scripts and styles in chunk loading order. The plugin preserves configured and inferred share metadata, identifies which exposes use each share, and recovers aliases, ambiguous scopes, and missing versions from the compilation. A share with no inferred version can report `requiredVersion: null`. These metadata fixes also apply when native manifests are explicitly enabled.

Asset collection now reads `process.env.NODE_ENV` once per asset list and looks up each expose chunk name once.
