---
'@module-federation/metro': patch
---

Accept Metro `^0.88.0` alongside `^0.82.1` and `^0.87.1`. React Native 0.89.1 apps can keep their matching Metro packages without bypassing peer dependency checks.

On Metro 0.88, request exposed and shared bundles with a single `.bundle` suffix and keep the source extension in development split bundle IDs so the loader finds their dependencies.
