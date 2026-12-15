---
'@module-federation/node': patch
---

Install the Node script and chunk loaders for each webpack bundle that shares a federation instance. This fixes missing server-rendered content and hydration errors when two hosts load the same Next.js remote.
