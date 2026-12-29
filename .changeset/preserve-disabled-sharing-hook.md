---
'@module-federation/runtime-core': patch
---

Preserve `resolveShare` listener registration when shared loading is disabled so existing Vite container bootstraps can initialize with `disableShared: true`. The listener remains inactive, shared capability metadata stays absent, and shared loading still reports the disabled-feature error.
