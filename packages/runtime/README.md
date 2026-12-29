# @module-federation/runtime

- Can be combined with the build plug-in to share basic dependencies according to policies to reduce the number of module downloads and improve the loading speed of modules.
- Only consume part of the export of the remote module and will not fully download the remote module
- The runtime calling process can be extended through the module-runtime plug-in mechanism

## Documentation

See [https://module-federation.io/guide/runtime/index.html](https://module-federation.io/guide/runtime/index.html) for details.

## Composed runtimes

The public package root provides the full runtime. Applications that bundle only selected capabilities can initialize a composed instance instead:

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

Other application modules can use the same instance without importing the full constructor:

```ts
import { getInstance, loadRemote } from '@module-federation/runtime/instance';

const button = await loadRemote('shop/Button');
const host = getInstance();
```

The `instance` entry exposes `getInstance`, `loadRemote`, `loadShare`, `loadShareSync`, `preloadRemote`, `registerRemotes`, `registerPlugins`, and `registerShared`. It does not initialize an instance; call `init` from `compose` or the public root first, or let the build plugin initialize it. `createInstance` returns an independent instance and does not select the bundle's default instance.

Add `shared` from `@module-federation/runtime-core/shared` for shared dependencies and `snapshot` from `@module-federation/runtime-core/snapshot` for manifest discovery and snapshot-based preloading. The snapshot capability requires remote consumption. Both remote consumption and shared fallback entry loading require a platform. Omitting a capability installs its disabled handler; calling an unavailable operation reports a capability error.

Capabilities and platform selection are fixed when an instance is created. Repeating `init` with the same name and version can reuse a compatible instance, including a full instance that already provides the requested capabilities. An incompatible request fails before changing the existing instance's options. Use a distinct instance name when independent applications need different compositions.

Structural module exclusion applies to the ESM composition and instance entries. Avoid importing the public root elsewhere in the same bundle if the goal is to exclude its full implementation. CommonJS exports preserve compatibility, but do not provide the same module-graph guarantee. Measure emitted output with the application's actual bundler settings.

## License

`@module-federation/runtime` is [MIT licensed](https://github.com/module-federation/core/blob/main/packages/runtime/LICENSE).
