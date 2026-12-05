# @module-federation/metro

Module Federation integration for Metro, including federated containers, shared dependencies, remote bundles, and development loading.

## Metro versions

The package accepts Metro `^0.82.1` and `^0.87.1`. Use matching versions of `metro`, `metro-config`, `metro-file-map`, `metro-resolver`, and `metro-source-map` in the application's dependency graph.

The package's tests and the Rock examples in this repository run on Metro 0.82.5. Expo SDK 58 uses Metro 0.87.1.

## Expo development

With Expo 58.1.0, the host's HMR client can register bundles served by a remote's dev server. The upstream fix is proposed in [expo/expo#54315](https://github.com/expo/expo/pull/54315). Installing `@module-federation/metro` does not patch Expo.

## Contributing

Use Node.js 24 and the repository's pnpm 10.28.0 version. From the repository root:

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm exec turbo run build --filter=@module-federation/metro...
corepack pnpm --filter @module-federation/metro test
corepack pnpm --filter @module-federation/metro typecheck
corepack pnpm --filter @module-federation/metro lint
```

Package tests use Rstest.
