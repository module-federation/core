---
'@module-federation/runtime-core': patch
---

Keep a superseded `errorLoadRemote` fallback out of the module cache. When a retry fetches the manifest while the hook is still running, the hook's fallback manifest no longer decides which remote entry later loads use. The caller that received the fallback still gets the fallback entry, and the retry and later loads get the retried entry.
