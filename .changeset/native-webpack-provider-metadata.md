---
'@module-federation/manifest': patch
---

Read shared modules built by native webpack from the module graph instead of parsing their identifiers. Share keys, scopes, and versions keep their exact values, a provider's version takes precedence over the version a consumer requires, and `mf-stats.json` lists which exposes use each share, as it already does for the enhanced plugin. The build now fails with a clear error if webpack's shared module fields cannot be read. Rspack share identities are also read when Rspack adds other metadata after them.
