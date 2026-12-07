---
'@module-federation/metro': patch
---

Build an Expo app with `bundle-mf-host` and `bundle-mf-remote` the way Expo CLI builds it. The commands now load the project's `.env` files, resolve the dependencies of `expo` that the project does not install itself, add Expo's streams polyfill to a host and save assets where the bundle looks for them in a workspace. They also keep the platforms of the Metro config, so they no longer fail with `Invalid platform` when React Native's CLI reports none.
