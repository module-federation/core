---
'@module-federation/metro': patch
---

Keep host split imports on the host's loader after a remote entry runs. The Federation transformer uses the prefix Metro supplies for each bundle instead of reading the last entry's prefix at runtime.
