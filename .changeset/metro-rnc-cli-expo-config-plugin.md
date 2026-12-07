---
'@module-federation/metro-plugin-rnc-cli': patch
---

Add an Expo config plugin that makes Release builds of an Expo app bundle with `bundle-mf-host`. Add `@module-federation/metro-plugin-rnc-cli` to the `plugins` of the app config and run `expo prebuild`: the generated Xcode and Gradle projects then bundle with React Native Community CLI instead of Expo CLI, which doesn't run Module Federation. `bundle-mf-host` also accepts the `--config-cmd` option that React Native's Xcode build script passes to it.
