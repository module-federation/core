# @module-federation/metro-plugin-rnc-cli

Module Federation for React Native Community CLI using Metro bundler. This plugin integrates the `@module-federation/metro` package with `@react-native-community/cli`, providing commands to bundle Module Federation host and remotes.

## Installation

1. Install the plugin:

```bash
npm install --save-dev @module-federation/metro-plugin-rnc-cli
```

2. In an Expo app, also install the React Native Community CLI version that matches your app's React Native version. Choose it from the [CLI compatibility table](https://github.com/react-native-community/cli#compatibility). For example, React Native 0.80.x uses CLI 19:

```bash
npm install --save-dev @react-native-community/cli@^19.0.0
```

Then add the config plugin to your app config:

```json
{
  "expo": {
    "plugins": ["@module-federation/metro-plugin-rnc-cli"]
  }
}
```

The native projects that `expo prebuild` generates bundle a Release build with Expo CLI, which doesn't run Module Federation. The config plugin makes them bundle with `bundle-mf-host` instead. Run `npx expo prebuild` again after adding it. On EAS Build, set `EAS_BUILD_DISABLE_BUNDLE_JAVASCRIPT_STEP=1` in the build profile, because that step bundles with Expo CLI before the native build. Build Release from Xcode or `xcodebuild`, with `./gradlew`, or on EAS Build. `npx expo run:ios --configuration Release` and `npx expo run:android --variant release` also bundle with Expo CLI before the native build, with no option to skip it.

`expo-updates` is not supported. In a Release build, it bundles the app with Expo CLI to list the assets of the embedded update. Expo CLI doesn't run Module Federation, so the imports of a remote's modules don't resolve and the build fails. EAS Update publishes a bundle that `expo export` builds, which doesn't run Module Federation either.

## Usage

### Bundle a Module Federation Host

```bash
# Bundle for iOS
react-native bundle-mf-host --entry-file index.js --platform ios

# Bundle for Android
react-native bundle-mf-host --entry-file index.js --platform android
```

### Bundle a Module Federation Remote

```bash
# Bundle for iOS
react-native bundle-mf-remote --platform ios

# Bundle for Android
react-native bundle-mf-remote --platform android
```

### Available Options

#### `bundle-mf-host`

- `--entry-file <path>`: Path to the root JavaScript entry file
- `--platform <string>`: Target platform (default: "ios") - Either "ios" or "android"
- `--transformer <string>`: Specify a custom transformer
- `--dev [boolean]`: If false, warnings are disabled and the bundle is minified (default: true)
- `--minify [boolean]`: Allows overriding whether bundle is minified. This defaults to false if dev is true, and true if dev is false. Disabling minification can be useful for speeding up production builds for testing purposes.
- `--bundle-output <string>`: File path where to store the resulting bundle
- `--bundle-encoding <string>`: Encoding the bundle should be written in (default: "utf8")
- `--resolver-option <string...>`: Custom resolver options (key=value format, URL-encoded, can be specified multiple times)
- `--sourcemap-output <string>`: File name where to store the sourcemap file for resulting bundle, ex. /tmp/groups.map
- `--sourcemap-sources-root <string>`: Path to make sourcemap's sources entries relative to, ex. /root/dir
- `--sourcemap-use-absolute-path`: Report SourceMapURL using its full path (default: false)
- `--max-workers <number>`: Specifies the maximum number of workers the worker-pool will spawn for transforming files. This defaults to the number of the cores available on your machine.
- `--assets-dest <string>`: Directory name where to store assets referenced in the bundle
- `--reset-cache`: Removes cached files (default: false)
- `--read-global-cache`: Try to fetch transformed JS code from the global cache, if configured (default: false)
- `--config <string>`: Path to the CLI configuration file

#### `bundle-mf-remote`

- `--platform <string>`: Target platform (default: "ios") - Either "ios" or "android"
- `--dev [boolean]`: If false, warnings are disabled and the bundle is minified (default: true)
- `--minify [boolean]`: Allows overriding whether bundle is minified. This defaults to false if dev is true, and true if dev is false. Disabling minification can be useful for speeding up production builds for testing purposes.
- `--bundle-encoding <string>`: Encoding the bundle should be written in (default: "utf8")
- `--max-workers <number>`: Specifies the maximum number of workers the worker-pool will spawn for transforming files. This defaults to the number of the cores available on your machine.
- `--bundle-output <string>`: File path where to store the resulting bundle
- `--sourcemap-output <string>`: File name where to store the sourcemap file for resulting bundle, ex. /tmp/groups.map
- `--sourcemap-sources-root <string>`: Path to make sourcemap's sources entries relative to, ex. /root/dir
- `--sourcemap-use-absolute-path`: Report SourceMapURL using its full path (default: false)
- `--assets-dest <string>`: Directory name where to store assets referenced in the bundle
- `--asset-catalog-dest [string]`: Path where to create an iOS Asset Catalog for images
- `--reset-cache`: Removes cached files (default: false)
- `--config <string>`: Path to the CLI configuration file
