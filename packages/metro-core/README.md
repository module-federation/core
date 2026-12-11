# @module-federation/metro

Module Federation integration for Metro, including federated containers, shared dependencies, remote bundles, and development loading.

## Metro versions

The package accepts Metro `^0.82.1` and `^0.87.1`. Use matching versions of `metro`, `metro-config`, `metro-file-map`, `metro-resolver`, and `metro-source-map` in the application's dependency graph.

The default development toolchain and the Rock examples in this repository use Metro 0.82.5. Compatibility tests exercise the built package's runtime and public types with Metro 0.82.5 and 0.87.1. Expo SDK 58's transitive dependency ranges can select newer Metro versions, so check the resolved Metro version instead of assuming that every Expo 58 installation uses 0.87.1. The peer range does not include Metro 0.88.

Keep the Metro versions selected by your React Native or Expo toolchain. On a fresh npm install without direct Metro dependencies, npm can select the newer supported peer range even for an older React Native app, leaving a second Metro version in the dependency graph. Retain the application's compatible lockfile and check the selected versions when updating dependencies.

For example, a project already using Metro 0.82.5 can declare all five peers explicitly:

```json
{
  "devDependencies": {
    "metro": "0.82.5",
    "metro-config": "0.82.5",
    "metro-file-map": "0.82.5",
    "metro-resolver": "0.82.5",
    "metro-source-map": "0.82.5"
  }
}
```

Use the corresponding versions for an Expo toolchain that uses Metro 0.87. Metro 0.87.1 requires Node.js `^22.13.0 || ^24.3.0 || >=26.0.0`; it does not support Node.js 20. This peer range does not change the Node.js requirements of Metro 0.82.

## Expo development

With Expo 58.1.0, the host's HMR client can register bundles served by a remote's dev server. The upstream fix has merged in [expo/expo#54315](https://github.com/expo/expo/pull/54315); use an Expo release containing that fix. Installing `@module-federation/metro` does not patch Expo.

## Contributing

Use Node.js 24 and the repository's pnpm 10.28.0 version. From the repository root:

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm exec turbo run build --filter=@module-federation/metro...
corepack pnpm --filter @module-federation/metro test
corepack pnpm --filter @module-federation/metro typecheck
corepack pnpm --filter @module-federation/metro lint
```

Package tests use Rstest. Build first: the compatibility tests load the emitted CJS, ESM, and declaration files in isolated consumers using the installed Metro test dependencies. The tests do not download or install packages.
