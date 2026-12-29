---
'@module-federation/runtime-core': patch
---

Keep manifest cache entries as manifest objects while preserving fetched URLs for
automatic public paths. Replacing or prepopulating a cached manifest continues to
use the requested URL when the replacement has no fetched URL.

Use the globally cached request promise to guard manifest publication and
cleanup across host instances. A superseded request can finish for its original
caller without deleting a newer request or replacing its published snapshot.
