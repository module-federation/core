---
'@module-federation/dts-plugin': minor
---

Set `zip` or `api` in `dts.consumeTypes.remoteTypeUrls` to a `file://` URL or filesystem path to consume declarations from disk. Relative paths resolve against the bundler `context` or the project root for `mf dts`. Only explicit host settings enable local reads. The host keeps existing declarations if the local archive is invalid. Retries, timeouts, IP family selection, and content-type checks apply only to network requests.
