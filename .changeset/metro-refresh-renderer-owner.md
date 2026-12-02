---
'@module-federation/metro': patch
---

Keep Metro and Expo remotes connected to the host's existing React Refresh adapter after other entry bundles change the global Metro prefix. Record the loading bundle's renderer owner independently of public runtime instance names, inherit it for nested remotes, and resolve its adapter lazily. Concurrent acquisitions retain the first successful owner's adapter and release failed provisional ownership. Local adapters retain precedence. An entry that only has pending Refresh metadata is not treated as a registered container.
