---
'@module-federation/metro': patch
---

Keep Fast Refresh working in Metro and Expo remotes after another bundle loads. A remote uses its own Refresh adapter if it has one. Otherwise, it looks up the renderer that loaded it. Nested remotes inherit that renderer, and a failed load does not prevent a retry from using the right adapter.
