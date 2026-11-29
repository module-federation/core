---
'@module-federation/modern-js-v3': patch
---

Share React's JSX runtimes when React is shared, inheriting its sharing policy
while preserving explicit subpath entries and the `react/` prefix configuration.
Do not add implicit JSX entries for consume-only React (`import: false`), since
its host might not provide those subpaths.
