---
'@module-federation/metro': patch
---

Accept Metro `^0.88.0` alongside `^0.82.1` and `^0.87.1`. React Native 0.89.1 apps can keep their matching Metro packages without bypassing peer dependency checks.

On Metro 0.88, request exposed and shared bundles with a single `.bundle` suffix and keep the source extension in development split bundle IDs so the loader finds their dependencies.

With `unstable_patchInitializeCore: true`, also initialize the host from `react-native/setup-env`, which React Native 0.87 and later run before the main module instead of `InitializeCore`. Hosts no longer crash at startup with `Module react not found in registry`. Apps that still run `InitializeCore` first keep working, and the host initializes once when a bundle runs both. Upgrading also invalidates Metro's cached transforms of these files.
