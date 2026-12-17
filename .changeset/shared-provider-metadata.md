---
'@module-federation/sdk': patch
'@module-federation/manifest': patch
---

When the JavaScript plugin generates stats, add optional provider metadata for multiple concrete version/import pairs and their assets while retaining existing shared fields. Single-provider and consumer-only entries omit this field.
