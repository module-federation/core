---
'@module-federation/dts-plugin': patch
---

`consumeTypesAPI` now resolves after remote types are downloaded, so callers such as `mf dts` can generate declarations that import them. With `abortOnError: true`, a failed archive download now rejects instead of being reported as a successful extraction, so `mf dts` exits non-zero.

Consume-only dev builds (`generateTypes`, `typesOnBuild`, and `abortOnError` all false) keep downloading types in the background without delaying asset processing.
