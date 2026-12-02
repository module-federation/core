---
'@module-federation/metro': patch
---

Keep Metro and Expo remotes connected to the host's existing React Refresh adapter after other entry bundles change the global Metro prefix. Record the renderer owner before loading each remote, inherit it for nested remotes, and resolve its adapter lazily. Local adapters retain precedence. An entry that only has pending Refresh metadata is not treated as a registered container.
