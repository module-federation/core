---
'@module-federation/cli': patch
'@module-federation/dts-plugin': patch
'@module-federation/enhanced': patch
---

Use caret ranges for runtime dependencies that were pinned to exact versions (`commander`, `jiti`, `isomorphic-ws`, `undici`, `ws`, `schema-utils`, `tapable`), so consumers receive compatible upstream fixes, including security patches, without waiting for a new release of these packages.
