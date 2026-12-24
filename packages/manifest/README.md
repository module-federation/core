# `@module-federation/manifest` Documentation

## Description

This package contains the manifest plugin for webpack/rspack internal.

### Shared providers

When several providers share a package name, use `shared[].providers` to find
the version, import path and files for each provider. The JavaScript plugin
writes this field to `mf-stats.json` and `mf-manifest.json` when asset analysis
is enabled and it finds multiple distinct version and import pairs.

The existing summary fields and runtime version selection stay the same.
Single providers and consumer-only entries omit `providers`.

When Rspack generates the stats, the plugin preserves the fields Rspack supplies.
Rspack 2.1.10 omits `providers`. [Rspack #15687](https://github.com/web-infra-dev/rspack/pull/15687)
tracks native support.

## Installation

```sh
npm install @module-federation/manifest
```

## Usage

1. replace expose options with container.options.exposes = containerManager.containerPluginExposesOptions;

```js
import { ContainerManager } from '@module-federation/managers';
const containerManager = new ContainerManager();
containerManager.init(options);
// it will set expose name automatically
options.exposes = containerManager.containerPluginExposesOptions;
```

2. use StatsPlugin in webpack.config.js

```js
import { StatsPlugin } from '@module-federation/manifest';

new StatsPlugin(mfOptions, {
  pluginVersion: pkg.version,
  bundler: 'webpack',
}).apply(compiler);
```

For Webpack, the plugin collects manifest data from the compilation graph. It
reads `stats.toJson()` only when the compiler does not provide the federation
metadata, for example with Webpack's built-in `ModuleFederationPlugin`.
