---
'@module-federation/metro': patch
---

`bundle-mf-host` and `bundle-mf-remote` add some of what Expo CLI adds before it bundles an Expo app. An Expo app is one that declares `expo` in its own `package.json`. For an Expo app, the commands:

- load the app's `.env` files, with `NODE_ENV` set to the mode they bundle;
- resolve the dependencies of `expo` and `expo-router` that the app does not install itself, and the `App` that `expo/AppEntry.js` imports;
- honor `EXPO_NO_CLIENT_ENV_VARS`;
- do not reuse a cached transform after an `EXPO_PUBLIC_*` value changed;
- save assets where the bundle looks for them in a workspace;
- in a development bundle, replace `expo/virtual/env` with a module that holds the `EXPO_PUBLIC_*` values set when the command loaded its Metro config, so a host and a remote each get their own values.

`bundle-mf-host` also adds Expo's streams polyfill. The transformer of `expo` 53.0.0 and 53.0.1 adds a `require` of Babel's `defineProperty` helper to the polyfill, and the commands replace that `require` with Babel's inline helper.

`@module-federation/metro/commands` exports `loadExpoEnv` for tools that load the Metro config before they run the commands. The commands also keep the platforms of the Metro config, so they no longer fail with `Invalid platform` when React Native's CLI reports none. The commands do not support other parts of Expo CLI's bundling. The Metro guide lists them.
