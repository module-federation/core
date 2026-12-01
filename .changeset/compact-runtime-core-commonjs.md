---
'@module-federation/runtime-core': patch
---

Bundle shared CommonJS implementations across the runtime-core entry points to
reduce consumer bundle overhead while preserving constructor, capability, and
cache identity. Keep ESM modules and both declaration formats unbundled.
