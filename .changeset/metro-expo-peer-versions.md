---
'@module-federation/metro': patch
---

Accept Metro 0.87 peers alongside the existing Metro 0.82 range so applications using Metro 0.87 can install matching Metro packages without bypassing peer dependency checks.

Keep the application's Metro peers aligned with its React Native or Expo toolchain. A fresh npm install with implicit peers can select Metro 0.87 for an older application. Retain a compatible lockfile and explicitly pin matching Metro packages when the application must stay on Metro 0.82. Metro 0.87 requires a newer Node.js version than Metro 0.82.
