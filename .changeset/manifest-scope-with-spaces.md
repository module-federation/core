---
'@module-federation/manifest': patch
---

Parse provider share scopes that contain spaces as one scope token. This keeps readable webpack provider names and legacy identifiers aligned with their `name@version` segment, including layered shares.
