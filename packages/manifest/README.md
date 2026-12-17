# `@module-federation/manifest` Documentation

## Description

This package contains the manifest plugin for webpack/rspack internal.

### Provider metadata proposal

[RFC #5082](https://github.com/module-federation/core/issues/5082) is closed as
not planned. The JavaScript plugin collects provider metadata when it
generates the stats. When Rspack supplies its own stats, the plugin preserves
them. Rspack 2.1.10 omits provider records in that mode.
[Rspack #15687](https://github.com/web-infra-dev/rspack/pull/15687) tracks
native support.

With asset analysis enabled, a shared entry with multiple concrete version/import
pairs can report each pair's files in `providers`. Both `mf-stats.json` and
`mf-manifest.json` retain the existing summary version and assets. Readers that
do not use `providers` can ignore it. The field is absent for single-provider
and consumer-only entries. It does not affect runtime version selection.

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
