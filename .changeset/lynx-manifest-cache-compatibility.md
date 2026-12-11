---
'@module-federation/runtime-core': patch
---

Keep manifest cache entries as manifest objects while preserving fetched URLs for
automatic public paths. Replacing or prepopulating a cached manifest continues to
use the requested URL when the replacement has no fetched URL.
