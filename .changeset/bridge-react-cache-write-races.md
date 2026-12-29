---
'@module-federation/bridge-react': patch
---

Stop data-fetch cache requests that were in flight during `revalidateTag`, or that finish after a newer request, from overwriting fresher cached results. Start `maxAge` when the result is cached instead of when the fetch begins.
