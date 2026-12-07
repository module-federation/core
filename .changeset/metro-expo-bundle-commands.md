---
'@module-federation/metro': patch
---

`bundle-mf-host` and `bundle-mf-remote` add some of what Expo CLI adds before it bundles an Expo app, that is, a project that declares `expo` in its `package.json`. They load the project's `.env` files, resolve the dependencies of `expo` and `expo-router` that the project does not install itself, resolve the `App` that `expo/AppEntry.js` imports, add Expo's streams polyfill to a host, vary the transform cache with the values that Expo's transformer inlines and save assets where the bundle looks for them in a workspace. `loadExpoEnv` is exported from `@module-federation/metro/commands` for tools that load the Metro config before running the commands. The commands also keep the platforms of the Metro config, so they no longer fail with `Invalid platform` when React Native's CLI reports none. Other parts of Expo CLI's bundling are not supported; the Metro guide lists them.
