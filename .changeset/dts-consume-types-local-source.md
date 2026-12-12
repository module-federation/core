---
'@module-federation/dts-plugin': minor
---

Consume remote types from the local filesystem. The `zip` and `api` entries of `dts.consumeTypes.remoteTypeUrls` now accept a `file://` URL or a filesystem path, and a relative path is resolved against the bundler `context`, or against the project root when running `mf dts`. A local archive is read once and extracted the same way as a downloaded one. `maxRetries`, `timeout`, `family` and the content-type check apply to network sources only.
