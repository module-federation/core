---
'@module-federation/manifest': patch
---

Use webpack's stats layer for shared consume modules instead of inferring it from module identifiers. This prevents native webpack's eager flag from creating duplicate shared entries and keeps shared assets attached to the matching manifest entry.
