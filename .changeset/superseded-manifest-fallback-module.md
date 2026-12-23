---
'@module-federation/runtime-core': patch
---

Keep a superseded `errorLoadRemote` fallback out of the module cache. When a retry fetches the manifest while the hook is still running, the hook's fallback manifest no longer decides which remote entry later loads use. The caller that received the fallback still gets the fallback entry, and the retry and later loads get the retried entry. A host whose manifest loads successfully keeps a single remote container, even when another host registers the same manifest URL again during that load.
