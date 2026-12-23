---
'@module-federation/manifest': patch
---

Parse Rspack share scopes that contain spaces or parentheses as one scope token. This keeps readable identifiers aligned with their `name@version` segment, including layered shares.
