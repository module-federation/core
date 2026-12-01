---
'@module-federation/dts-plugin': patch
---

Make `consumeTypesAPI` resolve after remote types have been downloaded, so callers
can wait for those types before generating declarations.

Keep downloads in the background when `generateTypes`, `typesOnBuild`, and
`abortOnError` are all false. Builds that generate declarations or explicitly
require remote types still wait for the download.
