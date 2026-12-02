# @module-federation/metro

Module Federation integration for Metro, including federated containers, shared dependencies, remote bundles, and development loading.

## Metro versions

The package accepts Metro `^0.82.1` and `^0.87.1`. Use matching versions of `metro`, `metro-config`, `metro-file-map`, `metro-resolver`, and `metro-source-map` in the application's dependency graph.

The repository keeps its package build and Rock examples on Metro 0.82.5. The [Expo development fixture](../../apps/metro-expo-host/README.md) uses Expo SDK 58, React Native 0.88.1, and Metro 0.87.1, with the workspace package injected into that application's peer context.

## Expo development

The Expo fixture documents the explicit entry points, Federation configuration, sharing modes, and commands for Android development builds, iOS development builds, and iOS Expo Go. Its acceptance checks exercise remote loading, host and remote split imports, shared React Refresh ownership, state-preserving edits, and a failed remote split followed by a fresh retry.

Expo 58.1.0 requires the HMR-origin fix proposed in [expo/expo#54315](https://github.com/expo/expo/pull/54315) to keep the host's dev server from registering a remote server's bundles. The fixture pins and verifies that patch. Installing `@module-federation/metro` does not modify the application's Expo installation; see the fixture's baseline and patch instructions when reproducing its results.

## Contributing

Use Node.js 24 and the repository's pnpm 10.28.0 version. From the repository root:

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm exec turbo run build --filter=@module-federation/metro...
corepack pnpm --filter @module-federation/metro test
corepack pnpm --filter @module-federation/metro typecheck
corepack pnpm --filter @module-federation/metro lint
```

Package tests use Rstest. The Expo fixture README describes the separate bundle, watcher, and native acceptance commands.
