---
'@module-federation/managers': patch
---

Resolve the runtime ESM root with the selected composition imports, detect externalized absolute runtime requests, and validate actual graph operations against disabled capabilities. When `disableShared` is set, a provider alone is enough to fail the build, even if no module consumes it. Composed builds reject conflicting runtime families, module formats, and duplicate bootstraps; legacy builds retain their compatibility warnings. Expose package ownership lookup so bundler integrations can apply the same graph checks.
