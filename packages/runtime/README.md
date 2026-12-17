# @module-federation/runtime

Use the runtime to load remote modules, share dependencies and register plugins. Existing applications can keep importing the full API from `@module-federation/runtime`. Webpack and Rspack select the capabilities for their generated bootstrap separately.

## Documentation

See [https://module-federation.io/guide/runtime/index.html](https://module-federation.io/guide/runtime/index.html) for details.

## Composed runtimes

To select capabilities yourself, import `init` from `@module-federation/runtime/compose`. This web host loads a remote script without manifest discovery.

```ts
import { init } from '@module-federation/runtime/compose';
import { remote } from '@module-federation/runtime-core/remote';
import { web } from '@module-federation/runtime-core/platform/web';

init(
  {
    name: 'host',
    remotes: [{ name: 'shop', entry: 'https://example.com/remoteEntry.js' }],
  },
  { remote, platform: web },
);
```

Other modules can use the initialized host without importing the full constructor.

```ts
import { getInstance, loadRemote } from '@module-federation/runtime/instance';

const button = await loadRemote('shop/Button');
const host = getInstance();
```

The `instance` entry exposes `getInstance`, `loadRemote`, `loadShare`, `loadShareSync`, `preloadRemote`, `registerRemotes`, `registerPlugins`, and `registerShared`. Call `init` first or let the build plugin initialize the host. `createInstance` returns an independent instance and does not select the bundle's default instance.

Add `shared` from `@module-federation/runtime-core/shared` for shared dependencies and `snapshot` from `@module-federation/runtime-core/snapshot` for manifest discovery and snapshot-based preloading. The snapshot capability requires remote consumption. Both remote consumption and shared fallback entry loading require a platform. Omitted capabilities use disabled handlers.

Capabilities and platform selection are fixed when an instance is created. Repeating `init` with the same name and version can reuse a compatible instance, including a full instance that already provides the requested capabilities. An incompatible request fails before changing the existing instance's options. Use a distinct instance name when independent applications need different compositions.

Use the ESM entries to exclude unused capabilities. A CommonJS entry or a separate import of the package root can bring the full runtime into your bundle.

## License

`@module-federation/runtime` is [MIT licensed](https://github.com/module-federation/core/blob/main/packages/runtime/LICENSE).
