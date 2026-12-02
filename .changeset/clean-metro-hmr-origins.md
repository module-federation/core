---
'@module-federation/metro': patch
---

Handle remote HMR URLs with implicit or default ports and IPv6 hosts without relying on the native URL polyfill. Compare the server scheme, hostname, and effective port in the React Native compatibility client, so a different port or an origin embedded in a path cannot register a foreign graph.
