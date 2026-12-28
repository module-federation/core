---
'@module-federation/dts-plugin': minor
---

Set `zip` or `api` in `dts.consumeTypes.remoteTypeUrls` to a `file://` URL or filesystem path to consume declarations from disk. Relative paths resolve against the bundler `context` or the project root for `mf dts`. Only explicit host settings enable local reads. Retries, timeouts, IP family selection, and content-type checks apply only to network requests.

The host stages new declarations before replacing the previous files. If extraction or a configured API declaration fails, the host keeps the previous declarations. Updates for a remote publish in order, and protocol-relative manifests use HTTPS.
